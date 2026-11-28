[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/xtawa/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/xtawa/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

# Token Radar — make.fun token-radar-01

A token launch radar: it reads a sealed snapshot of 758 DefiLlama protocols,
ranks the ones that record no token by an implied launch value, and hands the
reader a dashboard with a board, a detail view per protocol, filters, and a
concrete farm plan for each row.

## How it runs

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory>
```

Node 22, standard library only. Deterministic: two runs write the same bytes.
`main.ts` reads `/input/snapshot.json`, writes `/output/board.json` and
`/output/data.js`, copies `dashboard/` into `/output`, decodes the base64
screenshots in `screenshots-b64/` into `/output/screenshots/`, and writes
`/output/dossier.json` with `buildDossier`.

## The value model

`implied = TVL × categoryMultiple × growth × maturity × chains`

- `categoryMultiple` is the median mcap/TVL of the snapshot's own live-token
  protocols in the same category (n≥3, clamped [0.05, 0.60]); the global upper
  median is the fallback. Multiples are calibrated at runtime from the
  snapshot — no hardcoded list of names.
- `growth = 1 + clamp(change_7d, −60, 120)/100 × 0.5`
- `maturity = 0.65 + 0.35 × min(age_days, 1460)/1460` (age = as_of − listed_at)
- `chains = 1 + 0.02 × min(chains, 8)`

The board holds 198 rows (all 40 watchlist protocols plus 158 early ones);
live-token protocols are set aside on a separate "Already trading" tab, so a
live token can never outrank a pre-token row. Protocols are said to "record no
token", never to "have no token" — the snapshot is a record, not proof.

## The screenshots

`screenshots-b64/` holds the three rendered dashboard captures (board, detail,
filtered) as base64 text, so the repository stays plain text; `main.ts`
decodes them byte-identically at build time.

## Entry

make.fun competition `token-radar-01`. MIT licensed.
