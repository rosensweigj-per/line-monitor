# Line Monitor update for the Bet Tracker (2026-12-02)

FYI. Follows the 11/24 update. The paper test ended its review period and the live alerts changed. The monitor still only reads the sheet and never writes to it, and never places bets.

## 1. Paper test result (11/18–12/1, rules v2)

| Method | Group | Edges | CLV vs consensus close | CLV vs Pinnacle close | Main-line record (by bet) |
|---|---|---|---|---|---|
| **Consensus** | Main lines | 244 | **+4.9%** (beat 164 of 222) | **+5.0%** (150 of 210) | 88–97, +3.8u |
| Pinnacle | Main lines | 361 | −0.6% | 0.0% | 98–102, +13.4u |
| **Consensus** | Props | 427 | **+3.6%** (325 of 383) | **+2.5%** (155 of 220) | (props judged on CLV) |
| Pinnacle | Props | 889 | −0.5% | +0.9% | |

- Consensus edges beat the close, on both closes, for main lines and props. Pinnacle edges don't.
- Records are coin flips over about 200 bets (normal swing about ±14 units). The Pinnacle side's +13.4u is luck.
- The 11/27 "only alert when consensus agrees" filter checked out: Pinnacle edges where consensus also agreed beat the close by +3.5–4.3% (main) and +2.5–2.7% (props); the ones it held back came in at −2.3% to −2.7% (main).
- The paper test keeps running, logging both methods.

## 2. Live alerts are now priced by the consensus (since 12/2)
- **Fair price** = no-vig average of every *other* book at the exact same number (Pinnacle counted twice, at least 3 other books). The book being priced is left out.
- **Alert text:** "fair −105 (consensus of 5 books) · EV +4.8%", plus a line "Pinnacle alone: +x%" for comparison.
- **Check price** links carry `pr=c` and re-price by the consensus. The row reads "Fair (consensus)". "Fewer than 3 other books price this number now" means no fair price; don't bet.
- **Unchanged:** thresholds (4% moneyline/spread/total, 5% props, +2% NCAA), +250 odds cap, books on/off, Virginia-school skip, moneyline two-scan confirmation, one alert per selection (best book).
- **Dropped:** Pinnacle "better number" floors (≥ EV) and Pinnacle alt-line lookups. Consensus prices each book at its own number.
- **Setting:** "Price alerts by the consensus" (`ALERT_PRICING`). Off = the original Pinnacle method.

**For the tracker:** alerts from 12/2 on are consensus-priced. A bet's "fair at alert" is the consensus fair, not Pinnacle's. Suggest tagging these bets "consensus" (or by date: alert bets from 12/2 onward) so they can be separated from the earlier Pinnacle-method alert bets. The earlier ones were 35–62 (−$224) through 11/17 at about 0% real CLV.

## 3. Flat stakes (since 12/2)
- **$10 on main lines, $5 on props, flat** regardless of EV or grade. That's about 1% / 0.5% of a $1,000 bankroll, roughly quarter-Kelly for a +4–5% edge.
- Alerts, edge cards and the check page show these amounts. Settings: "Stake, main lines" / "Stake, props" (0 = old EV tiers).
- **Review after about 50 real consensus-priced bets with closes:**
  - average CLV (vs Pinnacle close, as in the Closes tab) of **+2% or better** → keep, consider $15 / $7.50;
  - **under +1%** → back to $5.
- The betting rule is unchanged: tap Check price, bet only if it's still +EV, and log each bet with its gameKey so the close is captured.

## 4. Other changes since 11/24 (pages)
- **SGP builder (`/sgp`):**
  - **EV filter** (default ≥ −3%) and **sort** (best EV first or by market).
  - **"Need 3+ books"** tag and switch, for legs whose fair price comes from too few books.
  - **Suggested 2- and 3-leg combos** that skip legs which clash.
  - **Odds age**, a **Refresh odds** button and a 2-minute cache.
  - **Optional alt lines:** alt spreads, totals and props, about 16 credits per game.
  - **Promo rules:** leg count, minimum odds, and Aim (best EV or safest).
  - **Power no-vig on every leg,** so long-shot alt lines aren't overrated.
- **Bottom bars** on Best $ and SGP for phones; SGP added to the Edges bar.
- **Alerts only when consensus agrees** (11/27): now built into consensus pricing.

## 5. Odds API credits
Reset on Dec 1: 99,794 left. November used only about 22K. **Invoice Dec 18:** a smaller plan may be enough unless scanning is sped up for good.
