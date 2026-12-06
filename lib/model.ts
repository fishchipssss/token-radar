// MINTSCOPE — a token launch radar model.
//
// The model prices pre-token protocols against protocols that already have a token.
// Calibration set: every listed protocol in the snapshot (a token id or symbol, a positive
// market cap, TVL at or above $5M). For each one the market's own verdict is the ratio
// r = mcap / TVL. MINTSCOPE takes log-space quantiles of that ratio — global and per
// category, with each category shrunk toward the global distribution by its sample size —
// and applies the category's P25 / P50 / P75 multiples to a pre-token protocol's TVL,
// adjusted by three centred factors (7-day growth, maturity, chain breadth) whose own
// baselines are medians over the same calibration set. Nothing is keyed to a protocol
// name: rerun the program on a fresher snapshot and the radar rebuilds itself.

export interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot: protocols and watchlist arrays are required');
  }
  return raw;
}

const DAY_MS = 86_400_000;
const HARD_LO = 0.01;
const HARD_HI = 20;
const FALLBACK = { p25: 0.125, p50: 0.25, p75: 0.5 };

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const hasToken = (p: Protocol): boolean => Boolean(p.gecko_id) || Boolean(p.symbol);

/** Type-7 quantile of an ascending array. */
function quantile(sorted: number[], p: number): number {
  if (sorted.length === 0) return NaN;
  const at = (sorted.length - 1) * p;
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (at - lo);
}

const median = (xs: number[]): number => quantile([...xs].sort((a, b) => a - b), 0.5);

function ageDays(p: Protocol, asOfMs: number): number | null {
  if (!p.listed_at) return null;
  const t = Date.parse(p.listed_at);
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((asOfMs - t) / DAY_MS));
}

/** The three centred factors, before dividing by their calibration baselines. */
function rawFactors(p: Protocol, asOfMs: number): { t: number; a: number | null; c: number | null; g: number } {
  const g = clamp((p.change_7d ?? 0) / 100, -0.6, 1.2);
  const d = ageDays(p, asOfMs);
  const a = d === null ? null : 0.8 + 0.25 * (1 - Math.exp(-d / 365));
  const k = p.chains?.length ?? 0;
  const c = k === 0 ? null : 1 + Math.min(0.08, 0.035 * Math.log(k));
  return { t: 0.35 * Math.log(1 + g), a, c, g };
}

export interface Multiples { p25: number; p50: number; p75: number }

export interface Calibration {
  n: number;
  fallback: boolean;
  global: Multiples;
  byCategory: Map<string, { n: number; w: number; mult: Multiples }>;
  refs: { t: number; a: number; c: number };
  refsByCategory: Map<string, { t: number; a: number; c: number }>;
  loo: { mintscope: number; starter: number } | null;
}

function multiplesFromLogs(logs: number[]): Multiples {
  const s = [...logs].sort((a, b) => a - b);
  return { p25: Math.exp(quantile(s, 0.25)), p50: Math.exp(quantile(s, 0.5)), p75: Math.exp(quantile(s, 0.75)) };
}

function shrinkMult(catLogs: number[], globalLogs: number[], n: number): Multiples {
  // Shrinkage weight n / (n + 2): with the snapshot's category samples (5–15 listed
  // peers) a heavier pull to the global median erases exactly the category signal the
  // calibration exists to measure; leave-one-out repricing (see Methodology) is what
  // fixed the constant at 2.
  const w = n / (n + 2);
  const cat = multiplesFromLogs(catLogs);
  const glo = multiplesFromLogs(globalLogs);
  return {
    p25: Math.exp(w * Math.log(cat.p25) + (1 - w) * Math.log(glo.p25)),
    p50: Math.exp(w * Math.log(cat.p50) + (1 - w) * Math.log(glo.p50)),
    p75: Math.exp(w * Math.log(cat.p75) + (1 - w) * Math.log(glo.p75)),
  };
}

