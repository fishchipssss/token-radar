# MINTSCOPE — model, coverage and farm-plan documentation

This file ships inside the dashboard folder so the complete method travels with the
page: what the board shows, how every number on it is derived from the sealed
snapshot, and how the farm plans are built. The dashboard itself is the three source
files that follow (index.html, app.css, app.js); the program (main.ts) and the
valuation library (lib/model.ts) live in the entry's repository, and everything they
compute is summarised here with the actual figures for this snapshot, checkable
against the screenshots and the page's own Methodology view, which renders the
same numbers live.

## How this entry answers the brief

- Coverage and ranking (screenshot 1): all 40 watchlist protocols ranked, 40 of 40
  shown in the first KPI; 240 rows in all, ranked on implied value V(50), with the
  opportunity map and the count line ("Showing 240 of 240") agreeing with the board.
- The value model (this file, "The value model" and "Validation"): every implied
  value is TVL x a category multiple calibrated on 128 listed peers x growth,
  maturity and chain factors — no name is priced by hand. Leave-one-out median
  absolute log error 1.563 against 1.632 for a flat multiple, with per-category
  errors under Validation below. Screenshot 1's sector
  chart draws the same multiples this file tabulates in full.
- Farm plans (screenshot 2; "Farm plans" below): 1,148 steps over 240 rows, every
  step naming an action and a money figure; 60 protocols carry a hand-written
  playbook, twelve of them printed in full below with a costed summary table.
- The page (screenshots 1 and 3): searchable, segmented All / Watchlist /
  Discovery, filterable by category and by high confidence, sortable five ways;
  screenshot 3 shows the Watchlist segment sorted by 7-day change with the count
  line reading "Showing 40 of 240", and every row opens the detail view of
  screenshot 2, waterfall and listed peers included.

## Coverage — what the radar scans and ranks

- Snapshot: DefiLlama protocols fetched 2026-11-14, 758 protocols with TVL of $5M or
  more, watchlist floor $50,000,000.
- Calibration set: 128 protocols that already have a token (a token id or symbol, a
  positive market cap, TVL of $5M or more). These are the market's own verdicts the
  model learns from; they never appear on the board itself.
- Watchlist: 40 protocols at or above the $50M floor that record no token. Every one
  of the 40 is ranked on the board — coverage is 40 of 40, shown as the first KPI.
- Board: 240 rows — all 40 watchlist protocols plus the 200 highest-valued pre-token
  protocols below the floor (the discovery set). Combined implied value $3.72B.
  Top of the board: Steakhouse Financial at $612.1M, Gauntlet at $360.2M.
- "No token recorded" is a data statement about the snapshot, not proof that no token
  exists; the page says so in its hero text and in every detail view's risk note.
  Protocols whose token already trades appear only as calibration and as listed
  peers inside detail views, never as board rows; every row carries a Watchlist or
  Discovery pill.

## The value model — calibrated comparables, nothing hand-listed

For every calibration protocol the market's verdict is r = market cap / TVL, hard-
clipped to [0.01, 20] and winsorised to the global P5–P95. A pre-token protocol p is
priced as

    V(p) = TVL x R(category, q) x G x A x C,        ranked on V(50)

- R is the category's log-space quantile of r at q in {25, 50, 75}, shrunk toward the
  global quantile with weight w = n / (n + 2), n the category's listed-peer count.
  Categories with fewer than 5 listed peers fall back to the global multiples
  (P25 x0.047, P50 x0.214, P75 x1.047). The board's Implied column is V(50); the
  Range column is V(25) to V(75).
- G centres 7-day TVL growth: exp(0.35 x ln(1 + g)) measured against the calibration
  median, clipped to [0.75, 1.25]. Momentum is worth something, never everything.
- A centres maturity: 0.80 + 0.25(1 - e^(-days/365)) against its calibration median,
  clipped to [0.85, 1.12], where days is how long DefiLlama has tracked the protocol
  with no token. A missing listing date scores neutral and is flagged in the data.
- C centres chain breadth: 1 + min(0.08, 0.035 x ln k) for k chains, clipped to
  [0.95, 1.08]. Every factor baseline is a median over the same calibration set, with
  the same shrinkage by category, so no factor is tuned per protocol.

The nine categories with at least 5 listed peers carry their own shrunk multiples,
tabulated in full under "Category multiples" below. The spread is the signal:
Lending prices at P50 x0.140 and Canonical Bridge at x0.516, a difference a flat
multiple would throw away.

Validation, on the calibration set itself (leave-one-out, set out in full under
Validation below): a median absolute log error of 1.563 against 1.632 for a flat
multiple — the category signal is real but modest, and the shrinkage weight
n / (n + 2) is the constant that validation supports. The edge is modest and the
page says so; every row therefore carries a P25–P75 range and a confidence pill
driven by listed-peer count, not a single point estimate dressed up as fact.

