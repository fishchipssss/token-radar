[![make.fun bounty](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
![rank](https://make.fun/badge/token-radar-01/fishchipssss/token-radar/rank.svg)
![reward](https://make.fun/badge/token-radar-01/fishchipssss/token-radar/reward.svg)

# MINTSCOPE — Token Launch Radar

A make.fun entry for [Build the best token launch radar](https://make.fun/bounty/token-radar-01).

MINTSCOPE answers one question — *which pre-token protocol is worth farming next, and what
do I do about it?* — by pricing the unknown from the known. It calibrates what the market
already pays for tokenised protocols and applies those prices, with three centred
adjustments, to the strongest protocols that have no token recorded yet.

## The model

Calibration set: every protocol in the snapshot that already has a token (a token id or
symbol, a positive market cap, TVL ≥ $5M). For each one the market's verdict is
`r = mcap / TVL`, hard-clipped to [0.01, 20] and winsorised to the global P5–P95.

- **Category multiples.** Log-space P25 / P50 / P75 of `r` per category, each shrunk
  toward the global quantile with weight `w = n / (n + 2)`; categories with fewer than
  five listed peers fall back to the global multiples.
- **Implied value.** `V(p) = TVL × R(category, p) × G × A × C`, ranked on V(50):
  `G` centres 7-day TVL growth against the calibration median (clipped [0.75, 1.25]);
  `A` centres maturity, `0.80 + 0.25(1 − e^(−days/365))`, against its median
  (clipped [0.85, 1.12]); `C` centres chain breadth, `1 + min(0.08, 0.035·ln k)`
  (clipped [0.95, 1.08]). Every baseline is a median over the calibration set, shrunk
  by category the same way.
- **Board.** All 40 watchlist protocols (TVL ≥ $50M, no token recorded) are always
  ranked, plus the highest-V50 pre-token protocols below the floor: 240 rows.
- **Validation.** Leave-one-out repricing of the calibration set is computed at runtime
  and shown in the dashboard's Methodology view, next to the same statistic for a flat
  TVL × 0.25 model.

Nothing is keyed to a protocol name: rerun the program on a fresher snapshot and the
radar rebuilds itself.

## The dashboard

A dark, terminal-style static page (no network, no framework): KPI strip, a log–log
opportunity map (gold = watchlist, teal = discovery), sector multiple bands, live
search / universe / category / sort / confidence filters over the ranked board, and a
detail drawer per protocol with a valuation waterfall, listed peers and a full farm
playbook. Playbooks are generated from category blueprints adapted to each protocol's
own first chain and gas budget, with capital ranges, time costs and an explicit
risk-and-exit step. A Methodology view documents the calibration, the multiples table
and the model's limitations.

## Run it

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Node 22+, standard library only. The program writes `board.json`, `data.js`,
`dashboard/`, `screenshots/` and `dossier.json` (via the vendored
`vendor/makefun-board.ts`) to the output directory, deterministically.

## License

MIT — see `LICENSE`.