function buildCalibration(snapshot: Snapshot, excludeSlug?: string): Calibration {
  const asOfMs = Date.parse(snapshot.as_of);
  const cal = snapshot.protocols.filter(
    (p) => p.slug !== excludeSlug && hasToken(p) && (p.mcap_usd ?? 0) > 0 && p.tvl_usd >= 5_000_000,
  );
  let ratios = cal.map((p) => clamp(p.mcap_usd! / p.tvl_usd, HARD_LO, HARD_HI));
  if (ratios.length >= 20) {
    const sorted = [...ratios].sort((a, b) => a - b);
    const lo = quantile(sorted, 0.05);
    const hi = quantile(sorted, 0.95);
    ratios = ratios.map((r) => clamp(r, lo, hi));
  }
  const logs = ratios.map((r) => Math.log(r));
  const fallback = cal.length < 12;
  const global = fallback ? { ...FALLBACK } : multiplesFromLogs(logs);

  const catLogs = new Map<string, number[]>();
  cal.forEach((p, i) => {
    const arr = catLogs.get(p.category) ?? [];
    arr.push(logs[i]!);
    catLogs.set(p.category, arr);
  });
  const byCategory = new Map<string, { n: number; w: number; mult: Multiples }>();
  for (const [cat, arr] of catLogs) {
    if (arr.length >= 5 && !fallback) {
      byCategory.set(cat, { n: arr.length, w: arr.length / (arr.length + 2), mult: shrinkMult(arr, logs, arr.length) });
    } else {
      byCategory.set(cat, { n: arr.length, w: 0, mult: global });
    }
  }

  // Factor baselines: medians over the calibration set, categories shrunk the same way.
  const tAll: number[] = [];
  const aAll: number[] = [];
  const cAll: number[] = [];
  const tCat = new Map<string, number[]>();
  const aCat = new Map<string, number[]>();
  const cCat = new Map<string, number[]>();
  const push = (m: Map<string, number[]>, key: string, v: number): void => {
    const arr = m.get(key) ?? [];
    arr.push(v);
    m.set(key, arr);
  };
  for (const p of cal) {
    const f = rawFactors(p, asOfMs);
    tAll.push(f.t);
    push(tCat, p.category, f.t);
    if (f.a !== null) { aAll.push(f.a); push(aCat, p.category, f.a); }
    if (f.c !== null) { cAll.push(f.c); push(cCat, p.category, f.c); }
  }
  const refs = { t: median(tAll), a: aAll.length ? median(aAll) : 1, c: cAll.length ? median(cAll) : 1 };
  const refsByCategory = new Map<string, { t: number; a: number; c: number }>();
  for (const [cat, arr] of tCat) {
    const n = arr.length;
    const w = n >= 5 ? n / (n + 12) : 0;
    const aArr = aCat.get(cat) ?? [];
    const cArr = cCat.get(cat) ?? [];
    refsByCategory.set(cat, {
      t: w * median(arr) + (1 - w) * refs.t,
      a: aArr.length ? Math.exp(w * Math.log(median(aArr)) + (1 - w) * Math.log(refs.a)) : refs.a,
      c: cArr.length ? Math.exp(w * Math.log(median(cArr)) + (1 - w) * Math.log(refs.c)) : refs.c,
    });
  }

  return { n: cal.length, fallback, global, byCategory, refs, refsByCategory, loo: null };
}

export interface Scored {
  p: Protocol;
  v25: number;
  v50: number;
  v75: number;
  g: number;
  a: number;
  c: number;
  age: number | null;
  peers: number;
  confidence: 0 | 1 | 2;
  watch: boolean;
}