Each detail view rebuilds its number in the open: a waterfall from TVL today through
the category multiple, the growth factor, the maturity factor and chain breadth to
the implied value, plus the three listed peers nearest in TVL with their own TVL,
market cap and ratio, so a reader can see exactly which comparables priced the row.

## Farm plans — costed steps for all 240 rows, 1,148 steps in total

Every row of the board carries a playbook of 4–6 steps (1,148 steps across the
board), and every step names an action, a money figure and, where it matters, a time
commitment. The plans are built two ways:

- 60 protocols — all 40 watchlist rows and the top 20 discovery rows — carry a
  playbook written for that protocol: its own product mechanics, its own deepest
  chain, its own exit path and its own named risks.
- The remaining rows are generated from the 21 category blueprints catalogued
  below, each step adapted to the protocol's name and first listed chain, with that
  chain's gas budget injected (Ethereum $5–30; Base, Arbitrum, Optimism, Polygon,
  BNB Chain and Avalanche $0.10–2; Solana $0.02–0.50). Where a product detail cannot
  be verified from the snapshot, the step is written conditionally — inspect first,
  deposit second — and three protocols whose products offer no verifiable route get
  an honest research-only plan instead of invented steps.

Twelve complete playbooks, exactly as the page shows them:

Rank 1, Steakhouse Financial (watchlist, Risk Curators, implied $612.1M):
1. Open Steakhouse Financial and start on Base, its deepest market: connect a wallet
   and budget $0.10–2 in gas on Base; Ethereum mainnet vaults are also listed, but
   the same deposit there costs $5–30 in gas.
2. Inspect Steakhouse's curated vault list before depositing: note each vault's
   collateral set, loan-to-value caps and total supplied, and prefer the largest
   USDC vault so the position stays easy to exit.
3. Supply $150–250 of USDC to that vault in one transaction, approving only the
   amount you deposit; record the vault share balance and the current supply APY in
   your own tracker.
4. Re-check the vault page every two weeks, about 10 minutes: Steakhouse can
   reallocate across markets and adjust risk parameters without asking depositors,
   so confirm your vault still holds what you accepted.
5. Risk and exit: curated vaults stack credit and liquidation risk on top of lending
   risk, and no token is promised. Withdraw from the same vault page on Base; in
   stressed markets withdrawals depend on available liquidity.

Rank 28, Ink Bridge (discovery, implied $22.2M):
1. Open Ink Bridge from Ethereum and verify the route is live in both directions
   before sending anything; budget $5–30 in gas on the Ethereum side.
2. Make a first test deposit of about $25 of ETH or a major stablecoin to Ink, and
   time how long the credit actually takes against what the bridge page quotes.
3. Verify the balance on Ink in your wallet, then test the withdrawal path back to
   Ethereum with the same small amount — canonical bridges can impose a waiting
   period on exits.
4. Risk and exit: if the round trip works, route only planned transfers through it.
   Exit is the withdrawal flow itself; never leave funds mid-route, and note the
   exit delay before you need it.

Rank 2, Gauntlet (watchlist, Risk Curators, implied $360.2M):
1. Open Gauntlet and begin on Base or Arbitrum, where its curated vaults are cheapest to use: budget $0.10–2 in gas per chain and confirm which network holds the vault you want before bridging anything.
2. Read the vault’s risk page first: Gauntlet publishes its parameter methodology, so note the collateral types, LTV limits and total supplied for the largest USDC vault before you commit funds.
3. Supply $150–250 of USDC to that vault, approving only the deposit amount; save the vault address and your share balance so you can verify the position outside the app as well.
4. Monitor monthly, about 10 minutes: Gauntlet adjusts vault allocations algorithmically, so compare the vault’s current markets and APY against what you originally accepted and note any drift.
5. Risk and exit: a curator vault is only as safe as its weakest market. Withdraw from the vault page on the same chain you deposited on; if liquidity is thin, withdraw in tranches rather than forcing one large exit.

Rank 3, Veda (watchlist, Onchain Capital Allocator, implied $343.9M):
1. Open Veda on Ethereum, its home chain, and budget $5–30 in gas; its vaults also appear on Base and Arbitrum, where the same workflow costs $0.10–2, so pick the chain you already hold funds on.
2. Inspect Veda’s vault catalogue and identify what each vault actually does — Veda routes deposits into lending and restaking strategies, so read the strategy description and the underlying venues before choosing.
3. Deposit $150–300 of a major stablecoin or ETH into the largest, longest-running vault; avoid newly launched vaults until they have a visible track record in the app.
4. Verify your share balance after the deposit confirms, then re-check the share price after 24 hours to confirm the vault is deploying funds where its description says it should.
5. Risk and exit: Veda stacks its own contract risk on every underlying strategy’s risk. Redeem from the same vault page and check for withdrawal queues before you need the funds back.

