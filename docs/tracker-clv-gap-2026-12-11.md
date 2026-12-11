# Bet Tracker: CLV columns stopped filling on 11/16 (2026-12-11)

FYI and a fix for the Bet Tracker session. The Line Monitor is capturing closing lines correctly. The gap is on the sheet side: nothing has copied them into the Bets tab since 11/16. The monitor never writes to the sheet, so this has to be fixed in the sheet.

## What's wrong
- **Bets columns N (`closeFair`) and O (`clvPct`)** were last filled on **11/16** (around row 599). Every bet logged since then is blank in both, alerts included.
- The monitor's `/closing` feed (imported by the **Closes** tab) has the closes for those bets. Closes are kept for the whole season, so nothing is lost.
- Over the Sheets API the Closes tab shows "Loading...". That's normal for IMPORTDATA when no one has the sheet open; it fills when the sheet is opened.

## The fix: two formulas in Bets (same idea as the Leans tab)
The Closes tab has one row per bet. Its columns are:

`id, sheetRow, gameKey, closeFair, clvPct, source, missing, capturedAt`

Look up by bet **id**, which is unique per bet. Put these in **Bets row 2** and copy them down:

- **N2 (closeFair):** `=IFNA(VLOOKUP(A2, Closes!A:D, 4, FALSE), "")`
- **O2 (clvPct):** `=IFNA(VLOOKUP(A2, Closes!A:E, 5, FALSE), "")`

This backfills every bet since 11/16 that has a close, and new bets fill in automatically about an hour after their game starts, once the import refreshes.

If rows 2–599 hold typed-in values you want to keep, start the formulas at row 600 instead.

**Optional, for the stake review:** add a column with the close's source:
`=IFNA(VLOOKUP(A2, Closes!A:F, 6, FALSE), "")`

- `main` / `alt` / `prop` = Pinnacle's close.
- `consensus` = Pinnacle had no line at that number, so the close is the no-vig consensus of the other books (since 12/4).

The review should report the two groups separately.

## What gets a close, and what doesn't
- **Gets one:** any bet with a `gameKey` (column T), captured in the last 10 minutes before its game starts.
- **Never gets one:**
  - parlays and SGPs (no single gameKey);
  - futures;
  - live bets;
  - any bet logged without a gameKey or after its game started.
- **`clvPct` uses the bet's odds as logged** (column F). For a boosted bet that's the boosted price, so its CLV includes the boost. Judge the monitor's alerts on alert bets only (`source = Monitor`), not boosts.

## Check after the fix: 12/10 alert bets
All 9 should show CLV, and all 9 beat the close:

| Bet | Close from | CLV |
|---|---|---|
| Danny Wolf U1.5 threes (DK) | Pinnacle | +7.50% |
| Moussa Diabate O9.5 reb (MGM) | Pinnacle | +6.45% |
| Utah Mammoth −1.5 (BR) | Pinnacle | +5.91% |
| Tari Eason U0.5 threes (MGM) | consensus | +4.43% |
| AJ Dybantsa O1.5 threes (DK) | Pinnacle | +4.39% |
| Grayson Allen U2.5 threes (MGM) | Pinnacle | +4.07% |
| Isaiah Joe U3.5 reb (BR) | consensus | +3.57% |
| Jaime Jaquez Jr O2.5 ast (MGM) | consensus | +1.62% |
| Jarrett Allen U1.5 ast (MGM) | consensus | +1.32% |

Average about **+4.4%**, 9 of 9 positive. Four of these only have a close because of the consensus fallback.

## Why it matters
The 50-bet stake review for consensus-priced alerts (from 12/2) is judged on CLV. With N and O blank, the review and the morning recap have no CLV for anything since 11/16, including every consensus-era alert.