function score(p: Protocol, snapshot: Snapshot, cal: Calibration): Scored {
  const asOfMs = Date.parse(snapshot.as_of);
  const entry = cal.byCategory.get(p.category);
  const mult = entry?.mult ?? cal.global;
  const peers = entry?.n ?? 0;
  const refs = cal.refsByCategory.get(p.category) ?? cal.refs;
  const f = rawFactors(p, asOfMs);
  const g = clamp(Math.exp(f.t - refs.t), 0.75, 1.25);
  const a = f.a === null ? 1 : clamp(f.a / refs.a, 0.85, 1.12);
  const c = f.c === null ? 1 : clamp(f.c / refs.c, 0.95, 1.08);
  const age = ageDays(p, asOfMs);
  const confidence: 0 | 1 | 2 = cal.fallback || peers < 5 ? 0 : peers >= 15 && age !== null && (p.chains?.length ?? 0) > 0 ? 2 : 1;
  return {
    p,
    v25: p.tvl_usd * mult.p25 * g * a * c,
    v50: p.tvl_usd * mult.p50 * g * a * c,
    v75: p.tvl_usd * mult.p75 * g * a * c,
    g, a, c, age, peers, confidence,
    watch: snapshot.watchlist.includes(p.slug),
  };
}

/** Leave-one-out check on the calibration set itself: reprice every listed protocol
 *  without its own ratio in the multiples, and compare against the starter's flat model. */
function leaveOneOut(snapshot: Snapshot): { mintscope: number; starter: number } | null {
  const listed = snapshot.protocols.filter((p) => hasToken(p) && (p.mcap_usd ?? 0) > 0 && p.tvl_usd >= 5_000_000);
  if (listed.length < 12) return null;
  const asOfMs = Date.parse(snapshot.as_of);
  const ours: number[] = [];
  const flat: number[] = [];
  for (const p of listed) {
    const cal = buildCalibration(snapshot, p.slug);
    const s = score(p, snapshot, cal);
    ours.push(Math.abs(Math.log(s.v50 / p.mcap_usd!)));
    const d = ageDays(p, asOfMs) ?? 365;
    const g = clamp((p.change_7d ?? 0) / 100, -0.6, 1.2);
    const est = p.tvl_usd * 0.25 * (1 + 0.5 * g) * (0.6 + 0.4 * Math.min(d, 1095) / 1095);
    flat.push(Math.abs(Math.log(est / p.mcap_usd!)));
  }
  return { mintscope: Math.round(median(ours) * 1000) / 1000, starter: Math.round(median(flat) * 1000) / 1000 };
}

// ---------------------------------------------------------------------------
// Farm playbooks. Four layers, per the design: a category blueprint, adapted to
// the protocol's own first listed chain (with that chain's gas budget), injected
// with the protocol's name, and closed by a risk-and-exit step. The dashboard
// receives the same blueprint texts and substitutes the same placeholders, so
// the page and board.json never disagree. No step promises a token, invents an
// address, or asserts a feature the snapshot cannot support: uncertain features
// are phrased conditionally.

export const GAS: Record<string, string> = {
  Ethereum: '$5–30 in gas on Ethereum',
  Arbitrum: '$0.10–2 in gas on Arbitrum',
  Base: '$0.10–2 in gas on Base',
  Optimism: '$0.10–2 in gas on Optimism',
  Polygon: '$0.10–2 in gas on Polygon',
  'BNB Chain': '$0.10–2 in gas on BNB Chain',
  Binance: '$0.10–2 in gas on BNB Chain',
  Solana: '$0.02–0.50 in gas on Solana',
  Avalanche: '$0.10–2 in gas on Avalanche',
};

export function gasFor(chain: string | null): string {
  if (chain === null) return 'a small gas budget (fees vary by chain; figures are illustrative)';
  return GAS[chain] ?? `a small gas budget on ${chain} (fees vary; figures are illustrative)`;
}