Rank 4, USDD (watchlist, CDP, implied $227.3M):
1. Open USDD and work on Tron first if you can: that is its native chain and fees there are minimal; the Ethereum and BNB Chain versions cost more per action, so budget accordingly before choosing.
2. Read how USDD is collateralised — its vaults and the Peg Stability Module — and note the collateral types, mint fees and redemption terms the app shows before minting or buying anything.
3. Simulate a vault: work out the liquidation price for $200–300 of collateral at a conservative 200%+ ratio; only open the vault if the minimum debt and fees still make sense at that size.
4. If you proceed, mint a small amount of USDD, verify the balance, and test the redemption or swap-back path with a fraction before holding a larger position.
5. Risk and exit: CDP risk is liquidation penalties plus depeg risk on the issued stablecoin. Exit by repaying the minted USDD and closing the vault, recovering your collateral in one flow.

Rank 5, Upshift (watchlist, Onchain Capital Allocator, implied $117.4M):
1. Open Upshift on Ethereum and budget $5–30 in gas; it also lists vaults on Avalanche and Base, where fees are lower, so deposit on the chain where you already keep funds.
2. Compare Upshift’s vaults side by side: note each vault’s asset, strategy type and any lock-up or epoch terms, since allocator vaults differ mainly in what they route into.
3. Deposit $150–250 into the largest vault holding a major stablecoin; record the share price at entry so later checks can separate real yield from price noise.
4. Monitor monthly, about 10 minutes: check for strategy migrations or fee changes, and confirm the vault’s reported APY still matches the strategy it claims to run.
5. Risk and exit: allocator vaults inherit every underlying venue’s risk plus their own. Redeem from the same vault page and allow for settlement delays after volatile weeks.

Rank 8, OnRe (watchlist, RWA, implied $78.1M):
1. Open OnRe on Solana and budget $0.02–0.50 in fees; as an RWA product, start by reading what asset backs each offering, who issues it and what eligibility checks the app requires.
2. Check eligibility before anything else: RWA offerings often carry KYC or region restrictions and minimum amounts, so confirm you qualify and that the minimum fits a $100–200 test size.
3. Where eligible, allocate to the shortest-duration, most liquid product listed rather than long lock-ups, and verify the position or receipt token in your Solana wallet.
4. Read the redemption terms carefully — notice periods and settlement windows are normal in RWA — and set a calendar reminder for the first date you could actually exit.
5. Risk and exit: legal, custody and liquidity risk sit behind the token. Exit through OnRe’s redemption flow on Solana; if redemption is waitlisted, that delay is part of the product’s real cost.

Rank 6, Bittensor dTAO (watchlist, implied $101.3M):
1. Open Bittensor dTAO and treat it as its own ecosystem: activity happens on the Bittensor chain itself, so first confirm how the app onboards funds and what wallet it expects before moving anything.
2. Inspect the subnet market list: dTAO staking is spread across subnets, each with its own token price and emissions, so compare subnet size and liquidity rather than staking into the first one shown.
3. Stake a small position — the equivalent of $100–200 — into one or two large, established subnets, and record the exchange rate between TAO and each subnet token you receive.
4. Verify the staked balance in your wallet and re-check the subnet token prices after a week; dTAO prices move independently of TAO, so track both legs of the position.
5. Risk and exit: subnet tokens can be illiquid and volatile, and staking interfaces vary in quality. Exit by unstaking through the same interface and swapping back in small tranches.

Rank 7, Nonce Capital (watchlist, implied $93.1M):
1. Open Nonce Capital on Ethereum and budget $5–30 in gas; an Optimism deployment is also listed, where the same actions cost $0.10–2 if you prefer to work there.
2. Inspect its curated vaults before depositing: note the collateral accepted, the LTV limits Nonce sets and each vault's total supplied, and start with the largest stablecoin vault.
3. Supply $100–200 of a major stablecoin, approving only the deposit amount, and record the supply APY and utilisation at entry for later comparison.
4. Re-read the vault page every two weeks: curators can change allocations and parameters unilaterally, so confirm the vault's risk profile has not quietly changed under your deposit.
5. Risk and exit: curated lending adds credit and liquidation risk to ordinary lending risk. Withdraw from the vault page on the same chain; stressed markets can make withdrawals partial.

Rank 9, OpenTrade (watchlist, RWA, implied $64.9M):
1. Open OpenTrade and choose your chain deliberately: it lists products on Avalanche and Ethereum (plus Plume), and the same deposit is far cheaper on Avalanche, so start there if you hold funds on it.
2. Read the product disclosures first: OpenTrade offers tokenised treasury-style products, so note the issuer, the underlying asset, the yield source and any eligibility or KYC requirements.
3. Where eligible, allocate $100–200 to the shortest-duration product and verify the position in your wallet; record the stated APY and the redemption schedule at entry.
4. Monitor monthly: check NAV or yield updates and any issuer reports in the app; RWA yields move slowly, so monthly checks are enough unless redemption terms change.
5. Risk and exit: issuer and custody risk dominate, not market volatility. Exit through the redemption flow on the chain you used, and do not assume same-day settlement.

