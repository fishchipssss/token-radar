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

// ---------------------------------------------------------------------------
// Protocol-specific playbook overrides for the 40 watchlist protocols and the
// 20 highest-ranked discovery rows. Each set is written for that protocol from
// the snapshot's own facts (its chains, category, scale) and the standard
// shape of its product class; anything the snapshot cannot confirm is phrased
// conditionally. board.json and the dashboard both read these same strings.

export const OVERRIDES: Record<string, string[]> = {
  'steakhouse-financial': [
    'Open Steakhouse Financial and start on Base, its deepest market: connect a wallet and budget $0.10–2 in gas on Base; Ethereum mainnet vaults are also listed, but the same deposit there costs $5–30 in gas.',
    'Inspect Steakhouse’s curated vault list before depositing: note each vault’s collateral set, loan-to-value caps and total supplied, and prefer the largest USDC vault so the position stays easy to exit.',
    'Supply $150–250 of USDC to that vault in one transaction, approving only the amount you deposit; record the vault share balance and the current supply APY in your own tracker.',
    'Re-check the vault page every two weeks, about 10 minutes: Steakhouse can reallocate across markets and adjust risk parameters without asking depositors, so confirm your vault still holds what you accepted.',
    'Risk and exit: curated vaults stack credit and liquidation risk on top of lending risk, and no token is promised. Withdraw from the same vault page on Base; in stressed markets withdrawals depend on available liquidity.',
  ],
  gauntlet: [
    'Open Gauntlet and begin on Base or Arbitrum, where its curated vaults are cheapest to use: budget $0.10–2 in gas per chain and confirm which network holds the vault you want before bridging anything.',
    'Read the vault’s risk page first: Gauntlet publishes its parameter methodology, so note the collateral types, LTV limits and total supplied for the largest USDC vault before you commit funds.',
    'Supply $150–250 of USDC to that vault, approving only the deposit amount; save the vault address and your share balance so you can verify the position outside the app as well.',
    'Monitor monthly, about 10 minutes: Gauntlet adjusts vault allocations algorithmically, so compare the vault’s current markets and APY against what you originally accepted and note any drift.',
    'Risk and exit: a curator vault is only as safe as its weakest market. Withdraw from the vault page on the same chain you deposited on; if liquidity is thin, withdraw in tranches rather than forcing one large exit.',
  ],
  veda: [
    'Open Veda on Ethereum, its home chain, and budget $5–30 in gas; its vaults also appear on Base and Arbitrum, where the same workflow costs $0.10–2, so pick the chain you already hold funds on.',
    'Inspect Veda’s vault catalogue and identify what each vault actually does — Veda routes deposits into lending and restaking strategies, so read the strategy description and the underlying venues before choosing.',
    'Deposit $150–300 of a major stablecoin or ETH into the largest, longest-running vault; avoid newly launched vaults until they have a visible track record in the app.',
    'Verify your share balance after the deposit confirms, then re-check the share price after 24 hours to confirm the vault is deploying funds where its description says it should.',
    'Risk and exit: Veda stacks its own contract risk on every underlying strategy’s risk. Redeem from the same vault page and check for withdrawal queues before you need the funds back.',
  ],
  usdd: [
    'Open USDD and work on Tron first if you can: that is its native chain and fees there are minimal; the Ethereum and BNB Chain versions cost more per action, so budget accordingly before choosing.',
    'Read how USDD is collateralised — its vaults and the Peg Stability Module — and note the collateral types, mint fees and redemption terms the app shows before minting or buying anything.',
    'Simulate a vault: work out the liquidation price for $200–300 of collateral at a conservative 200%+ ratio; only open the vault if the minimum debt and fees still make sense at that size.',
    'If you proceed, mint a small amount of USDD, verify the balance, and test the redemption or swap-back path with a fraction before holding a larger position.',
    'Risk and exit: CDP risk is liquidation penalties plus depeg risk on the issued stablecoin. Exit by repaying the minted USDD and closing the vault, recovering your collateral in one flow.',
  ],
  upshift: [
    'Open Upshift on Ethereum and budget $5–30 in gas; it also lists vaults on Avalanche and Base, where fees are lower, so deposit on the chain where you already keep funds.',
    'Compare Upshift’s vaults side by side: note each vault’s asset, strategy type and any lock-up or epoch terms, since allocator vaults differ mainly in what they route into.',
    'Deposit $150–250 into the largest vault holding a major stablecoin; record the share price at entry so later checks can separate real yield from price noise.',
    'Monitor monthly, about 10 minutes: check for strategy migrations or fee changes, and confirm the vault’s reported APY still matches the strategy it claims to run.',
    'Risk and exit: allocator vaults inherit every underlying venue’s risk plus their own. Redeem from the same vault page and allow for settlement delays after volatile weeks.',
  ],
  'bittensor-dtao': [
    'Open Bittensor dTAO and treat it as its own ecosystem: activity happens on the Bittensor chain itself, so first confirm how the app onboards funds and what wallet it expects before moving anything.',
    'Inspect the subnet market list: dTAO staking is spread across subnets, each with its own token price and emissions, so compare subnet size and liquidity rather than staking into the first one shown.',
    'Stake a small position — the equivalent of $100–200 — into one or two large, established subnets, and record the exchange rate between TAO and each subnet token you receive.',
    'Verify the staked balance in your wallet and re-check the subnet token prices after a week; dTAO prices move independently of TAO, so track both legs of the position.',
    'Risk and exit: subnet tokens can be illiquid and volatile, and staking interfaces vary in quality. Exit by unstaking through the same interface and swapping back in small tranches.',
  ],
  'nonce-capital': [
    'Open Nonce Capital on Ethereum and budget $5–30 in gas; an Optimism deployment is also listed, where the same actions cost $0.10–2 if you prefer to work there.',
    'Inspect its curated vaults before depositing: note the collateral accepted, the LTV limits Nonce sets and each vault’s total supplied, and start with the largest stablecoin vault.',
    'Supply $100–200 of a major stablecoin, approving only the deposit amount, and record the supply APY and utilisation at entry for later comparison.',
    'Re-read the vault page every two weeks: curators can change allocations and parameters unilaterally, so confirm the vault’s risk profile has not quietly changed under your deposit.',
    'Risk and exit: curated lending adds credit and liquidation risk to ordinary lending risk. Withdraw from the vault page on the same chain; stressed markets can make withdrawals partial.',
  ],
  onre: [
    'Open OnRe on Solana and budget $0.02–0.50 in fees; as an RWA product, start by reading what asset backs each offering, who issues it and what eligibility checks the app requires.',
    'Check eligibility before anything else: RWA offerings often carry KYC or region restrictions and minimum amounts, so confirm you qualify and that the minimum fits a $100–200 test size.',
    'Where eligible, allocate to the shortest-duration, most liquid product listed rather than long lock-ups, and verify the position or receipt token in your Solana wallet.',
    'Read the redemption terms carefully — notice periods and settlement windows are normal in RWA — and set a calendar reminder for the first date you could actually exit.',
    'Risk and exit: legal, custody and liquidity risk sit behind the token. Exit through OnRe’s redemption flow on Solana; if redemption is waitlisted, that delay is part of the product’s real cost.',
  ],
  opentrade: [
    'Open OpenTrade and choose your chain deliberately: it lists products on Avalanche and Ethereum (plus Plume), and the same deposit is far cheaper on Avalanche, so start there if you hold funds on it.',
    'Read the product disclosures first: OpenTrade offers tokenised treasury-style products, so note the issuer, the underlying asset, the yield source and any eligibility or KYC requirements.',
    'Where eligible, allocate $100–200 to the shortest-duration product and verify the position in your wallet; record the stated APY and the redemption schedule at entry.',
    'Monitor monthly: check NAV or yield updates and any issuer reports in the app; RWA yields move slowly, so monthly checks are enough unless redemption terms change.',
    'Risk and exit: issuer and custody risk dominate, not market volatility. Exit through the redemption flow on the chain you used, and do not assume same-day settlement.',
  ],
  rockawayx: [
    'Open RockawayX and pick a working chain — it curates vaults across Ethereum, Solana and Base among others; start on Base or Solana where fees are lowest and its vaults are visible.',
    'Inspect the vault list with a curator’s eye: note each vault’s collateral, LTV caps and total supplied, and prefer the largest stablecoin vault over higher-yielding exotic collateral.',
    'Supply $100–200 of a major stablecoin on your chosen chain, approving only that amount, and save the vault’s page so you can re-check its parameters later.',
    'Monitor every two weeks, about 10 minutes: RockawayX can reallocate vaults across markets, so verify your vault’s current collateral mix still matches what you accepted.',
    'Risk and exit: curator vaults carry layered credit and liquidation risk. Withdraw from the same vault page; in stressed markets, exit in tranches as liquidity allows.',
  ],
  'plume-vaults': [
    'Open Plume Vaults and note it spans two worlds: vaults on Plume Mainnet itself and on Ethereum — read which chain each vault lives on before depositing, and budget gas for that chain.',
    'Inspect what each vault holds: Plume is an RWA-focused chain, so vaults may route into tokenised real-world assets; read the underlying asset and issuer description for the vault you pick.',
    'Deposit $100–200 into the largest vault whose underlying you understand; record the share price and any lock-up or redemption notice the vault page states.',
    'Monitor monthly: check the vault’s reported value against its underlying asset’s updates, and re-read redemption terms before adding anything more.',
    'Risk and exit: RWA vaults add legal and liquidity risk to ordinary vault risk. Redeem through the same vault page on the same chain, and expect settlement to follow the underlying asset’s schedule, not yours.',
  ],
  symbiotic: [
    'Open Symbiotic on Ethereum and budget $5–30 in gas; it is a collateral and restaking marketplace, so start by reading which networks and operators a vault’s collateral would secure.',
    'Inspect the vault list: note each vault’s accepted collateral, its curators and the slashing conditions described, since Symbiotic vaults differ mainly in who can slash what.',
    'Deposit $100–200 worth of ETH or a major liquid staking token into the largest vault whose terms you fully understand; keep the deposit receipt in the same wallet.',
    'Verify your vault balance and note the withdrawal window or queue the vault specifies before assuming the funds are reachable on demand.',
    'Risk and exit: restaking collateral can be slashed by the networks it secures, on top of contract risk. Exit through the vault’s withdrawal flow on Ethereum and allow the full unbonding period.',
  ],
  hyperithm: [
    'Open Hyperithm and choose a chain where its curated vaults are active — Ethereum, Arbitrum and Base are all listed; Base and Arbitrum keep fees at $0.10–2, so start there.',
    'Inspect its vaults before depositing: note the collateral sets, LTV limits and total supplied per vault, and prefer the largest stablecoin vault for a first position.',
    'Supply $100–200 of a major stablecoin, approving only the deposit amount, and record the vault’s APY and utilisation at entry.',
    'Monitor every two weeks: Hyperithm can shift allocations between markets, so re-read your vault’s page and confirm its risk parameters have not changed materially.',
    'Risk and exit: curated vaults stack credit and liquidation risk. Withdraw from the same vault page on the same chain; partial withdrawals are normal when market liquidity is thin.',
  ],
  r25: [
    'Open R25 on Pharos or Sui — those are its two listed chains — and read what real-world asset each product holds, who issues it and what the redemption schedule is before allocating anything.',
    'Check eligibility and minimums first: RWA products frequently gate by region or accreditation and set minimum tickets, so confirm a $100–200 position is even possible before planning further.',
    'Where eligible, allocate to the shortest-duration product and verify the receipt or position token in your wallet on the chain you used.',
    'Monitor monthly: read issuer updates and NAV publications in the app, and diarise the redemption windows since RWA exits happen on the issuer’s calendar.',
    'Risk and exit: legal, custody and liquidity risk are the product. Exit only through R25’s redemption flow; if redemption is periodic, price that delay into whether the yield is worth it.',
  ],
  'lightning-network': [
    'Open the Lightning Network entry and be clear about what it is: a Bitcoin payments layer, not an app with accounts — farming it means running real Lightning payments, so start by setting up a reputable Lightning wallet.',
    'Fund the wallet with a small amount of BTC — the equivalent of $25–50 is plenty — and note that opening payment channels locks BTC on-chain and costs ordinary Bitcoin transaction fees.',
    'Make a few genuine small payments or receive-and-forward tests to addresses you control, and observe how routing fees and channel liquidity behave in practice.',
    'Inspect your channel balances after a week: Lightning positions are just channel liquidity, so the useful skill is keeping channels balanced rather than chasing volume.',
    'Risk and exit: there is no token and no points programme to farm here; the honest play is learning the rails cheaply. Exit by closing channels and settling back to on-chain BTC.',
  ],
  'k3-capital': [
    'Open K3 Capital and work on Arbitrum or Optimism, where its curated vaults are listed and fees run $0.10–2; Ethereum is also supported but costs $5–30 per action.',
    'Inspect the vault list before depositing: note each vault’s collateral, LTV limits and total supplied, and start with the largest stablecoin vault rather than the highest advertised APY.',
    'Supply $100–200 of a major stablecoin, approving only the amount you deposit, and record the vault’s APY and utilisation at entry.',
    'Re-check every two weeks, about 10 minutes: K3 can reallocate across markets and chains, so confirm your vault’s current collateral and parameters still match your risk tolerance.',
    'Risk and exit: curator vaults layer credit and liquidation risk over lending risk. Withdraw from the same vault page on the same chain; stressed markets can make exits partial.',
  ],
  'hive-protocol': [
    'Open Hive Protocol on BSquared and start with research: it is chain infrastructure rather than a consumer app, so verify what user-facing product actually exists today — live app, documentation and contract links — before moving funds.',
    'Confirm the real cost of using it: budget a small gas allowance on BSquared and price one minimal end-to-end transaction before committing to any routine.',
    'If a live product exists, make one minimal genuine transaction of $25–50 and record it; if access is waitlist or developer-only, join the waitlist and stop there.',
    'Risk and exit: no verified consumer transaction route is published for this entry, so treat it as research, not a route. If you cannot verify an exit path on BSquared, the correct position size is zero.',
  ],
  'tori-finance': [
    'Open Tori Finance on Ethereum and budget $5–30 in gas; as a basis-trading product, first read its strategy page: which venues it trades, what its delta-neutral claim rests on and what fees it takes.',
    'Check the strategy’s reported history in the app — funding regimes change, so look at how the stated APY behaved across calm and volatile periods, not just the current number.',
    'Deposit $100–200 of stablecoins into the main strategy vault if the terms are clear; record your share balance and the entry share price.',
    'Monitor monthly: compare the reported APY with prevailing funding rates; falling funding means falling yield, and a widening gap between the two is a warning sign.',
    'Risk and exit: venue, funding and execution risk stack in basis strategies. Redeem from the vault page on Ethereum and allow for settlement delays after volatile weeks.',
  ],
  clearstar: [
    'Open Clearstar and start on Base or Arbitrum, where its curated vaults are listed and fees are $0.10–2; it spans many chains, so confirm the vault you want actually lives on your chosen chain.',
    'Inspect the vault list: note collateral types, LTV caps and total supplied per vault, and prefer the largest stablecoin vault over smaller, higher-yielding ones.',
    'Supply $100–200 of a major stablecoin, approving only the deposit amount; save the vault page and your share balance for later verification.',
    'Monitor every two weeks: Clearstar can reallocate vaults across its many markets, so re-read your vault’s parameters and confirm nothing material has changed.',
    'Risk and exit: curated lending adds credit and liquidation risk. Withdraw from the same vault page on the same chain; in thin markets, exit in tranches.',
  ],
  lagoon: [
    'Open Lagoon and pick a chain where you already hold funds — it runs vaults across Ethereum, Base, Arbitrum and many more; Base and Arbitrum keep the gas budget at $0.10–2.',
    'Compare Lagoon’s vaults side by side: each is an allocator strategy, so note the underlying venues each vault routes into, its asset and any epoch or lock-up terms.',
    'Deposit $100–200 into the largest vault holding a major stablecoin, and record the share price at entry so later checks measure yield rather than noise.',
    'Monitor monthly, about 10 minutes: watch for strategy migrations and fee changes, which quietly change what a vault deposit is exposed to.',
    'Risk and exit: allocator vaults inherit every underlying protocol’s risk. Redeem from the same vault page and allow for withdrawal delays in stressed markets.',
  ],
  b14g: [
    'Open b14g and start by reading its restaking terms carefully: it works with Bitcoin through CORE and Babylon Genesis, so confirm exactly which asset you deposit and what claim you receive.',
    'Verify the deposit flow and the withdrawal path before staking anything — BTC restaking products differ sharply in custody, and the exit route matters more than the entry rate.',
    'If the terms are clear, restake the equivalent of $100–200 through the primary flow only, and keep the transaction record and receipt token in the same wallet.',
    'Test a small withdrawal early rather than after building a larger position; note the unbonding period the product actually enforces.',
    'Risk and exit: custody, bridge and slashing risk stack here, and TVL fell sharply in the snapshot week, which argues for small size. Exit through b14g’s redemption path and treat unclear redemption as illiquidity.',
  ],
  axis: [
    'Open Axis on Ethereum and budget $5–30 in gas; read the strategy page first to see which venues its basis trades run on and what the delta-neutral claim depends on.',
    'Compare the reported APY with current funding-rate conditions yourself; a basis product’s yield should roughly track funding, and a large unexplained premium is a risk signal.',
    'Deposit $100–200 of stablecoins into the main vault if the terms are transparent, recording your share balance and entry price.',
    'Monitor monthly: track reported yield against funding conditions and watch for changes to the venue list or fee schedule in the app.',
    'Risk and exit: funding can flip negative and venues can fail; both hit a basis vault directly. Redeem from the vault page on Ethereum and allow settlement time after volatile weeks.',
  ],
  saturn: [
    'Open Saturn on Ethereum and budget $5–30 in gas; it wraps a stablecoin, so start by reading what backs the underlying asset and how the wrapper’s redemption works.',
    'Verify the wrap and unwrap path with a small amount first — $25–50 — and confirm the wrapped balance and the exchange rate you actually received.',
    'If the test round-trips cleanly, wrap $100–200 and hold the wrapped asset in the same wallet; record the rate so you can detect any drift or discount later.',
    'Check the wrapped asset’s market price against its redemption value monthly; a persistent discount is the market pricing the wrapper’s risk for you.',
    'Risk and exit: wrapper risk is depeg and redemption risk on top of the underlying’s. Exit by unwrapping through Saturn where offered, or selling on a liquid market on Ethereum.',
  ],
  lofty: [
    'Open Lofty on Algorand and start with its property listings: Lofty tokenises rental real estate, so read what each property token represents, its stated yield and its sale terms before buying.',
    'Check eligibility and minimums: property tokens can carry region restrictions and small minimum tickets, so confirm what a $100–200 position can actually buy.',
    'Where eligible, buy a small position in one or two listed properties rather than concentrating in a single house, and verify the tokens in your Algorand wallet.',
    'Monitor monthly: read rent distribution records and any property updates in the app; real-estate yields arrive slowly and irregularly compared with DeFi vaults.',
    'Risk and exit: legal, custody and thin secondary liquidity are the real risks. Exit by selling the property tokens on Lofty’s marketplace; expect days, not minutes, and a possible discount.',
  ],
  'galaxy-curation': [
    'Open Galaxy Curation and work on Base or Ethereum — Base keeps fees at $0.10–2; inspect its curated vault list before depositing anything.',
    'Note each vault’s collateral, LTV limits and total supplied, and start with the largest stablecoin vault; a curator’s name is not a substitute for reading the vault’s own parameters.',
    'Supply $100–200 of a major stablecoin, approving only the deposit amount, and record the APY and utilisation at entry.',
    'Monitor every two weeks: allocations and risk parameters can change without depositor consent, so re-read your vault’s page on a schedule rather than on news.',
    'Risk and exit: curated vaults carry layered credit and liquidation risk. Withdraw from the same vault page on the same chain; partial withdrawals are normal in stressed markets.',
  ],
  valos: [
    'Open Valos on Monad and read its product disclosures first: it is an RWA entry, so identify the underlying asset, the issuer and the redemption schedule before allocating.',
    'Check eligibility, KYC requirements and minimum ticket size; if the minimum exceeds a $200 test position, the correct action is to stop at research.',
    'Where eligible, allocate $100–200 to the shortest-duration product and verify the position token in your wallet on Monad.',
    'Monitor monthly: follow issuer reports and NAV updates in the app, and diarise redemption windows since exits follow the issuer’s calendar.',
    'Risk and exit: legal, custody and liquidity risk dominate. Exit through Valos’s redemption flow on Monad; a waitlisted redemption is a cost, not a surprise.',
  ],
  ember: [
    'Open Ember on Ethereum or Base — Base keeps fees at $0.10–2 — and read what real-world assets back its products, who issues them and what eligibility applies.',
    'Inspect the product list for duration and redemption terms; prefer the shortest-duration, most liquid offering for a first position.',
    'Where eligible, allocate $100–200 and verify the position in your wallet; record the stated yield and the first date redemption is possible.',
    'Monitor monthly: check issuer updates and any changes to redemption terms, which matter more for RWA than small yield movements.',
    'Risk and exit: issuer, custody and liquidity risk sit behind the token. Exit through Ember’s redemption flow on the chain you used; do not assume same-day settlement.',
  ],
  'armitage-by-wintermute': [
    'Open Armitage by Wintermute on Ethereum and budget $5–30 in gas; it is a curated-vault entry from a market-making firm, so start by reading its vault list rather than its brand.',
    'Note each vault’s collateral, LTV limits and total supplied, and choose the largest stablecoin vault for a first position.',
    'Supply $100–200 of a major stablecoin, approving only the deposit amount, and record the vault’s APY and utilisation at entry.',
    'Monitor every two weeks: curators can change allocations and parameters without asking depositors, so re-read the vault page regularly.',
    'Risk and exit: curated vaults stack credit and liquidation risk. Withdraw from the same vault page on Ethereum; in stressed markets withdrawals depend on available liquidity.',
  ],
  'doppler-finance': [
    'Open Doppler Finance and note its home chain is Ripple (XRPL), with an Ethereum presence as well; confirm which chain holds the product you are using before funding anything.',
    'Read how its CeDeFi yield is generated: which centralised venues or strategies sit behind it, and what custody you are accepting — that counterparty is the product.',
    'If the terms are transparent, allocate $100–200 through the primary flow and verify the position or receipt in your wallet.',
    'Monitor monthly: check reported yields against the stated strategy and watch for changes to venues, fees or withdrawal terms.',
    'Risk and exit: counterparty and custody risk dominate CeDeFi. Exit through Doppler’s withdrawal flow and never let a yield balance grow into storage-sized money.',
  ],
  curvance: [
    'Open Curvance on Monad, its listed chain, and connect a wallet; budget a small gas allowance on Monad and confirm the app lists live supply markets before moving funds.',
    'Supply $100–200 of a major stablecoin or the chain’s native asset into Curvance’s largest lending market, so the position stays easy to exit.',
    'Inspect your position page: record the supply APY, utilisation and any rewards programme the app itself shows, and keep a screenshot for your own tracking.',
    'Monitor weekly for 2–4 weeks, about 15 minutes a week: watch utilisation spikes and rate changes, and do not borrow against the position just to create activity.',
    'Risk and exit: lending carries smart-contract and bad-debt risk, and no token is promised. Withdraw from the same market page on Monad; a full exit should cost one transaction.',
  ],
  noble: [
    'Open Noble and start with research: Noble is its own chain in the Cosmos ecosystem, known for native stablecoin issuance, so verify what user-facing product exists today before moving funds.',
    'Confirm how funds get there — Noble connects through IBC — and price one small end-to-end transfer before committing to any routine; cross-chain minimums and fees decide whether small positions make sense.',
    'If a live product exists, make one minimal genuine transaction of $25–50 and record it; if the surface is issuer infrastructure only, stop at research.',
    'Risk and exit: no verified consumer transaction route is published for this entry, so treat it as research, not a route. If you cannot verify an exit path back through IBC, the correct position size is zero.',
  ],
  keyrock: [
    'Open Keyrock on Ethereum (an Arc deployment is also listed) and budget $5–30 in gas on mainnet; inspect its curated vault list before depositing.',
    'Note each vault’s collateral, LTV limits and total supplied; Keyrock’s background is market making, but the vault’s own parameters — not the brand — decide your risk.',
    'Supply $100–200 of a major stablecoin to the largest vault, approving only the deposit amount, and record APY and utilisation at entry.',
    'Monitor every two weeks: re-read the vault page for allocation or parameter changes, which curators can make without depositor consent.',
    'Risk and exit: curated vaults carry layered credit and liquidation risk. Withdraw from the same vault page on Ethereum; stressed markets can make withdrawals partial.',
  ],
  tydro: [
    'Open Tydro on Ink, its listed chain, connect a wallet and budget a small gas allowance on Ink; confirm the app lists live supply markets before moving funds.',
    'Supply $100–200 of a major stablecoin into Tydro’s largest lending market so the position stays easy to exit; approve only the amount you deposit.',
    'Inspect your position page: record the supply APY, utilisation and any rewards the app itself displays, and keep your own note of the entry terms.',
    'Monitor weekly for 2–4 weeks, about 15 minutes a week: watch utilisation and rate changes, and keep the position small while the market is young.',
    'Risk and exit: lending on a young chain adds bridge and liquidity risk to contract risk. Withdraw from the same market page on Ink; test the exit with a partial withdrawal first.',
  ],
  infinifi: [
    'Open infiniFi on Ethereum and budget $5–30 in gas (Base and Monad deployments are also listed and cheaper); read how its yield is generated — it structures deposits across maturities — before depositing.',
    'Compare the maturity options in the app: longer lock-ups should pay more, so note the exact unlock schedule for the option you choose rather than only its APY.',
    'Deposit $100–200 into the shortest-maturity option that still earns a meaningful rate, and verify your position and its unlock date in the app.',
    'Monitor monthly: check the position’s value and any changes to the maturity schedule or underlying allocations.',
    'Risk and exit: the lock-up is the product’s main cost — your exit is the maturity date or the redemption flow on the chain you used, so never deposit funds you may need earlier.',
  ],
  'reti-pooling': [
    'Open Reti Pooling on Algorand and read how its staking pools work: which validators the pool delegates to, what fees it takes and how rewards are distributed.',
    'Stake the equivalent of $100–200 of ALGO through the primary pooling flow and verify the receipt or pool position in your Algorand wallet.',
    'Record the pool’s stated reward rate and check after one reward cycle whether distributions match what the pool page describes.',
    'Monitor monthly: watch validator or fee changes announced by the pool, which change your real return without any action from you.',
    'Risk and exit: staking-pool risk is validator performance and pool governance, plus ALGO price risk. Exit through the pool’s unstaking flow on Algorand and note any unbonding period.',
  ],
  'gami-labs': [
    'Open Gami Labs and choose a chain where its curated vaults are active — Stellar is its first listed chain, with Ethereum and Base also supported; Base keeps fees at $0.10–2.',
    'Inspect the vault list: note collateral, LTV limits and total supplied per vault, and start with the largest stablecoin vault on your chosen chain.',
    'Supply $100–200 of a major stablecoin, approving only the deposit amount, and record the vault’s APY and utilisation at entry.',
    'Monitor every two weeks: curators can reallocate and adjust parameters without depositor consent, so re-read your vault’s page on schedule.',
    'Risk and exit: curated vaults stack credit and liquidation risk. Withdraw from the same vault page on the same chain; in stressed markets, exit in tranches.',
  ],
  'tulipa-capital': [
    'Open Tulipa Capital and work on Base or Ethereum — Base keeps fees at $0.10–2; inspect its curated vault list before depositing anything.',
    'Note each vault’s collateral set, LTV limits and total supplied, and prefer the largest stablecoin vault over higher-yielding exotic collateral.',
    'Supply $100–200 of a major stablecoin, approving only the amount you deposit, and save the vault page for later parameter checks.',
    'Monitor every two weeks, about 10 minutes: verify your vault’s current collateral mix and APY still match what you accepted at entry.',
    'Risk and exit: curator vaults carry layered credit and liquidation risk. Withdraw from the same vault page; withdrawals depend on market liquidity in stressed conditions.',
  ],
  'yuzu-money': [
    'Open Yuzu Money on Plasma or Monad — its first listed chains — and read how its yield product works: what asset you deposit, where the yield comes from and what lock-up applies.',
    'Deposit $100–200 of a major stablecoin into the main product if the terms are clear, and verify your share or position balance in the app.',
    'Record the stated APY and check after two weeks whether the position value and any distributions match the product description.',
    'Monitor monthly: watch for changes to the underlying strategy, fees or withdrawal terms, which matter more than small APY movements.',
    'Risk and exit: yield products on young chains add bridge and liquidity risk to strategy risk. Redeem through the same product page on the chain you used, and test a partial exit early.',
  ],
  firelight: [
    'Open Firelight on Flare and start by reading its cover products: it is an insurance entry, so the useful actions are inspecting coverage terms, pricing and claims conditions — not depositing into a vault.',
    'Get a quote for a small, real coverage need if one is offered — for example cover on a position you actually hold — and note the premium, the coverage limit and the exclusions in writing.',
    'If you buy cover, keep it small (a premium of $10–25 is enough to learn the flow) and verify the policy or cover position in your wallet on Flare.',
    'Read the claims process before you need it: what evidence is required, who decides, and how long settlement takes; an insurance product is only its claims process.',
    'Risk and exit: cover can be declined at claim time and terms change per epoch. Exit is simply letting the cover lapse at the end of its term; never count unproven cover as protection in your sizing.',
  ],
  'mezo-earn': [
    'Open Mezo Earn on Mezo and read what its incentive programme actually rewards: Mezo is a Bitcoin-focused chain, so confirm which assets and actions its earn product accepts before moving funds.',
    'Bridge or deposit a small amount first — the equivalent of $50–100 — through the primary flow only, and verify the balance on Mezo before doing anything else.',
    'Complete the earn product’s stated actions with that test position, and record the terms you accepted: rates, lock-ups and how rewards are calculated.',
    'Monitor every two weeks: incentive terms on young chains change frequently, so re-read the earn page rather than assuming the original rate still applies.',
    'Risk and exit: bridge, chain and incentive risk stack here, and rewards are never guaranteed. Exit by withdrawing through the same flow back off Mezo, testing with a partial amount first.',
  ],
  'ink-bridge': [
    'Open Ink Bridge from Ethereum and verify the route is live in both directions before sending anything; budget $5–30 in gas on the Ethereum side.',
    'Make a first test deposit of about $25 of ETH or a major stablecoin to Ink, and time how long the credit actually takes against what the bridge page quotes.',
    'Verify the balance on Ink in your wallet, then test the withdrawal path back to Ethereum with the same small amount — canonical bridges can impose a waiting period on exits.',
    'Risk and exit: if the round trip works, route only planned transfers through it. Exit is the withdrawal flow itself; never leave funds mid-route, and note the exit delay before you need it.',
  ],
  'pulsechain-bridge': [
    'Open PulseChain Bridge from Ethereum and verify the supported assets and the destination representation of each asset before sending anything; budget $5–30 in gas on Ethereum.',
    'Send a first test transfer of about $25 and verify what actually arrives on PulseChain — the asset version and amount — in your wallet.',
    'Check the return path and its terms before any larger transfer; bridges into smaller ecosystems can be slower or thinner in one direction.',
    'Risk and exit: bridge and ecosystem liquidity risk dominate. Keep test sizes small, and treat the exit as proven only after you have completed one round trip yourself.',
  ],
  'polygon-zkevm-bridge': [
    'Open the Polygon zkEVM Bridge from Ethereum and confirm the asset list and claim process; bridging in is only half the flow — withdrawals require a claim step.',
    'Deposit about $25 of ETH as a test, verify the balance on Polygon zkEVM, and note the actual arrival time.',
    'Test the full exit: initiate a withdrawal back to Ethereum and complete the claim step when it becomes available, noting the total elapsed time and cost.',
    'Risk and exit: the claim-based exit is the part most users never test. Only route planned transfers after one clean round trip; your exit is the same bridge’s withdrawal-plus-claim flow.',
  ],
  'aegis-yusd': [
    'Open Aegis YUSD on Ethereum (a BNB Chain deployment is also listed) and read the strategy page: YUSD is a basis-trading stablecoin, so identify the venues and hedges behind it.',
    'Compare its stated yield with prevailing funding rates; the yield should roughly track funding, and a large unexplained premium is a risk signal, not a gift.',
    'If terms are clear, mint or buy $100–200 of YUSD through the primary flow and verify the balance; test the redemption path with a small amount early.',
    'Risk and exit: venue, funding and depeg risk stack in basis stablecoins. Exit by redeeming through Aegis where offered, or selling on a liquid market, and size as if redemption could pause.',
  ],
  'manta-cedefi': [
    'Open Manta CeDeFi on Manta and read what generates its yield: which centralised venues or strategies sit behind it and what custody you accept by depositing.',
    'Allocate $100–200 through the primary flow only if the terms are transparent, and verify the position or receipt in your wallet.',
    'Monitor monthly: compare reported yield with the stated strategy and watch for changes to venues, fees or withdrawal terms.',
    'Risk and exit: counterparty and custody risk are the product. Exit through the withdrawal flow on Manta and never let a yield balance grow into storage-sized money.',
  ],
  'scroll-bridge': [
    'Open Scroll Bridge from Ethereum and verify the supported assets and the withdrawal process; Scroll exits run through the bridge’s own finalisation step.',
    'Deposit about $25 of ETH as a test transfer, verify the balance on Scroll, and note fees and arrival time.',
    'Complete one full exit back to Ethereum, including any finalise or claim step, before routing anything larger.',
    'Risk and exit: canonical bridge risk plus exit latency. Your proven exit is the same bridge’s withdrawal flow; never leave funds mid-route.',
  ],
  'liminal-basis': [
    'Open Liminal Basis on Hyperliquid L1 and read the strategy description: which markets it hedges across and what its delta-neutral claim rests on.',
    'Deposit $100–200 of stablecoins into the main vault if terms are clear, and record your share balance and entry price.',
    'Monitor monthly: compare reported APY with funding conditions on Hyperliquid; falling funding should mean falling yield, and divergence is a warning.',
    'Risk and exit: venue and funding risk stack, concentrated on one ecosystem. Redeem from the vault page on Hyperliquid L1 and allow settlement time after volatile weeks.',
  ],
  suibridge: [
    'Open SuiBridge from Ethereum and verify which assets it carries and what the Sui-side representation of each asset is before sending anything; budget $5–30 in gas on Ethereum.',
    'Send a test transfer of about $25 and verify the received asset and amount in your Sui wallet, noting total time and fees.',
    'Test the return route to Ethereum with the same amount before any larger transfer; a bridge exit is only real once you have used it.',
    'Risk and exit: bridge and wrapped-asset risk dominate. Keep sizes small until one clean round trip is done; exit is the same bridge’s return flow.',
  ],
  'txflow-bridge': [
    'Open TxFlow Bridge on Arbitrum and verify the routes it actually serves — which destination chains and assets — before planning a transfer; budget $0.10–2 in gas on Arbitrum.',
    'Make a first test transfer of about $25 on a route you genuinely need, and verify settlement, fee and received amount on the destination chain.',
    'If the test settles cleanly, route $50–100 of planned transfers over 2–3 weeks rather than one large move, keeping a record of each hop.',
    'Risk and exit: bridges are a historically exploited category and transfers can stall. Exit is simply stopping: keep balances on the destination chain and never leave funds mid-route.',
  ],
  drakewell: [
    'Open Drakewell — it lists Arbitrum, Ethereum and Aleo — and read the strategy page for its basis product: venues, hedge mechanics and fees.',
    'Deposit $100–200 of stablecoins into the main vault on the chain you already use, and record share balance and entry price.',
    'Monitor monthly: track reported APY against funding conditions and watch for venue or fee changes in the app.',
    'Risk and exit: funding and venue risk stack in basis products. Redeem from the vault page on the chain you used and allow settlement delays after volatile weeks.',
  ],
  'arrakis-modular': [
    'Open Arrakis Modular on Ethereum or Base and inspect its liquidity vaults: Arrakis manages concentrated-liquidity positions, so note each vault’s pair, range strategy and fee tier.',
    'Deposit $50–100 into the largest major-pair vault (Base keeps gas at $0.10–2) and verify your share balance.',
    'Check the position after a week: compare vault value with simply holding the pair, so you can see management fees and impermanent loss separately.',
    'Risk and exit: managed LP adds manager and range risk to impermanent loss. Exit by redeeming vault shares on the same chain; in volatile weeks, expect the position to lag a plain hold.',
  ],
  'project-x': [
    'Open Project X on Hyperliquid L1 and confirm the swap interface lists live pools for major pairs before trading; budget a small fee allowance on Hyperliquid.',
    'Make 3–5 small swaps totalling $50–150 across different days on major pairs, checking price impact and minimum received on each.',
    'Inspect the pool pages: note depth and fee tiers before considering any liquidity provision, and skip LP entirely if the ranges are unclear.',
    'Risk and exit: DEX use carries slippage and contract risk, and volume alone guarantees nothing. Exit by swapping back on Hyperliquid L1 in one session.',
  ],
  're7-labs': [
    'Open Re7 Labs and pick a chain where its curated vaults are active — Ethereum, Base and Optimism are all listed; Base and Optimism keep fees at $0.10–2.',
    'Inspect the vault list: note collateral, LTV limits and total supplied, and start with the largest stablecoin vault.',
    'Supply $100–200 of a major stablecoin, approving only the deposit amount, and record APY and utilisation at entry.',
    'Monitor every two weeks for curator reallocations, and withdraw from the same vault page when terms drift; curated vaults stack credit and liquidation risk, and exits can be partial in stressed markets.',
  ],
  'shift-defi': [
    'Open Shift DeFi on Ethereum and budget $5–30 in gas; its TVL jumped sharply in the snapshot week, so read the product carefully and treat the growth itself as a reason for small size, not enthusiasm.',
    'Inspect what the yield product actually does — underlying venues, lock-ups and fees — before depositing anything.',
    'If terms are clear, deposit $50–100 (half your usual test size) and verify the position; test a partial withdrawal within the first week.',
    'Risk and exit: new, fast-growing yield products carry unproven strategy and liquidity risk. Exit through the same product page on Ethereum at the first sign the terms differ from the description.',
  ],
  'zircuit-staking': [
    'Open Zircuit Staking on Ethereum (a Zircuit deployment is also listed) and read what staking accepts — ETH, LSTs or partner assets — and what you receive in return.',
    'Stake $50–100 worth of a supported asset through the primary flow and verify the receipt balance in your wallet.',
    'Record the stated rewards terms and check after two weeks whether any distribution or accounting matches them.',
    'Risk and exit: staking into a chain’s programme stacks chain risk on asset risk. Exit through the unstaking flow on the chain you used, noting any unbonding period before you need the funds.',
  ],
  vishwa: [
    'Open Vishwa and confirm exactly how BTC exposure is provided — it lists Bitcoin and Sui — and what claim token or position you receive for a deposit.',
    'Deposit the equivalent of $100–200 through the primary flow only, after reading the backing or custody page in full.',
    'Verify what you received and test a small withdrawal back before adding anything more.',
    'Risk and exit: custody and bridge risk dominate BTC-anchor products. Exit through Vishwa’s redemption path; if redemption is one-way or unclear, treat the position as illiquid.',
  ],
  'aera-v2': [
    'Open Aera V2 on Ethereum or Base and compare its allocator vaults side by side: note each vault’s asset, underlying strategies and any epoch terms.',
    'Deposit $100–200 into the largest vault holding a major stablecoin (Base keeps gas at $0.10–2) and record the entry share price.',
    'Monitor monthly for strategy migrations or fee changes, which quietly change what the vault holds.',
    'Risk and exit: allocator vaults inherit every underlying venue’s risk. Redeem from the same vault page and allow for withdrawal delays in stressed markets.',
  ],
  'starknet-btc-staking': [
    'Open Starknet BTC Staking on Starknet and read the staking terms: which BTC representation it accepts, what you receive, and the unbonding period.',
    'Stake the equivalent of $100–200 through the primary flow and verify the staked position in your Starknet wallet.',
    'Test the exit early with a small unstake so you know the real unbonding time before the position grows.',
    'Risk and exit: BTC-on-L2 staking stacks bridge, custody and slashing-adjacent risk. Exit through the unstaking flow on Starknet and treat unclear redemption as illiquidity.',
  ],
  'exponent-yield-exchange': [
    'Open Exponent Yield Exchange on Solana and budget $0.02–0.50 in fees; as a yield-trading venue, first inspect how its markets split yield-bearing assets into principal and yield parts.',
    'Start with inspection only: note the listed markets, their expiries and the implied yield each market prices, without buying anything.',
    'If you trade, keep it to $50–100 in the nearest-expiry market so the position resolves quickly and the mechanics become concrete.',
    'Risk and exit: yield tokens can go to zero at expiry by design. Exit by selling the position on Solana before expiry, or letting a small position settle — never roll an unmonitored position.',
  ],
  'xrpl-dex': [
    'Open the XRPL DEX on Ripple and note it is the ledger’s native order-book exchange: trading happens through XRPL wallets and trust lines, not a separate app account.',
    'Set up an XRPL wallet, fund it with a small amount of XRP for reserves and fees, and add a trust line only for an asset you have verified.',
    'Make one small genuine trade — the equivalent of $25–50 — on a liquid pair, checking the order book depth and the actual fill price.',
    'Risk and exit: thin books and unverified issued assets are the main risks on XRPL. Exit by trading back to XRP and removing trust lines you no longer need.',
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
  const ov = OVERRIDES[p.slug];
  if (ov) return ov;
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
    ov: OVERRIDES,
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