export const BLUEPRINTS: Record<string, string[]> = {
  lending: [
    'Open {n} on {c} and connect a wallet you control; budget {g}. Confirm the app lists live supply markets before moving any funds.',
    'Supply $100–200 of a major stablecoin or ETH into a core {n} market; start with the largest market so the position stays easy to exit.',
    'Inspect your position page: record the supply APY, utilisation and any points or rewards programme {n} shows, and keep a screenshot for your own tracking.',
    'Monitor weekly for 2–4 weeks, about 15 minutes a week: watch utilisation spikes and rate changes, and keep the position small while you learn the market.',
    'Risk and exit: lending carries smart-contract and bad-debt risk, and no token is promised. Withdraw from the same market page on {c}; a full exit should cost one transaction plus {g}.',
  ],
  dexs: [
    'Open {n} on {c}, connect a wallet and budget {g}; confirm the swap interface lists live pools for major pairs before trading.',
    'Make 3–5 small swaps totalling $50–150 of volume across different days, using major pairs such as ETH/stablecoin to keep slippage and price impact minimal.',
    'Inspect the pool pages on {n}: note pool depth, fee tier and any points or rewards programme shown in the app before considering liquidity.',
    'Optional: add $50–100 to a major-pair pool for 1–2 weeks, then remove it; only do this if you understand impermanent loss and can track the position.',
    'Risk and exit: DEX use carries MEV, slippage and contract risk, and volume alone guarantees nothing. Exit by removing liquidity and swapping back on {c} in one session.',
  ],
  yield: [
    'Open {n} on {c} and budget {g}; inspect the vault list first and note each vault’s asset, strategy description and current APY before depositing.',
    'Deposit $100–200 into the largest, most established vault on {n} that holds a major stablecoin or ETH; avoid brand-new vaults with no track record.',
    'Verify your share balance in the app and in your wallet once the deposit confirms, and record the share price so you can tell yield from price noise.',
    'Monitor weekly, about 10 minutes: compare the vault APY with simpler alternatives and check for strategy or manager changes announced by {n}.',
    'Risk and exit: vault strategies can lose money and yields are variable, not a token promise. Redeem from the same vault page on {c}, and check for withdrawal queues or lock-ups before you need the funds.',
  ],
  levfarm: [
    'Open {n} on {c}, budget {g}, and read how its leveraged positions work before depositing; if the leverage mechanics are unclear, stop at research.',
    'Deposit $50–100 of collateral into the most liquid market on {n} and open the smallest leveraged position the app allows, where supported.',
    'Inspect position health, liquidation price and borrow cost daily for the first week; set a reminder so the position is never left unwatched.',
    'Risk and exit: leverage can liquidate the whole position in one volatile move. Close the position and withdraw collateral from the same page on {c}; never add funds to defend a losing position.',
  ],
  yieldagg: [
    'Open {n} on {c} and budget {g}; compare its vaults or strategies side by side and note which underlying protocols each one routes into.',
    'Deposit $100–200 into the largest strategy holding a major stablecoin; an aggregator’s risk stacks on top of the underlying protocols’ risk.',
    'Verify your position and share price in the app, then re-check after 24 hours that deposits sit where the strategy description says they should.',
    'Monitor weekly, about 10 minutes: watch for strategy migrations or fee changes on {n}, which can quietly change what you are exposed to.',
    'Risk and exit: an aggregator is only as safe as its weakest underlying vault. Redeem from the same strategy page on {c} and allow for withdrawal delays in stressed markets.',
  ],
  curator: [
    'Open {n} on {c}, budget {g}, and inspect its curated vault list: note the curator, the collateral types accepted and each vault’s loan-to-value limits.',
    'Supply $100–200 to the largest curated vault in a major stablecoin; prefer vaults whose collateral is liquid and traded on major venues.',
    'Record the vault’s supply APY, total supplied and utilisation; curated vaults pay yield only, unless the app itself shows a points programme.',
    'Monitor every two weeks: curators can change allocations and risk parameters without asking depositors, so re-read the vault page on {n} regularly.',
    'Risk and exit: curator vaults carry layered credit and liquidation risk. Withdraw from the vault page on {c}; in stressed markets, withdrawals depend on available liquidity.',
  ],
  bridge: [
    'Open {n} and verify the route you need is live: check the supported source and destination chains and the assets listed before sending anything.',
    'Make a first test transfer of about $25 starting from {c} to your most-used second chain; budget {g} on the source side plus destination gas.',
    'Verify settlement on the destination chain in your wallet, and note the actual fee and arrival time {n} delivered against what the quote showed.',
    'If the test settles cleanly, route $50–100 of planned transfers through {n} over 2–3 weeks instead of one large move, keeping a record of each hop.',
    'Risk and exit: bridges are a historically exploited category and transfers can stall. Exit is simply stopping: keep balances on the destination chain and never leave funds mid-route.',
  ],
  derivatives: [
    'Open {n} on {c} and start with its testnet or simulation mode where one is offered; budget {g} only once you move to a live account.',
    'Inspect the markets list: note contract sizes, funding rates and liquidation rules on {n} before posting any collateral.',
    'Optional and small: post $25–50 of collateral, open one minimal position on the most liquid market, then close it the same day to learn the full flow.',
    'Cancel any resting orders and withdraw all collateral in the same session; do not leave margin sitting on a pre-token venue longer than needed.',
    'Risk and exit: derivatives can lose the full margin quickly and funding costs add up. Your exit is the withdraw flow on {c}; if withdrawals are paused, that is itself the answer about the venue.',
  ],
  synthetics: [
    'Open {n} on {c}, budget {g}, and read how its synthetic assets are collateralised and what the stability mechanism is before minting anything.',
    'Where supported, mint or buy $50–100 of the flagship synthetic asset using the app’s own flow and hold it in the same wallet.',
    'Inspect your position weekly: track the collateral ratio and any stability fees {n} shows, since synthetic positions drift with the underlying.',
    'Risk and exit: synthetics add oracle and depeg risk on top of contract risk. Exit by redeeming or selling the synthetic back through {n} on {c}, testing the exit with a small amount first.',
  ],
  cdp: [
    'Open {n} on {c}, budget {g}, and inspect the collateral types and stability fees for its vaults before opening anything.',
    'Simulate a vault first: work out the liquidation price for a $150–300 collateral deposit at a conservative collateral ratio of 200% or higher.',
    'Optional: open a small vault, mint the minimum sensible amount of the stablecoin and keep the liquidation buffer wide; never chase the maximum mint.',
    'Monitor vault health weekly, about 10 minutes, and after any sharp market move; top up collateral or repay early rather than near liquidation.',
    'Risk and exit: liquidation penalties are the main cost of CDPs. Exit by repaying the minted stablecoin and closing the vault on {c}, recovering your collateral in one flow.',
  ],
  stableissuer: [
    'Open {n} on {c}, budget {g}, and read how its stablecoin is backed: reserves, collateral and redemption terms are the whole product.',
    'Mint or buy $100–200 of the stablecoin through the app’s primary flow where supported, rather than a third-party pool, so the activity is visible to the issuer.',
    'Verify the balance, and test the redemption path with a small amount before holding a larger position.',
    'Risk and exit: issuer risk is depeg and redemption risk. Exit by redeeming at par through {n} where offered, or selling on a liquid market on {c}; size the position as if redemption could pause.',
  ],
  lst: [
    'Open {n} on {c}, budget {g}, and confirm the staking flow, the exchange rate and the unstaking period it quotes before depositing.',
    'Stake $100–300 of the chain’s native asset through {n} and keep the transaction hash; small, steady positions are the norm for staking products.',
    'Verify the liquid staking token arrived in your wallet and check its rate against the amount you staked; record both numbers.',
    'Monitor monthly: watch the staking APY, validator or operator changes, and any news from {n} that changes redemption terms.',
    'Risk and exit: LSTs can trade below redemption value and unstaking can take days. Exit by redeeming through {n} on {c} or selling the token on a liquid market.',
  ],
  restaking: [
    'Open {n} on {c}, budget {g}, and read which assets it accepts and which services or operators your stake would secure.',
    'Restake $100–200 worth of ETH or a liquid staking token through the primary deposit flow on {n}; keep the receipt in the same wallet.',
    'Verify your restaked balance and note the withdrawal window and any queue before assuming the funds are reachable.',
    'Monitor monthly: restaking adds slashing conditions over time, so re-read the risk disclosures on {n} whenever it adds new services.',
    'Risk and exit: slashing and stacked contract risk are real, and no second token is promised. Exit through the withdrawal flow on {c} and allow the full unbonding period.',
  ],
  btc: [
    'Open {n}, budget {g} on {c}, and confirm exactly how BTC or a BTC derivative is deposited and what claim token you receive.',
    'Deposit the equivalent of $100–200 through the primary flow only; wrapped and bridged BTC products differ sharply in custody, so read the backing page first.',
    'Verify the token you received, and test a small withdrawal back before adding anything more.',
    'Risk and exit: custody and bridge risk dominate this category. Exit through {n}’s redemption path; if redemption is one-way or unclear, treat the position as illiquid.',
  ],
  rwa: [
    'Open {n} on {c}, budget {g}, and read what real-world asset backs each product, who the issuer is, and what eligibility or KYC the app requires.',
    'Where eligible, allocate $100–200 to the shortest-duration, most liquid product on {n} — tokenised treasury-style products first — rather than long lock-ups.',
    'Verify your position and read the redemption terms: notice periods and minimums are common in RWA and decide your real exit cost.',
    'Monitor monthly: check NAV updates and issuer reports on {n}; RWA yields move slowly, so monthly checks are enough.',
    'Risk and exit: legal, custody and liquidity risk sit behind the token. Exit through the redemption flow on {c}; if redemption is waitlisted, that delay is part of the product.',
  ],
  options: [
    'Open {n} on {c}, budget {g}, and inspect the options markets or vaults: expiries, strikes and how settlement works.',
    'For vaults, deposit $50–100 into the largest vault; for order-book options, start with one small, short-dated position you fully understand.',
    'Track the position to expiry at least weekly; options positions decay by design, so an unmonitored position is a donation.',
    'Risk and exit: premiums and vault shares can go to zero in a bad week. Exit by withdrawing from the vault after an epoch ends, or closing the position on {c} before expiry.',
  ],
  indexes: [
    'Open {n} on {c}, budget {g}, and inspect each index token’s constituents and weights before buying; the methodology page is the product.',
    'Buy $100–200 of the broadest index on {n} through the app’s mint flow where supported, so issuance is recorded against your wallet.',
    'Verify the index token balance and compare its price with the sum of constituents monthly; persistent premiums or discounts matter.',
    'Risk and exit: index tokens add manager and rebalancing risk to market risk. Exit by redeeming through {n} or selling on {c}, and check redemption fees first.',
  ],
  cex: [
    'Open {n} and create an account only if you are comfortable with its KYC requirements; a centralised venue’s pre-token case rests on its own listing and rewards pages.',
    'Deposit the equivalent of $50–100 and make a few ordinary spot trades on the most liquid pairs; your cost here is trading fees rather than gas on {c}.',
    'Inspect any earn, launchpool or rewards section {n} runs and record the terms; participation there is the closest analogue to farming on a centralised venue.',
    'Risk and exit: counterparty risk is the whole story with centralised venues. Withdraw to your own wallet on {c} regularly and never treat an exchange balance as storage.',
  ],
  launchpad: [
    'Open {n} on {c}, budget {g}, and read how allocations work: staking, holding or lottery mechanics differ per sale and change the cost of joining.',
    'Complete the smallest qualifying action for one live sale — for example a minimum stake of $50–150 — rather than spreading across every launch.',
    'Record the sale terms, vesting schedule and refund policy before committing; illiquid vesting is the hidden cost of launchpads.',
    'Risk and exit: most launches trade down after listing. Exit by unstaking after the sale settles on {c}; if refunds are not offered, size the ticket as if the full amount is spent.',
  ],
  basis: [
    'Open {n} on {c}, budget {g}, and read the strategy page: which venues it trades, what its delta-neutral claim rests on and what fees it takes.',
    'Deposit $100–200 of stablecoins into the main strategy vault; a basis strategy is a yield product, not a directional bet, when run honestly.',
    'Verify your share balance and track the reported APY against funding-rate conditions monthly; falling funding means falling yield.',
    'Risk and exit: venue, funding and execution risk stack here. Exit by redeeming from the vault on {c} and allow for settlement delays after volatile weeks.',
  ],
  generic: [
    'Research first: open {n} on {c} and verify what the product actually does today — live app, documentation and contract links — before moving any funds.',
    'Confirm the chains {n} supports and the real cost of using it: budget {g} and price one small end-to-end transaction before committing to a routine.',
    'If a live product exists, make one minimal genuine transaction of $25–50 and record it; if the app is waitlist-only, join the waitlist and stop there.',
    'Risk and exit: no verified transaction route is published for this category in the snapshot, so treat this as research, not a route. No token is promised; if you cannot verify an exit path on {c}, the correct position size is zero.',
  ],
};