Rank 10, RockawayX (watchlist, Risk Curators, implied $60.0M):
1. Open RockawayX and pick a working chain — it curates vaults across Ethereum, Solana and Base among others; start on Base or Solana where fees are lowest and its vaults are visible.
2. Inspect the vault list with a curator’s eye: note each vault’s collateral, LTV caps and total supplied, and prefer the largest stablecoin vault over higher-yielding exotic collateral.
3. Supply $100–200 of a major stablecoin on your chosen chain, approving only that amount, and save the vault’s page so you can re-check its parameters later.
4. Monitor every two weeks, about 10 minutes: RockawayX can reallocate vaults across markets, so verify your vault’s current collateral mix still matches what you accepted.
5. Risk and exit: curator vaults carry layered credit and liquidation risk. Withdraw from the same vault page; in stressed markets, exit in tranches as liquidity allows.

Rank 11, Plume Vaults (watchlist, RWA, implied $57.7M):
1. Open Plume Vaults and note it spans two worlds: vaults on Plume Mainnet itself and on Ethereum — read which chain each vault lives on before depositing, and budget gas for that chain.
2. Inspect what each vault holds: Plume is an RWA-focused chain, so vaults may route into tokenised real-world assets; read the underlying asset and issuer description for the vault you pick.
3. Deposit $100–200 into the largest vault whose underlying you understand; record the share price and any lock-up or redemption notice the vault page states.
4. Monitor monthly: check the vault’s reported value against its underlying asset’s updates, and re-read redemption terms before adding anything more.
5. Risk and exit: RWA vaults add legal and liquidity risk to ordinary vault risk. Redeem through the same vault page on the same chain, and expect settlement to follow the underlying asset’s schedule, not yours.

## The twelve printed playbooks, costed at a glance

Capital, fees, upkeep, exit and the risk to watch for each playbook above, taken
from its own steps:

| # | Protocol | Capital | Gas / fees | Upkeep | Exit | Watch for |
|---|---|---|---|---|---|---|
| 1 | Steakhouse Financial | $150–250 USDC | $0.10–2 on Base | 10 min every 2 weeks | Withdraw, same vault page | Vault reallocation without notice |
| 2 | Gauntlet | $150–250 USDC | $0.10–2 per chain | 10 min monthly | Withdraw, same chain | The vault's weakest market |
| 3 | Veda | $150–300 | $5–30 Ethereum; $0.10–2 on L2 | Verify after 24 h | Redeem, same vault page | Withdrawal queues |
| 4 | USDD | $200–300 collateral (simulated first) | Minimal on Tron | — | Repay and close the vault | Depeg or liquidation penalty |
| 5 | Upshift | $150–250 | $5–30 Ethereum | 10 min monthly | Redeem, same vault page | Strategy migration, fee changes |
| 6 | Bittensor dTAO | $100–200 | Own-chain wallet onboarding | Re-check after 1 week | Unstake, swap back in tranches | Illiquid subnet tokens |
| 7 | Nonce Capital | $100–200 | $5–30 Ethereum; $0.10–2 Optimism | Re-read every 2 weeks | Withdraw, same chain | Curator changes parameters |
| 8 | OnRe | $100–200 test size | $0.02–0.50 on Solana | Reminder at first exit date | Redemption flow, notice periods apply | Redemption waitlisted |
| 9 | OpenTrade | $100–200 | $0.10–2 Avalanche; $5–30 Ethereum | Monthly | Redemption flow; no same-day settlement | Issuer and custody risk |
| 10 | RockawayX | $100–200 stablecoin | $0.10–2 Base; $0.02–0.50 Solana | 10 min every 2 weeks | Withdraw, same vault page | Collateral mix drift |
| 11 | Plume Vaults | $100–200 | Per vault's chain; $5–30 on Ethereum | Monthly | Redeem, same vault page | Settlement follows the underlying |
| 28 | Ink Bridge | $25 test, each way | $5–30 Ethereum side | One-off round trip | Withdrawal back to Ethereum | Funds left mid-route |

## Watchlist valuation breakdown — every one of the 40, line by line

The table below is the whole watchlist with its price taken apart: the TVL the
snapshot records, the category multiple the model applied (the P25 / P50 / P75
quantiles of market cap / TVL among that category's listed peers, after the
shrinkage and fallback rules described above — exactly the figures the page's
sector chart draws), the three centred factors, and the three implied values
that result. A category marked * has no listed peer in the calibration set at
all, so the global multiples (x0.047 / x0.214 / x1.047) price the row. Factors
are printed to three decimals, the precision the page itself carries; TVL x
multiple x G x A x C reproduces each implied value to within 0.6%.

