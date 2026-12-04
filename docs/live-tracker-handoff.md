# Live Tracker handoff (2026-12-04)

Jason ran the Live Tracker build in a separate session from the rest of the line-monitor work. From now on it lives in the same session as everything else. This note is what that session needs to know.

## What it is

There are three parts:

- A phone page that follows Jason's open bets live, from ESPN box scores.
- Pushover alerts about those bets.
- A results feed that grades bets once their games are final. Morning ledger reads it.

**Read-only rule:** it reads the Bet Tracker sheet and never writes to it. It never places bets or logs in to a sportsbook. It doesn't compute money; payouts, bonus-bet rules and promo refunds stay with the logger.

## Routes and schedules

| Function | Route / schedule | What it does |
|---|---|---|
| `live.mts` | `/live?token=…` | The phone page (`lib/livepage.mjs`). Shows today's bets, with later-day bets in a collapsed "Later" list. The Detail view opens at `#bet=<id>`. |
| `live-api.mts` | `/api/live?token=…` | The JSON the page polls (`loadBoard` in `lib/live.mjs`). |
| `live-alerts.mts` | every 2 min, `0-7,15-23` UTC (game hours) | Pushover alerts (`runLiveAlerts`). Alert types are chosen in Settings → Live (`/settings?token=…&open=live`). |
| `live-grade.mts` | every 10 min, `0-8,13-23` UTC | The grader (`runGrader` in `lib/results.mjs`). |
| `live-results.mts` | `/live/results?token=…` | The results feed. `&format=csv` gives CSV; `&since=YYYY-MM-DD` gives older days. The default is the last 7 days. |

Blobs keys (store `line-monitor`):

| Key | Holds |
|---|---|
| `liveBetsCache` | Pending rows, 60 s |
| `liveGame/<ev>` | Compact game, 20 s |
| `liveAlertGate`, `liveAlertsSent` | Alert de-duplication |
| `liveResults` | Results, kept 30 days |
| `liveGameFinals` | When each game was first seen final |

## Sheet contract

- **Bets column V `espnLegs`:** a JSON array of legs, written by the logger's log-bet skill. Each leg has:
  - `ev` (the ESPN event id, as a string), `lg` (`nfl`/`cfb`/`nba`/`ncaab`/`nhl`/`mlb`) and `kind` (`stat`/`spread`/`ml`/`total`).
  - For stat legs, also `player`, `pteam`, `pid`, `stat[]`, `side`, `line` and `unit`.

  `[]` means "not tracked", and so does a missing value.
- **Pending tab:** a FILTER over Bets. Row 1 is `={"sheetRow", Bets!A1:Q1, Bets!R1, Bets!T1:V1}`, and A2 holds the FILTER. Columns are read by header name, not position.
- **Bets `gameDate`:** a sheet date serial. It decides "today" versus "Later", using ET dates.
- **Results tab:** `=IMPORTDATA(<site>/live/results?token=…&format=csv)`. Morning ledger grades from it. Google turns `gameDate` there into a date serial, and the tab refreshes about hourly.
- The log-bet spec (column V) and the logger handoff (feed columns and grading rules) were sent to Jason as Markdown files. The grading rules are summarized below.

## Grading rules (`lib/results.mjs`)

- **Win, loss and push:**
  - A stat leg compares the final stat with the line; a stat equal to a whole-number line is a push.
  - Spread, ML and total legs grade from the final score, overtime included.
  - "Longest" keys (`*.LONG`) use the single longest play.
- **Void for a player who didn't play:** in NBA, NCAAB, NHL and MLB, a player who didn't play, or isn't in the box score, makes the leg `void`.
- **NFL and CFB:** a player missing from the box score is `ungradable` ("not in box score - 0 or inactive?"). ESPN leaves out players with no stats, so a missing row can't be read as zero.
- **Parlays:** any losing leg makes the bet a loss. Push and void legs drop out, and the reason ends in "check book". Legs missing from V make the bet `ungradable` unless a tracked leg lost.
- **Confirmation:** a result is confirmed 2 h after the bet's last game first went final, to allow for ESPN stat corrections.
- **Check against real games:** the 12/3 slate (19 bets) graded exactly like the logger's own grades. It's covered by the `12/3 finals` test, with fixtures in `test/fixtures/espn-*-final.json`.

## ESPN quirks (already handled; don't "fix")

- **NFL box scores** list only players with a stat or a target.
- **NHL:** the `SOG` column is always 0. Real shots on goal are in `S`, and `statValue` maps `nhl.SOG` to `S`.
- **NBA:** the "3PT" column reads like `3-7`. `nba.3PM` is the made count.
- **Roster lookups** need the numeric team id. College abbreviations return HTTP 400.
- **Projection:** NBA props show "early" (no pace projection) under 12 minutes played (`EARLY_MIN`), as Jason asked. NFL and NHL show "early" under 10% of the game.

## Working rules from Jason

- **Ask before pushing to main.** Each Netlify deploy costs about 15 credits. Netlify is on the credit-based Personal plan: 1,000 credits a month, with auto-recharge off. Group changes into one deploy. Docs-only pushes also deploy, because `netlify.toml` has no ignore rule.
- **Before pushing to main,** fetch it and merge first; other sessions push to it too. Run `npm test`, which should pass 133 tests or more.
- **Never put the site token** in chat, commits or docs. It's in the Bet Tracker's Shadow tab, cell A1 (inside the IMPORTDATA URL).
- **Node fetch here needs `NODE_USE_ENV_PROXY=1`** to reach ESPN through the session proxy.

## Possible next steps (not started)

- **Results tab dates:** `gameDate` shows as a serial (Google auto-converts it). The logger can handle that on its side, or the feed could emit a non-date string.
- **Deploy savings:** add `[build] ignore` to `netlify.toml` so docs-only pushes skip the deploy. Ask Jason first.
- **MLB:** stat labels (`batting.*`, `pitching.K`) aren't verified against a real box score yet. Check them on the first MLB bet.