const BP_BY_CATEGORY: Record<string, string> = {
  Lending: 'lending', 'Uncollateralized Lending': 'lending', 'Collateral Markets': 'lending',
  Dexs: 'dexs', Yield: 'yield', Farm: 'yield', 'Leveraged Farming': 'levfarm',
  'Yield Aggregator': 'yieldagg', 'Liquidity Manager': 'yieldagg',
  'Risk Curators': 'curator', 'Onchain Capital Allocator': 'curator',
  Bridge: 'bridge', 'Cross Chain Bridge': 'bridge', 'Canonical Bridge': 'bridge',
  Derivatives: 'derivatives', 'Interest Rate Derivatives': 'derivatives', Synthetics: 'synthetics',
  CDP: 'cdp', 'CDP Manager': 'cdp', 'Algo-Stables': 'cdp', 'Dual-Token Stablecoin': 'cdp',
  'Stablecoin Issuer': 'stableissuer', 'Stablecoin Wrapper': 'stableissuer',
  'Liquid Staking': 'lst', 'Staking Pool': 'lst',
  Restaking: 'restaking', 'Liquid Restaking': 'restaking',
  'Anchor BTC': 'btc', 'Decentralized BTC': 'btc', 'Restaked BTC': 'btc',
  RWA: 'rwa', Options: 'options', 'Options Vault': 'options', Indexes: 'indexes',
  CEX: 'cex', CeDeFi: 'cex', Launchpad: 'launchpad', 'Basis Trading': 'basis',
};