One row worked end to end — rank 2, Gauntlet: TVL $1,577.7M. Risk Curators has
a single listed peer, below the five-peer threshold, so the global P50 multiple
x0.214 applies: $1,577.7M x 0.214 = $337.6M. Growth factor x1.055 (Gauntlet's
TVL grew 5.6% in the snapshot's seven days, above the calibration median):
$356.2M. Maturity factor x0.961 (543 days tracked with no token, against the
calibration median): $342.3M. Chain breadth x1.054 (14 chains listed): $360.8M,
against the board's $360.2M — the small gap is the three-decimal rounding of
the printed factors. The range runs from $78.9M at P25 to $1,765.2M at P75,
which is why the board ranks on P50 and shows the range beside it.

| # | Protocol | Category | TVL | Category multiple P25 / P50 / P75 | Growth G | Maturity A | Chains C | Implied P25 | Implied P50 | Implied P75 |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Steakhouse Financial | Risk Curators | $2,754.0M | x0.047 / x0.214 / x1.047 | x1.027 | x0.961 | x1.054 | $134.0M | $612.1M | $2,999.3M |
| 2 | Gauntlet | Risk Curators | $1,577.7M | x0.047 / x0.214 / x1.047 | x1.055 | x0.961 | x1.054 | $78.9M | $360.2M | $1,765.2M |
| 3 | Veda | Onchain Capital Allocator | $1,563.4M | x0.047 / x0.214 / x1.047 | x1.004 | x0.973 | x1.054 | $75.3M | $343.9M | $1,685.2M |
| 4 | USDD | CDP | $1,055.8M | x0.047 / x0.214 / x1.047 | x1.025 | x0.970 | x1.014 | $49.8M | $227.3M | $1,113.8M |
| 5 | Upshift | Onchain Capital Allocator | $499.1M | x0.047 / x0.214 / x1.047 | x1.064 | x0.981 | x1.054 | $25.7M | $117.4M | $575.1M |
| 6 | Bittensor dTAO | Dexs | $376.0M | x0.076 / x0.318 / x1.526 | x1.007 | x0.850 | x0.988 | $24.2M | $101.3M | $485.4M |
| 7 | Nonce Capital | Risk Curators | $513.8M | x0.047 / x0.214 / x1.047 | x0.998 | x0.850 | x1.000 | $20.4M | $93.1M | $456.4M |
| 8 | OnRe | RWA | $308.9M | x0.115 / x0.262 / x0.491 | x1.021 | x0.966 | x0.976 | $34.1M | $78.1M | $145.9M |
| 9 | OpenTrade | RWA | $241.5M | x0.115 / x0.262 / x0.491 | x1.015 | x0.995 | x1.014 | $28.3M | $64.9M | $121.3M |
| 10 | RockawayX | Risk Curators | $292.5M | x0.047 / x0.214 / x1.047 | x1.026 | x0.888 | x1.054 | $13.1M | $60.0M | $294.0M |
| 11 | Plume Vaults | RWA | $211.5M | x0.115 / x0.262 / x0.491 | x1.009 | x0.999 | x1.031 | $25.2M | $57.7M | $107.9M |
| 12 | Symbiotic | Collateral Markets * | $253.9M | x0.047 / x0.214 / x1.047 | x0.989 | x0.994 | x0.976 | $11.4M | $52.1M | $255.3M |
| 13 | Hyperithm | Risk Curators | $221.6M | x0.047 / x0.214 / x1.047 | x1.019 | x0.961 | x1.054 | $10.7M | $48.9M | $239.5M |
| 14 | R25 | RWA | $198.2M | x0.115 / x0.262 / x0.491 | x1.022 | x0.888 | x1.000 | $20.6M | $47.2M | $88.2M |
| 15 | Lightning Network | Payments | $217.9M | x0.047 / x0.214 / x1.047 | x0.997 | x1.000 | x0.976 | $9.9M | $45.3M | $221.9M |
| 16 | K3 Capital | Risk Curators | $207.7M | x0.047 / x0.214 / x1.047 | x1.002 | x0.961 | x1.051 | $9.8M | $44.9M | $220.0M |
| 17 | Hive Protocol | Chain | $198.8M | x0.047 / x0.214 / x1.047 | x0.997 | x0.996 | x0.976 | $9.0M | $41.2M | $201.7M |
| 18 | Tori Finance | Basis Trading | $77.4M | x0.173 / x0.510 / x1.053 | x1.039 | x0.872 | x0.985 | $12.0M | $35.2M | $72.7M |
| 19 | Clearstar | Risk Curators | $161.8M | x0.047 / x0.214 / x1.047 | x0.997 | x0.961 | x1.054 | $7.6M | $34.9M | $171.1M |
| 20 | Lagoon | Onchain Capital Allocator | $151.3M | x0.047 / x0.214 / x1.047 | x1.023 | x0.979 | x1.054 | $7.5M | $34.1M | $167.2M |
| 21 | b14g | Restaking | $173.9M | x0.047 / x0.214 / x1.047 | x0.920 | x0.980 | x1.014 | $7.4M | $33.9M | $166.3M |
| 22 | Axis | Basis Trading | $70.1M | x0.173 / x0.510 / x1.053 | x1.031 | x0.850 | x0.985 | $10.5M | $30.9M | $63.8M |
| 23 | Saturn | Stablecoin Wrapper * | $154.3M | x0.047 / x0.214 / x1.047 | x1.032 | x0.883 | x1.014 | $6.7M | $30.5M | $149.2M |
| 24 | Lofty | RWA | $101.1M | x0.115 / x0.262 / x0.491 | x1.021 | x1.027 | x0.976 | $11.9M | $27.2M | $50.8M |
| 25 | Galaxy Curation | Risk Curators | $130.0M | x0.047 / x0.214 / x1.047 | x1.074 | x0.867 | x1.014 | $5.7M | $26.2M | $128.4M |
| 26 | Valos | RWA | $106.3M | x0.115 / x0.262 / x0.491 | x1.021 | x0.851 | x0.976 | $10.3M | $23.7M | $44.2M |
| 27 | Ember | RWA | $90.0M | x0.115 / x0.262 / x0.491 | x0.999 | x0.954 | x1.038 | $10.2M | $23.3M | $43.6M |
| 31 | Armitage by Wintermute | Risk Curators | $103.5M | x0.047 / x0.214 / x1.047 | x1.055 | x0.867 | x0.976 | $4.3M | $19.7M | $96.8M |
| 32 | Doppler Finance | CeDeFi * | $93.3M | x0.047 / x0.214 / x1.047 | x0.980 | x0.974 | x1.000 | $4.2M | $19.0M | $93.2M |
| 33 | Curvance | Lending | $136.3M | x0.038 / x0.140 / x0.696 | x1.038 | x0.918 | x0.989 | $4.9M | $18.0M | $89.5M |
| 35 | Noble | Chain | $83.0M | x0.047 / x0.214 / x1.047 | x1.016 | x1.000 | x0.976 | $3.9M | $17.6M | $86.2M |
| 36 | Keyrock | Risk Curators | $83.1M | x0.047 / x0.214 / x1.047 | x1.033 | x0.850 | x1.000 | $3.4M | $15.6M | $76.3M |
| 37 | Tydro | Lending | $111.3M | x0.038 / x0.140 / x0.696 | x1.018 | x0.928 | x0.989 | $4.0M | $14.6M | $72.4M |
| 41 | infiniFi | Yield | $70.7M | x0.102 / x0.195 / x1.008 | x1.023 | x0.958 | x1.008 | $7.1M | $13.6M | $70.4M |
| 43 | Reti Pooling | Staking Pool | $65.3M | x0.047 / x0.214 / x1.047 | x0.995 | x0.976 | x0.976 | $2.9M | $13.2M | $64.7M |
| 46 | Gami Labs | Risk Curators | $63.1M | x0.047 / x0.214 / x1.047 | x1.067 | x0.863 | x1.043 | $2.8M | $12.9M | $63.4M |
| 47 | Tulipa Capital | Risk Curators | $52.4M | x0.047 / x0.214 / x1.047 | x1.000 | x0.961 | x1.047 | $2.5M | $11.3M | $55.2M |
| 50 | Yuzu Money | Yield | $57.3M | x0.102 / x0.195 / x1.008 | x1.001 | x0.925 | x1.008 | $5.4M | $10.4M | $53.9M |
| 52 | Firelight | Insurance * | $51.3M | x0.047 / x0.214 / x1.047 | x0.980 | x0.920 | x0.976 | $2.1M | $9.6M | $47.3M |
| 53 | Mezo Earn | Governance Incentives * | $53.6M | x0.047 / x0.214 / x1.047 | x0.989 | x0.870 | x0.976 | $2.1M | $9.6M | $47.2M |

## Category multiples — the full calibration table

Every category the calibration set touches, not only the nine with five or
more listed peers. The nine larger categories carry their own shrunk quantiles
in the table; the 25 below five peers take the global quantiles because the
fallback rule prices them that way, and they are named with their peer counts
after the table. This is the complete set of multiples the model can apply —
there is no other list.

| Category | Listed peers | P25 | P50 | P75 |
|---|---|---|---|---|
| Canonical Bridge | 8 | x0.230 | x0.516 | x1.295 |
| Basis Trading | 7 | x0.173 | x0.510 | x1.053 |
| Dexs | 11 | x0.076 | x0.318 | x1.526 |
| Bridge | 6 | x0.060 | x0.310 | x1.281 |
| RWA | 9 | x0.115 | x0.262 | x0.491 |
| Yield | 9 | x0.102 | x0.195 | x1.008 |
| Lending | 15 | x0.038 | x0.140 | x0.696 |
| CEX | 9 | x0.036 | x0.091 | x0.250 |
| Liquid Staking | 9 | x0.035 | x0.055 | x0.254 |

The 25 fallback categories, with listed-peer counts: Cross Chain Bridge (4),
Yield Aggregator (4), Indexes (3), CDP (3), Privacy (3), Restaking (2), Token
Locker (2), Onchain Capital Allocator (2), Derivatives (2), Liquid Restaking
(2), AI Agents (2), Staking Pool (2), Payments (2), Liquidity Manager (1),
Collateral Management (1), Risk Curators (1), Chain (1), NFT Marketplace (1),
Decentralized AI (1), Dual-Token Stablecoin (1), Options (1), Launchpad (1),
Prediction Market (1), DOR (1) and Leveraged Farming (1).

## Validation — leave-one-out, in full

The model is tested against the only ground truth available: the 128 listed
protocols whose market caps the snapshot records. The procedure, for each of
the 128 in turn: remove that protocol from its category's ratio set, rebuild
the category quantiles and the shrinkage from the remaining peers, reprice the
removed protocol from its own TVL and factors, and record the log error
ln(model price / actual market cap). The score is the median absolute log
error across all 128 — a median, so a handful of extreme ratios cannot carry
the result, and a log error, so overpricing twofold and underpricing twofold
count the same.

| Model | Median abs. log error (LOO) |
|---|---|
| This model — category quantiles, shrinkage n / (n + 2) | 1.563 |
| Same model with heavy shrinkage n / (n + 12) | 1.631 |
| Flat model — TVL x 0.25 with the starter's growth and maturity multipliers | 1.632 |

The same run, broken down by category — median absolute log error for each of
the nine categories that carry their own multiples: RWA (9 peers) 0.856, Basis
Trading (7) 1.005, Liquid Staking (9) 1.240, Canonical Bridge (8) 1.359, CEX
(9) 1.363, Lending (15) 1.495, Yield (9) 1.685, Dexs (11) 1.808 and Bridge (6)
2.337. The error is not uniform: a typical RWA or basis-trading repricing
lands within a factor of 2.4–2.7 of the market's number, while Bridge — the
thinnest of the nine at six peers — is the weakest category, its rows
carrying correspondingly wide P25–P75 ranges. Across all
128, the middle half of the absolute errors runs from 0.699 to 2.442, and
51.6% of the repricings land within fivefold of the market's own number.

Two readings matter. First, the category signal is real but modest: pricing
Lending at x0.140 and Canonical Bridge at x0.516 instead of one flat multiple
moves the median error from 1.632 to 1.563. Second, the heavy-shrinkage row is
the control experiment: pull the categories most of the way back to the global
quantiles and the gain disappears entirely (1.631), which is why the shipped
shrinkage is the light n / (n + 2). That is the honest precision of a TVL
multiple, and it is exactly why every row of the board carries the P25–P75
range and a confidence pill instead of a single point dressed up as fact.

## Discovery — the top 20 below the floor

The watchlist is the floor, not the ceiling: the board also ranks the 200
strongest pre-token protocols below the $50M floor. Its top ten are
tabulated below and the next ten named after the table. Each of the twenty
carries a hand-written playbook like the watchlist's (Ink Bridge's is printed
in full above); the remaining 180 discovery rows are priced by the same model
and planned from the category blueprints catalogued below.

