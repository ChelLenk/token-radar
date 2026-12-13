# Token Radar — expected value, fitted, tested held-out, bootstrap-ranked

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/ChelLenk/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/ChelLenk/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Entry for the make.fun bounty **Token launch radar**:
https://make.fun/bounty/token-radar-01

## What it does

`main.ts` (Node 22, standard library only, no network, deterministic) reads the
sealed 2026-11-14 DefiLlama snapshot at `/input/snapshot.json` and writes a
198-row board of pre-token protocols ranked by **expected value** =
fitted launch value × one-year launch odds, plus a static dashboard, three
screenshots and `dossier.json`.

- **Value model** — `log(mcap) = a_category + b·log(TVL)` fitted at runtime on
  the traded-token peers, category intercepts shrunk hard toward the global
  curve. Tested held-out twice (4-fold + walk-forward) against a flat-multiple
  baseline, with a shuffled-target placebo printed on the dashboard — including
  the walk-forward regime-shift blemish, not hidden.
- **Launch odds** — logistic "has a token by now" curve over age/TVL/growth on
  all 758 protocols; odds are the one-year hazard, so older survivors score
  lower. Brier-scored held-out. Size barely predicts launching; age does.
- **Giants lane** — the six largest pre-token protocols are capped, named, and
  given per-giant reasoning (curator/allocator/stablecoin TVL is other
  people's money, not a balance sheet a token captures at a plain multiple).
- **Farm plans** — 8 costed steps per row (deposit tier, gas, weekly action,
  hold window, exit rule) with a break-even airdrop share and a FARM/WAIT
  verdict that recomputes under what-if sliders.
- **Bootstrap rank ranges** — 64 seeded refits with the peer set resampled;
  each row shows its 10th–90th percentile rank range and median bootstrap
  rank, so a sturdy rank is visibly different from peer-sample noise.
- **Factor-by-factor waterfall** — detail view walks TVL × peer multiple ×
  giant cap × launch odds = expected value, with the arithmetic printed;
  maturity/growth feed the odds term only, and it says so.
- **All 758 protocols accounted for** — 198 ranked, 416 live-token,
  144 excluded with reasons. Integrity strip recomputes coverage, rank
  exactness and monotonicity in the page itself.

Data is the sealed 2026-11-14 snapshot — a frozen photograph, not a live feed.

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Two runs on the same snapshot produce byte-identical outputs.

## Layout

- `main.ts` — entrypoint; writes `board.json`, `data.js`, `dashboard/`,
  `screenshots/`, `dossier.json`
- `lib/model.ts` — the whole model: lanes, peer fit, held-out tests, odds,
  giants policy, farm plans, board validation
- `dashboard/` — `index.html`, `app.css`, `app.js` (no network, no framework)
- `screenshots/` — board, detail view, filtered view
- `vendor/makefun-board.ts` — make.fun's dossier library, copied unchanged