export function blueprintKey(category: string): string {
  return BP_BY_CATEGORY[category] ?? 'generic';
}

export function farmSteps(p: Protocol): string[] {
  const chain = p.chains?.[0] ?? null;
  const chainName = chain ?? 'its primary chain';
  const gas = gasFor(chain);
  return BLUEPRINTS[blueprintKey(p.category)]!.map((s) =>
    s.replaceAll('{n}', p.name).replaceAll('{c}', chainName).replaceAll('{g}', gas),
  );
}

// ---------------------------------------------------------------------------
// Board assembly and the dashboard payload.

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

export const BOARD_ROWS = 240;

const byValue = (x: Scored, y: Scored): number =>
  y.v50 - x.v50 || y.p.tvl_usd - x.p.tvl_usd || (x.p.slug < y.p.slug ? -1 : x.p.slug > y.p.slug ? 1 : 0);

function peersFor(p: Protocol, snapshot: Snapshot): [string, number, number][] {
  return snapshot.protocols
    .filter((q) => q.category === p.category && hasToken(q) && (q.mcap_usd ?? 0) > 0)
    .sort((x, y) => Math.abs(Math.log(x.tvl_usd / p.tvl_usd)) - Math.abs(Math.log(y.tvl_usd / p.tvl_usd)) || (x.slug < y.slug ? -1 : 1))
    .slice(0, 3)
    .map((q) => [q.name, Math.round(q.tvl_usd), Math.round(q.mcap_usd!)] as [string, number, number]);
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: unknown } {
  const cal = buildCalibration(snapshot);
  cal.loo = leaveOneOut(snapshot);
  // Eligibility follows the snapshot's own definition of a protocol still waiting on a
  // launch of its own: the watchlist, plus every pre-token protocol below the floor.
  // Above the floor, a tokenless entry the watchlist leaves out is a wrapped, staked or
  // bridged product of a token that already trades (or a versioned duplicate) — pricing
  // it as a future launch would double-count its parent's token.
  const watchSet = new Set(snapshot.watchlist);
  const candidates = snapshot.protocols
    .filter((p) => !hasToken(p) && (watchSet.has(p.slug) || p.tvl_usd < snapshot.floor_usd))
    .map((p) => score(p, snapshot, cal));
  const watchers = candidates.filter((s) => s.watch);
  const rest = candidates.filter((s) => !s.watch).sort(byValue);
  const picked = [...watchers, ...rest.slice(0, Math.max(0, BOARD_ROWS - watchers.length))].sort(byValue);

  const board: BoardRow[] = picked.map((s, i) => ({
    slug: s.p.slug,
    name: s.p.name,
    rank: i + 1,
    implied_value_usd: clamp(Math.round(s.v50), 1, 100_000_000_000_000),
    farm_steps: farmSteps(s.p),
  }));

  const round3 = (x: number): number => Math.round(x * 1000) / 1000;
  const rows = picked.map((s, i) => [
    i + 1,
    s.p.slug,
    s.p.name,
    s.p.category,
    (s.p.chains ?? []).join('|'),
    Math.round(s.p.tvl_usd),
    Math.round((s.p.change_7d ?? 0) * 10) / 10,
    Math.round(s.v25),
    Math.round(s.v50),
    Math.round(s.v75),
    s.confidence,
    s.watch ? 1 : 0,
    round3(s.g),
    round3(s.a),
    round3(s.c),
    s.peers,
    blueprintKey(s.p.category),
    s.age ?? -1,
    peersFor(s.p, snapshot),
  ]);

  const cats = [...cal.byCategory.entries()]
    .map(([cat, e]) => [cat, e.n, round3(e.mult.p25), round3(e.mult.p50), round3(e.mult.p75)] as [string, number, number, number, number])
    .sort((x, y) => y[3] - x[3]);

  const radar = {
    name: 'MINTSCOPE',
    as_of: snapshot.as_of,
    floor_usd: snapshot.floor_usd,
    n_protocols: snapshot.protocols.length,
    watch_n: watchers.length,
    cal_n: cal.n,
    cal_fallback: cal.fallback ? 1 : 0,
    global: { p25: round3(cal.global.p25), p50: round3(cal.global.p50), p75: round3(cal.global.p75) },
    cats,
    loo: cal.loo,
    bp: BLUEPRINTS,
    gas: GAS,
    rows,
  };
  return { board, radar };
}