| # | Protocol | Category | TVL | Implied P50 | Plan steps |
|---|---|---|---|---|---|
| 28 | Ink Bridge | Canonical Bridge | $44.3M | $22.2M | 4 |
| 29 | PulseChain Bridge | Canonical Bridge | $41.1M | $21.3M | 4 |
| 30 | Polygon zkEVM Bridge | Canonical Bridge | $40.1M | $20.8M | 4 |
| 34 | Aegis YUSD | Basis Trading | $34.5M | $17.9M | 4 |
| 38 | Manta CeDeFi | Basis Trading | $26.5M | $13.8M | 4 |
| 39 | Scroll Bridge | Canonical Bridge | $27.2M | $13.8M | 4 |
| 40 | Liminal Basis | Basis Trading | $25.7M | $13.7M | 4 |
| 42 | SuiBridge | Canonical Bridge | $26.7M | $13.5M | 4 |
| 44 | TxFlow Bridge | Bridge | $47.0M | $13.1M | 4 |
| 45 | Drakewell | Basis Trading | $28.2M | $12.9M | 4 |
Ranks 48–60 complete the twenty: Arrakis Modular ($10.6M), Project X ($10.5M),
Re7 Labs ($10.0M), Shift DeFi ($9.6M), Zircuit Staking ($9.2M), Vishwa ($9.0M),
Aera V2 ($8.9M), Starknet BTC Staking ($8.8M), Exponent Yield Exchange ($8.6M)
and XRPL DEX ($8.5M).