export function dataScript(radar: unknown): string {
  return `window.MINTSCOPE=${JSON.stringify(radar)};\n`;
}

/** The gate's board rules, restated: refuse early rather than be refused. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board has ${board.length} rows, outside 100..4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let prev = Infinity;
  let first = -1;
  let allSame = true;
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (row.rank !== i + 1) return `row ${i}: rank is ${row.rank}, expected ${i + 1}`;
    if (!slugs.has(row.slug)) return `row ${row.slug}: not a protocol in the snapshot`;
    if (seen.has(row.slug)) return `row ${row.slug}: duplicate slug`;
    seen.add(row.slug);
    if (!row.name) return `row ${row.slug}: empty name`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0 || row.implied_value_usd > 100_000_000_000_000) {
      return `row ${row.slug}: implied value ${row.implied_value_usd} is not a positive integer within the cap`;
    }
    if (row.implied_value_usd > prev) return `row ${row.slug}: implied value rises with rank`;
    if (first === -1) first = row.implied_value_usd;
    if (row.implied_value_usd !== first) allSame = false;
    prev = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `row ${row.slug}: ${row.farm_steps.length} farm steps, outside 3..12`;
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `row ${row.slug}: a farm step is ${len} characters, outside 20..600`;
    }
  }
  if (allSame) return 'every implied value is identical: not a ranking';
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist protocol ${slug} is missing from the board`;
  }
  return null;
}