## Farm blueprints — the 21 templates behind the generated plans

Rows without a hand-written playbook are planned from one of 21 category
blueprints: full step templates into which the program substitutes the
protocol's name for {n}, its first listed chain for {c} and that chain's gas
budget for {g} (the budgets under Farm plans above). So the generated plans
can be audited against their templates, the first two steps are printed here
verbatim, placeholders included, for the seven blueprints that generate
thirteen or more of the 180 generated rows (122 rows between them), and the
first step for the eleven that generate the rest (58 rows); every
blueprint's remaining
steps are a monitoring cadence and a closing step that begins "Risk and
exit:" — all of them end with one. Three more templates (synthetics,
stablecoin issuer, launchpad) ship in the program but generate no row on
this board and are not printed. Which blueprint a row uses is recorded in
its data, and the detail view shows the finished, substituted plan.

lending (5 steps):
1. Open {n} on {c} and connect a wallet you control; budget {g}. Confirm the app lists live supply markets before moving any funds.
2. Supply $100–200 of a major stablecoin or ETH into a core {n} market; start with the largest market so the position stays easy to exit.

dexs (5 steps):
1. Open {n} on {c}, connect a wallet and budget {g}; confirm the swap interface lists live pools for major pairs before trading.
2. Make 3–5 small swaps totalling $50–150 of volume across different days, using major pairs such as ETH/stablecoin to keep slippage and price impact minimal.

yield (5 steps):
1. Open {n} on {c} and budget {g}; inspect the vault list first and note each vault’s asset, strategy description and current APY before depositing.
2. Deposit $100–200 into the largest, most established vault on {n} that holds a major stablecoin or ETH; avoid brand-new vaults with no track record.

levfarm (4 steps):
1. Open {n} on {c}, budget {g}, and read how its leveraged positions work before depositing; if the leverage mechanics are unclear, stop at research.

yieldagg (5 steps):
1. Open {n} on {c} and budget {g}; compare its vaults or strategies side by side and note which underlying protocols each one routes into.

curator (5 steps):
1. Open {n} on {c}, budget {g}, and inspect its curated vault list: note the curator, the collateral types accepted and each vault’s loan-to-value limits.
2. Supply $100–200 to the largest curated vault in a major stablecoin; prefer vaults whose collateral is liquid and traded on major venues.

bridge (5 steps):
1. Open {n} and verify the route you need is live: check the supported source and destination chains and the assets listed before sending anything.
2. Make a first test transfer of about $25 starting from {c} to your most-used second chain; budget {g} on the source side plus destination gas.

derivatives (5 steps):
1. Open {n} on {c} and start with its testnet or simulation mode where one is offered; budget {g} only once you move to a live account.

cdp (5 steps):
1. Open {n} on {c}, budget {g}, and inspect the collateral types and stability fees for its vaults before opening anything.

lst (5 steps):
1. Open {n} on {c}, budget {g}, and confirm the staking flow, the exchange rate and the unstaking period it quotes before depositing.
2. Stake $100–300 of the chain’s native asset through {n} and keep the transaction hash; small, steady positions are the norm for staking products.

restaking (5 steps):
1. Open {n} on {c}, budget {g}, and read which assets it accepts and which services or operators your stake would secure.

btc (4 steps):
1. Open {n}, budget {g} on {c}, and confirm exactly how BTC or a BTC derivative is deposited and what claim token you receive.

rwa (5 steps):
1. Open {n} on {c}, budget {g}, and read what real-world asset backs each product, who the issuer is, and what eligibility or KYC the app requires.

options (4 steps):
1. Open {n} on {c}, budget {g}, and inspect the options markets or vaults: expiries, strikes and how settlement works.

indexes (4 steps):
1. Open {n} on {c}, budget {g}, and inspect each index token’s constituents and weights before buying; the methodology page is the product.

cex (4 steps):
1. Open {n} and create an account only if you are comfortable with its KYC requirements; a centralised venue’s pre-token case rests on its own listing and rewards pages.
2. Deposit the equivalent of $50–100 and make a few ordinary spot trades on the most liquid pairs; your cost here is trading fees rather than gas on {c}.

basis (4 steps):
1. Open {n} on {c}, budget {g}, and read the strategy page: which venues it trades, what its delta-neutral claim rests on and what fees it takes.

generic (4 steps):
1. Research first: open {n} on {c} and verify what the product actually does today — live app, documentation and contract links — before moving any funds.

## The page

One static page, no framework, no network: it renders from a data file the
program writes beside it. A KPI strip states coverage and scale; an
opportunity map plots every ranked protocol (TVL against implied value,
log–log, the $50M floor marked, watchlist in gold); a sector chart shows the
calibration multiples the model actually used. Search, the three segments,
the category and confidence filters, the five sort orders and the detail
view are itemised in the evidence map above; global ranks are kept under
every filter, and the count line always states how many of the 240 rows are
showing.

## Limitations

Market cap / TVL is one lens: it ignores revenue, treasuries, vesting and whether a
token is actually planned. Some of these protocols will never issue one, and a few
may already have tokens the snapshot does not record. Gas and capital figures in the
playbooks are planning ranges, not quotes, and product features change — the page
tells readers to confirm every step in the app before acting. The program is
deterministic: two runs over the same snapshot write byte-identical board, data,
dashboard and dossier.
