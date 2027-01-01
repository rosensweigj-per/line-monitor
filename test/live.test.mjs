import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  alertEvents, buildBoard, evalBet, evalLeg, extractGame, findAthlete, gameFraction, loadBoard, ouStatus, parseLiveBets,
  projectStat, promoTag, runLiveAlerts, splitPick, statValue, winsNow,
} from "../lib/live.mjs";
import { renderLive } from "../lib/livepage.mjs";

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const HEAD = ["sheetRow", "id", "book", "sport", "betType", "pick", "odds", "stake", "potentialPayout", "legs", "status", "loggedAt", "fairOdds", "evPct", "closeFair", "clvPct", "funding", "bonusEarned", "gameDate", "gameKey", "pairId", "espnLegs"];
const row = (o) => HEAD.map((h) => (o[h] == null ? "" : typeof o[h] === "string" ? o[h] : JSON.stringify(o[h])));
const memStore = () => ({ m: {}, async get(k) { return this.m[k] ?? null; }, async setJSON(k, v) { this.m[k] = v; } });

// Tiny synthetic NBA game: Allen 30 min, 8 reb, 3 PF; 3rd quarter 6:00 left -> 30 min played of 48.
function nbaGame({ period = 3, clock = "6:00", state = "in", allen = ["30", "12", "5-8", "0-1", "2-2", "8", "1", "1", "0", "1", "3", "5", "3", "+4"], extra = [] } = {}) {
  const labels = ["MIN", "PTS", "FG", "3PT", "FT", "REB", "AST", "TO", "STL", "BLK", "OREB", "DREB", "PF", "+/-"];
  return extractGame({
    header: { competitions: [{ date: "2026-12-04T01:00Z", status: { period, displayClock: clock, type: { state, name: state === "post" ? "STATUS_FINAL" : "STATUS_IN_PROGRESS", detail: `${clock} - ${period}`, shortDetail: `${clock} - ${period}` } },
      competitors: [{ id: "4", homeAway: "home", score: "80", team: { id: "4", abbreviation: "CHI", displayName: "Chicago Bulls" } }, { id: "5", homeAway: "away", score: "84", team: { id: "5", abbreviation: "CLE", displayName: "Cleveland Cavaliers" } }] }] },
    boxscore: { players: [{ team: { id: "5", abbreviation: "CLE" }, statistics: [{ labels, athletes: [
      { athlete: { id: "1", displayName: "Jarrett Allen" }, stats: allen },
      { athlete: { id: "2", displayName: "Sam Merrill" }, stats: ["4", "3", "1-2", "1-2", "0-0", "1", "0", "0", "0", "0", "0", "1", "0", "0"] },
      { athlete: { id: "3", displayName: "Grayson Allen" }, stats: ["20", "9", "3-7", "3-7", "0-0", "2", "2", "0", "0", "0", "0", "2", "1", "0"] },
      { athlete: { id: "9", displayName: "Bench Guy" }, stats: [], didNotPlay: true, reason: "COACH'S DECISION" },
      ...extra,
    ] }] }] },
    plays: [],
  }, "nba", "e1", 1000);
}

test("over/under status rules", () => {
  // Over: hit locks once s > L
  assert.equal(ouStatus("over", 10, 9.5, null, false), "hit");
  assert.equal(ouStatus("over", 5, 9.5, 10, false), "onpace"); // p >= L + 0.5
  assert.equal(ouStatus("over", 5, 9.5, 9.9, false), "close"); // L-1 <= p < L+0.5
  assert.equal(ouStatus("over", 5, 9.5, 8.5, false), "close");
  assert.equal(ouStatus("over", 5, 9.5, 8.4, false), "behind");
  assert.equal(ouStatus("over", 5, 9.5, null, false), "early");
  assert.equal(ouStatus("over", 9, 9.5, 9, true), "lost");
  assert.equal(ouStatus("over", 9, 9, 9, true), "push");
  // Under: lost locks once s > L; close when one away or projected over L - 0.5
  assert.equal(ouStatus("under", 10, 9.5, 12, false), "lost");
  assert.equal(ouStatus("under", 9, 9.5, 9, false), "close");
  assert.equal(ouStatus("under", 5, 9.5, 9.1, false), "close");
  assert.equal(ouStatus("under", 5, 9.5, 8.9, false), "onpace");
  assert.equal(ouStatus("under", 9, 9.5, 9, true), "hit");
});

test("NBA projection: rate x expected minutes, capped at 42, fouls cut 15%, early under 12 min", () => {
  const g = nbaGame();
  const a = g.athletes["1"];
  // 30 min of 30 elapsed -> expMin 48 capped 42; 3 PF in Q3 -> no cut. p = 8 + 8/30 * 12 = 11.2
  assert.equal(+projectStat(g, a, 8).p.toFixed(2), 11.2);
  assert.equal(projectStat(g, a, 8).context, "30 min · 3 PF");
  const fouled = nbaGame({ allen: ["30", "12", "5-8", "0-1", "2-2", "8", "1", "1", "0", "1", "3", "5", "4", "+4"] });
  // 4 PF before Q4 -> 42 * 0.85 = 35.7; p = 8 + 8/30 * 5.7 = 9.52
  assert.equal(+projectStat(fouled, fouled.athletes["1"], 8).p.toFixed(2), 9.52);
  const early = projectStat(g, g.athletes["2"], 1);
  assert.equal(early.p, null);
  assert.equal(early.early, true);
  // cutoff is 12 player minutes: 11 min -> early, 12 min -> projected
  const at = (min) => { const x = nbaGame({ allen: [String(min), "6", "3-4", "0-0", "0-0", "4", "0", "0", "0", "0", "1", "3", "1", "0"] }); return projectStat(x, x.athletes["1"], 4); };
  assert.equal(at(11).early, true);
  assert.equal(at(11).p, null);
  assert.equal(at(12).early, undefined);
  assert.ok(at(12).p > 4);
});

test("NFL projection by game fraction, none before 10%; overtime counts as no extra time", () => {
  const g = { lg: "nfl", state: "in", period: 2, clockSec: 0 };
  assert.equal(gameFraction(g), 0.5);
  assert.equal(projectStat(g, { stats: {} }, 40).p, 80);
  assert.equal(projectStat({ lg: "nfl", state: "in", period: 1, clockSec: 600 }, { stats: {} }, 10).p, null); // 5 min = 8%
  assert.equal(gameFraction({ lg: "nfl", state: "in", period: 5, clockSec: 300 }), 1);
});

test("stats are looked up by label; threes from '3-7'; summed keys", () => {
  const g = nbaGame();
  assert.equal(statValue(g.athletes["3"], "nba.3PM"), 3);
  assert.equal(statValue(g.athletes["1"], "nba.REB"), 8);
  const leg = { ev: "e1", lg: "nba", kind: "stat", player: "Allen", pteam: "CLE", pid: "1", stat: ["nba.PTS", "nba.REB"], side: "over", line: 19.5, unit: "P+R", label: "Allen O19.5 P+R" };
  assert.equal(evalLeg(leg, g).s, 20);
  assert.equal(evalLeg(leg, g).status, "hit");
});

test("player matching: pid first, then last name + team; two matches -> unclear", () => {
  const g = nbaGame();
  assert.equal(findAthlete(g, { player: "Allen", pteam: "CLE", pid: "1" }).athlete.name, "Jarrett Allen");
  assert.equal(findAthlete(g, { player: "Allen", pteam: "CLE" }).ambiguous, true);
  assert.equal(findAthlete(g, { player: "Jarrett Allen", pteam: "CLE" }).athlete.id, "1");
  assert.equal(findAthlete(g, { player: "Merrill", pteam: "CLE" }).athlete.id, "2");
  const leg = { ev: "e1", lg: "nba", kind: "stat", player: "Allen", pteam: "CLE", stat: ["nba.REB"], side: "under", line: 9.5 };
  assert.equal(evalLeg(leg, g).status, "unclear");
});

test("DNP or missing from a live NBA box -> likely void; NFL missing row = 0 so far", () => {
  const g = nbaGame();
  assert.equal(evalLeg({ kind: "stat", player: "Guy", pteam: "CLE", stat: ["nba.PTS"], side: "over", line: 5.5 }, g).status, "dnp");
  assert.equal(evalLeg({ kind: "stat", player: "Nobody", pteam: "CLE", stat: ["nba.PTS"], side: "over", line: 5.5 }, g).status, "dnp");
  const nfl = { lg: "nfl", state: "in", period: 3, clockSec: 450, athletes: {}, teams: [{ abbr: "KC", score: 7 }, { abbr: "LAR", score: 10 }], plays: [] };
  const r = evalLeg({ kind: "stat", player: "Daniels", pteam: "LAR", stat: ["receiving.REC"], side: "over", line: 1.5 }, nfl);
  assert.equal(r.s, 0);
  assert.equal(r.status, "behind");
});

test("longest-play legs (25+ yd catch): no pace projection; hit on the play, lost at final", () => {
  const nfl = (state, long) => ({ lg: "nfl", state, period: 2, clockSec: 756, teams: [{ abbr: "KC", score: 7 }, { abbr: "LAR", score: 3 }], plays: [],
    athletes: { d: { id: "d", name: "Josh Downs", teamAbbr: "KC", stats: { "receiving.REC": "2", "receiving.YDS": "14", "receiving.LONG": String(long) } } } });
  const leg = { kind: "stat", player: "Downs", pteam: "KC", pid: "d", stat: ["receiving.LONG"], side: "over", line: 24.5, unit: "yd long", label: "Josh Downs 25+ yd reception" };
  const live = evalLeg(leg, nfl("in", 8));
  assert.equal(live.status, "needsone");
  assert.equal(live.p, null); // was "proj 27.6": a longest catch doesn't add up over the game
  assert.equal(live.text, "longest 8 · needs a 25+");
  assert.equal(evalLeg(leg, nfl("in", 31)).status, "hit");
  assert.equal(evalLeg(leg, nfl("post", 22)).status, "lost");
  const board = buildBoard({ bets: [{ id: "x", legs: [{ ...leg, ev: "g" }], stake: 10, payout: 25, bonus: true, betType: "prop" }], games: { g: { ...nfl("in", 8), ev: "g", start: "" } } });
  assert.equal(board.bets[0].endsNow, 0); // bonus bet, no 25+ yet
  // pace alerts don't fire on it; the hit alert still does
  const g4 = { ...nfl("in", 24), period: 4, clockSec: 100 };
  assert.deepEqual(alertEvents(buildBoard({ bets: [{ id: "y", short: "y", legs: [{ ...leg, ev: "g" }], stake: 5, payout: 10, betType: "prop" }], games: { g: { ...g4, ev: "g" } } }), { g: g4 }, {}, { needOne: true, underOne: true }), []);
  const g5 = { ...nfl("in", 40), ev: "g" };
  assert.equal(alertEvents(buildBoard({ bets: [{ id: "y", short: "y", legs: [{ ...leg, ev: "g" }], stake: 5, payout: 10, betType: "prop" }], games: { g: g5 } }), { g: g5 }, {}, { hit: true })[0].type, "hit");
});

test("promo tag only when this bet is covered, not when it was paid for with a promo's refund", () => {
  assert.equal(promoTag("BetRivers House Special 'Downs Town'; $10 bonus bet bb_br_10_1206 (Judkins 1st TD Second Chance refund); edge: promo"), null);
  assert.equal(promoTag("BetRivers NFL Primetime SGP Second Chance ($10 bonus bet if it loses; 3+ legs, +300 min)").text, "Second Chance · loss → $10 bonus");
});

test("spread, moneyline and total legs use the live score", () => {
  const g = nbaGame(); // CLE 84, CHI 80, 30 of 48 min
  assert.deepEqual([evalLeg({ kind: "spread", team: "CLE", line: -6.5 }, g).text, evalLeg({ kind: "spread", team: "CLE", line: -6.5 }, g).status], ["needs 2.5", "close"]);
  assert.equal(evalLeg({ kind: "spread", team: "Chicago Bulls", line: 6.5 }, g).text, "covering by 2.5");
  assert.equal(evalLeg({ kind: "ml", team: "CLE" }, g).text, "leading by 4");
  const tot = evalLeg({ kind: "total", side: "over", line: 250.5 }, g);
  assert.equal(tot.s, 164);
  assert.equal(tot.p, 262.4); // 164 / 0.625
  assert.equal(tot.status, "onpace");
});

test("Pending parsing: none placeholder, bad JSON -> not tracked + row logged, bonus, promo, matchup", () => {
  assert.equal(parseLiveBets([HEAD, ["none"]]).none, true);
  const pick = "Blake Corum Over 59.5 rush yds + Travis Kelce Over 39.5 receiving yds (Kansas City Chiefs @ Los Angeles Rams) — bet365 Thursday Football Safety Net ($25 back in bonus bets if it loses; 2+ selections)";
  const p = parseLiveBets([HEAD,
    row({ sheetRow: "899", id: "b1", pick, odds: "110", stake: "25", potentialPayout: "52.5", status: "pending", funding: "cash", espnLegs: "[{bad" }),
    row({ sheetRow: "908", id: "b2", pick: "Parkinson 1st TD (Kansas City Chiefs @ Los Angeles Rams) — x", stake: "4", potentialPayout: "88", funding: "bonus" }),
    row({ sheetRow: "1", id: "old", status: "won" }),
  ]);
  assert.deepEqual(p.badRows, ["899"]);
  assert.equal(p.bets.length, 2);
  assert.equal(p.bets[0].legsError, true);
  assert.equal(p.bets[0].promo.text, "Safety Net · loss → $25 bonus");
  assert.equal(p.bets[0].short, "Blake Corum Over 59.5 rush yds + Travis Kelce Over 39.5 receiving yds");
  assert.equal(p.bets[1].bonus, true);
  assert.equal(promoTag("BetMGM Bet Reset token ($20 back as bonus bet if it loses)").text, "Bet Reset · loss → $20 bonus");
  assert.equal(promoTag("Second Chance ($10 bonus bet if it loses; 3+ legs)").refund, 10);
  assert.deepEqual(splitPick("KC ML (Kansas City Chiefs @ Los Angeles Rams) — y"), { short: "KC ML", away: "Kansas City Chiefs", home: "Los Angeles Rams" });
});

test("bet level: parlay lost once any leg is lost, DNP legs void, 'if it ends now' for cash and bonus", () => {
  const g = nbaGame();
  const games = { e1: g };
  const leg = (o) => ({ ev: "e1", lg: "nba", kind: "stat", pteam: "CLE", ...o });
  const sgp = { id: "s", legs: [leg({ pid: "1", player: "Allen", stat: ["nba.REB"], side: "over", line: 7.5 }), leg({ pid: "2", player: "Merrill", stat: ["nba.PTS"], side: "under", line: 2.5 })], stake: 10, payout: 40, bonus: false, betType: "same game parlay" };
  const lost = evalBet(sgp, games);
  assert.equal(lost.status, "lost");
  assert.equal(lost.text, "lost · 1 of 2 legs hit");
  assert.equal(lost.endsNow, -10);
  const withDnp = evalBet({ ...sgp, legs: [sgp.legs[0], leg({ player: "Guy", stat: ["nba.PTS"], side: "over", line: 1.5 })] }, games);
  assert.equal(withDnp.status, "hit"); // remaining leg hit, DNP leg void
  assert.equal(withDnp.endsNow, null, "a void leg reprices the parlay (and can drop a boost): logged payout no longer applies");
  assert.match(withDnp.text, /void leg: book reprices, check book/);
  // 12/16 DK SGP: 3 legs on the slip, 2 tracked (Pritchard had no leg data), both hit -> not a full-payout win
  const partly = evalBet({ ...sgp, legCount: 3, legs: [sgp.legs[0]] }, games);
  assert.equal(partly.status, "checkbook");
  assert.match(partly.text, /1 of 1 tracked legs hit · 2 legs not tracked — check book/);
  assert.equal(partly.endsNow, null);
  // a tracked leg that lost still settles it as a loss
  assert.equal(evalBet({ ...sgp, legCount: 3 }, games).status, "lost");
  const bonus = evalBet({ id: "b", legs: [sgp.legs[0]], stake: 5, payout: 20, bonus: true, betType: "prop" }, games);
  assert.equal(bonus.endsNow, 20); // bonus: payout is profit, stake not at risk
  const losingBonus = evalBet({ id: "c", legs: [leg({ pid: "1", player: "Allen", stat: ["nba.REB"], side: "under", line: 7.5 })], stake: 5, payout: 20, bonus: true, betType: "prop" }, games);
  assert.equal(losingBonus.endsNow, 0);
  assert.equal(winsNow({ kind: "stat", side: "under", line: 9.5, s: 8, status: "close" }), true);
});

test("not-tracked bets find their game from the pick's matchup and show score only", () => {
  const g = nbaGame();
  const b = evalBet({ id: "x", legs: [], away: "Cleveland Cavaliers", home: "Chicago Bulls", stake: 5, payout: 10, betType: "prop" }, { e1: g });
  assert.equal(b.ev, "e1");
  assert.equal(b.status, "untracked");
  assert.equal(b.endsNow, null);
});

test("board sorts live games first by clock, then close/behind/on pace/hit/lost; refresh cadence", () => {
  const live = nbaGame();
  const pre = { ...nbaGame(), ev: "e2", state: "pre", start: "2026-12-04T03:00Z" };
  const games = { e1: live, e2: pre };
  const L = (ev, o) => ({ ev, lg: "nba", kind: "stat", pteam: "CLE", pid: "1", player: "Allen", stat: ["nba.REB"], ...o });
  const bets = [
    { id: "pre", legs: [L("e2", { side: "over", line: 5.5 })], stake: 5, payout: 10 },
    { id: "hit", legs: [L("e1", { side: "over", line: 5.5 })], stake: 5, payout: 10 },
    { id: "lost", legs: [L("e1", { side: "under", line: 5.5 })], stake: 5, payout: 10 },
    { id: "close", legs: [L("e1", { side: "under", line: 8.5 })], stake: 5, payout: 10 },
  ].map((b) => ({ betType: "prop", ...b }));
  const board = buildBoard({ bets, games, now: 2000 });
  assert.deepEqual(board.bets.map((b) => b.id), ["close", "hit", "lost", "pre"]);
  assert.equal(board.refreshSec, 25);
  assert.equal(board.summary.live, 3);
  assert.equal(board.summary.endsNow, 5 + -5 + 5);
  assert.equal(buildBoard({ bets: bets.slice(0, 1), games }).refreshSec, 300);
  assert.equal(buildBoard({ bets: [], games: {}, none: true }).none, true);
});

test("real ESPN snapshots: CLE @ CHI box score, KC @ LAR drives, COL @ DET", () => {
  const nba = extractGame(fixture("espn-401910087-live.json"), "nba", "401910087");
  assert.equal(nba.state, "in");
  assert.deepEqual(nba.teams.map((t) => t.abbr), ["CLE", "CHI"]);
  const allen = nba.athletes["4066328"];
  assert.equal(allen.name, "Jarrett Allen");
  const leg = { ev: "401910087", lg: "nba", kind: "stat", player: "Allen", pteam: "CLE", stat: ["nba.REB"], side: "under", line: 9.5, unit: "REB" };
  const r = evalLeg({ ...leg, pid: "4066328" }, nba);
  assert.equal(r.s, Number(allen.stats["nba.REB"]));
  assert.ok(["close", "onpace", "lost"].includes(r.status));
  assert.ok(Array.isArray(r.detail.recent));
  const nfl = extractGame(fixture("espn-401873096-live.json"), "nfl", "401873096");
  assert.deepEqual(nfl.teams.map((t) => t.abbr), ["KC", "LAR"]);
  assert.ok(nfl.plays.length > 0);
  const nhl = extractGame(fixture("espn-401892845-live.json"), "nhl", "401892845");
  // shots on goal: ESPN's "SOG" column is all 0, the real count is "S" (team skaters' S = other goalie's shots against)
  const skater = Object.values(nhl.athletes).find((a) => Number(a.stats["forwards.S"]) > 0);
  assert.equal(statValue(skater, "nhl.SOG"), Number(skater.stats["forwards.S"]));
  assert.equal(statValue(skater, "nhl.S"), Number(skater.stats["forwards.S"]));
  const anyGoalie = Object.values(nhl.athletes).find((a) => "goalies.SV" in a.stats);
  assert.equal(statValue(anyGoalie, "nhl.SV"), Number(anyGoalie.stats["goalies.SV"]));
});

test("loadBoard: Pending CSV cached 60s, one ESPN fetch per game (20s cache), stale on failure; no Odds API", async () => {
  const csv = [HEAD.join(","), row({ sheetRow: "906", id: "a", pick: "Allen U9.5", odds: "114", stake: "5", potentialPayout: "10.7", status: "pending", funding: "cash",
    espnLegs: [{ ev: "401910087", lg: "nba", kind: "stat", player: "Allen", pteam: "CLE", stat: ["nba.REB"], side: "under", line: 9.5 }] }).map((v) => `"${v.replace(/"/g, '""')}"`).join(","),
  row({ sheetRow: "912", id: "b", pick: "Merrill O2.5", odds: "128", stake: "5", potentialPayout: "11.4", status: "pending", funding: "cash",
    espnLegs: [{ ev: "401910087", lg: "nba", kind: "stat", player: "Merrill", pteam: "CLE", stat: ["nba.REB"], side: "over", line: 2.5 }] }).map((v) => `"${v.replace(/"/g, '""')}"`).join(",")].join("\n");
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => { calls.push(String(url)); return new Response(csv); };
  const espn = fixture("espn-401910087-live.json");
  let fail = false;
  const fetcher = async (url) => { calls.push(String(url)); if (fail) throw new Error("boom"); return new Response(JSON.stringify(espn)); };
  try {
    const store = memStore();
    const env = (k) => ({ BET_TRACKER_CSV_URL: "https://docs.google.com/spreadsheets/d/e/x/pub?output=csv" })[k];
    const t0 = 5_000_000;
    const b1 = await loadBoard(store, env, t0, fetcher);
    assert.equal(b1.bets.length, 2);
    assert.equal(calls.filter((u) => u.includes("espn")).length, 1); // two bets, one game, one fetch
    await loadBoard(store, env, t0 + 10e3, fetcher);
    assert.equal(calls.length, 2); // both caches still fresh
    fail = true;
    const b3 = await loadBoard(store, env, t0 + 70e3, fetcher);
    assert.equal(b3.games[0].stale, true);
    assert.equal(b3.games[0].ageSec, 70);
    assert.ok(calls.every((u) => !u.includes("the-odds-api")));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("alerts: under one away, over needs one late, hits combined, final; never repeated", async () => {
  const g = nbaGame({ period: 4, clock: "4:00" });
  const games = { e1: g };
  const L = (o) => ({ ev: "e1", lg: "nba", kind: "stat", pteam: "CLE", stat: ["nba.REB"], unit: "reb", ...o });
  const bets = [
    { id: "u", legs: [L({ pid: "1", player: "Allen", side: "under", line: 8.5, label: "Allen U8.5 reb" })], stake: 5, payout: 10, book: "BR" },
    { id: "n", legs: [L({ pid: "3", player: "Allen", side: "over", line: 2.5, label: "G. Allen O2.5 reb" })], stake: 5, payout: 10, book: "DK" },
    { id: "h1", legs: [L({ pid: "1", player: "Allen", side: "over", line: 5.5, label: "Allen O5.5 reb" }), L({ pid: "3", player: "Allen", side: "over", line: 1.5, label: "G. Allen O1.5 reb" })], stake: 5, payout: 30, book: "FD", betType: "same game parlay" },
  ].map((b) => ({ betType: "prop", short: b.id, odds: 100, ...b }));
  const board = buildBoard({ bets, games });
  const all = { hit: true, underOne: true, needOne: true, final: true };
  const ev = alertEvents(board, games, {}, all);
  assert.deepEqual(ev.map((e) => e.type), ["hit", "underOne", "needOne"]);
  assert.equal(ev[0].title, "2 legs hit");
  assert.match(ev[1].title, /Allen 8 reb — Under 8\.5 one away/);
  // defaults: under-one-away and final only
  assert.deepEqual(alertEvents(board, games, {}, { hit: false, underOne: true, needOne: false, final: true }).map((e) => e.type), ["underOne"]);
  // final
  const fin = nbaGame({ state: "post", period: 4, clock: "0:00" });
  const fb = buildBoard({ bets: bets.slice(2), games: { e1: fin } });
  const fe = alertEvents(fb, { e1: fin }, {}, { final: true });
  assert.equal(fe[0].type, "final");
  assert.match(fe[0].title, /^Won \+\$25/);

  // runLiveAlerts stores keys and does not repeat
  const store = memStore();
  const csvRows = [HEAD, ...bets.slice(0, 1).map((b) => row({ sheetRow: "1", id: b.id, pick: "x", stake: "5", potentialPayout: "10", status: "pending", espnLegs: b.legs.map(({ ev, ...l }) => ({ ...l, ev: "e1" })) }))];
  store.m.liveBetsCache = { at: 10_000_000, values: csvRows };
  store.m["liveGame/e1"] = { ...g, fetchedAt: 10_000_000 };
  const pushed = [];
  const env = (k) => ({ BET_TRACKER_CSV_URL: "https://docs.google.com/spreadsheets/x", RUN_TOKEN: "tok" })[k];
  const run = (now) => runLiveAlerts({ store, env, push: async (t, b, link) => pushed.push({ t, link }), siteUrl: "https://s.example", now, fetcher: async () => { throw new Error("no net"); } });
  await run(10_000_000 + 5e3);
  await run(10_000_000 + 8e3);
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].link.url, "https://s.example/live?token=tok");
  assert.ok(store.m.liveAlertsSent["u|0|underOne"]);
});

test("live page embeds the token safely and polls /api/live", () => {
  const html = renderLive({ token: 'a"</script>b' });
  assert.match(html, /\/api\/live\?token=/);
  assert.ok(!html.includes('</script>b'));
  assert.match(html, /Live tonight/);
  assert.match(html, /href="\/settings\?token=[^"]*&open=live"/);
  assert.match(html, /"https:\/\/www\.espn\.com\/" \+ ESPN_WEB\[g\.lg\] \+ "\/boxscore\/_\/gameId\/"/); // box score links
  assert.match(html, /rel="apple-touch-icon" href="\/live-touch-icon.png"/); // its own home-screen icon, not the Edges one
});

test("loadBoard: bets on a later day (sheet gameDate) are listed under later, not shown or fetched", async () => {
  const q = (r) => r.map((v) => `"${v.replace(/"/g, '""')}"`).join(",");
  const csv = [HEAD.join(","),
    q(row({ sheetRow: "906", id: "a", pick: "Allen U9.5 (Cleveland Cavaliers @ Chicago Bulls)", odds: "114", stake: "5", potentialPayout: "10.7", status: "pending", gameDate: "46360",
      espnLegs: [{ ev: "401910087", lg: "nba", kind: "stat", player: "Allen", pteam: "CLE", stat: ["nba.REB"], side: "under", line: 9.5 }] })),
    q(row({ sheetRow: "926", id: "z", pick: "UCLA +14 (UCLA Bruins @ Indiana Hoosiers) — boost", book: "DraftKings", odds: "124", stake: "10", potentialPayout: "22.4", status: "pending", gameDate: "46361",
      espnLegs: [{ ev: "401869534", lg: "cfb", kind: "spread", team: "UCLA", line: 14 }] })),
  ].join("\n");
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(csv);
  const fetcher = async (url) => { calls.push(String(url)); return new Response(JSON.stringify(fixture("espn-401910087-live.json"))); };
  try {
    const env = (k) => ({ BET_TRACKER_CSV_URL: "https://docs.google.com/spreadsheets/d/e/x/pub?output=csv" })[k];
    const now = Date.parse("2026-12-04T17:00:00Z"); // Fri 12/4, noon ET
    const b = await loadBoard(memStore(), env, now, fetcher);
    assert.deepEqual(b.bets.map((x) => x.id), ["a"]);
    assert.equal(b.summary.open, 1);
    assert.deepEqual(b.later.map((x) => [x.id, x.short, x.date, x.book]), [["z", "UCLA +14", "2026-12-05", "DraftKings"]]);
    assert.ok(calls.every((u) => !u.includes("401869534")), "no ESPN fetch for tomorrow's game");
    // Only later bets: not "no open bets".
    globalThis.fetch = async () => new Response([HEAD.join(","), csv.split("\n")[2]].join("\n"));
    const b2 = await loadBoard(memStore(), env, now, fetcher);
    assert.equal(b2.none, false);
    assert.equal(b2.bets.length, 0);
    assert.equal(b2.later.length, 1);
    // Next day it's live-tracked.
    const b3 = await loadBoard(memStore(), env, Date.parse("2026-12-05T17:00:00Z"), fetcher);
    assert.deepEqual(b3.bets.map((x) => x.id), ["z"]);
    assert.equal(b3.later.length, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("live page: later bets render in a collapsed list", () => {
  const html = renderLive({ token: "t" });
  assert.match(html, /id="later"/);
  assert.match(html, /function renderLater/);
  assert.match(html, /No bets today/);
});

test("live page: parlays across games get an 'N-game parlay' header, a bar per leg, and each leg's own box score link", async () => {
  const { renderLive } = await import("../lib/livepage.mjs");
  const html = renderLive({ token: "t" });
  assert.match(html, /gamesIn\(b\)\.length \+ "-game parlay"/);
  assert.match(html, /b\.legs\.length \+ "-leg parlay"/);
  assert.match(html, /function gbar\(l\)/, "moneyline/spread legs get a game-progress bar");
  assert.match(html, /aria-label="ESPN box score for this leg"/);
  assert.match(html, /const parlays = bets\.filter\(multiGame\)/, "cross-game parlays get their own section");
  assert.match(html, /if \(e\.target\.closest\("a"\)\) return;/, "a Box link opens ESPN, not the bet detail");
});

test("board sends every leg's game, so a cross-game parlay shows a score, bar and box link on each leg", () => {
  const g = (ev, a, h, state) => ({ ev, lg: "ncaab", state, period: 2, clockSec: 600, start: "", athletes: {}, plays: [],
    teams: [{ abbr: a, name: a, score: 60, home: false }, { abbr: h, name: h, score: 50, home: true }] });
  const games = { e1: g("e1", "UML", "SHU", "post"), e2: g("e2", "TOL", "EMU", "in"), e3: g("e3", "SFA", "UTA", "in") };
  const ml = (ev, team) => ({ ev, lg: "ncaab", kind: "ml", team, label: `${team} ML` });
  const board = buildBoard({ bets: [{ id: "p", betType: "parlay", stake: 10, payout: 43, legs: [ml("e1", "UML"), ml("e2", "TOL"), ml("e3", "SFA")] }], games });
  assert.deepEqual(board.games.map((x) => x.ev).sort(), ["e1", "e2", "e3"], "all three legs' games, not just the first");
});

test("live page: single moneyline/spread bets get the game-progress bar too", async () => {
  const { renderLive } = await import("../lib/livepage.mjs");
  assert.match(renderLive({ token: "t" }), /body = gbar\(l0\) \+ '<div class="sub">'/);
});

test("team names on the page: school for college (short form when long), nickname for pros", async () => {
  const { teamDisplay } = await import("../lib/live.mjs");
  assert.equal(teamDisplay({ abbr: "EIU", location: "Eastern Illinois", short: "E Illinois" }, "ncaab"), "Eastern Illinois");
  assert.equal(teamDisplay({ abbr: "UTM", location: "UT Martin", short: "UT Martin" }, "ncaab"), "UT Martin");
  assert.equal(teamDisplay({ abbr: "AMCC", location: "Texas A&M-Corpus Christi", short: "TX A&M-CC" }, "ncaab"), "TX A&M-CC", "long school name -> short form");
  assert.equal(teamDisplay({ abbr: "LONG", location: "A Very Long School Name Here", short: "Also A Very Long Short Name" }, "cfb"), "LONG");
  assert.equal(teamDisplay({ abbr: "CHI", location: "Chicago", short: "Bulls" }, "nba"), "Bulls");
  assert.equal(teamDisplay({ abbr: "KC", location: "Kansas City", short: "" }, "nfl"), "KC", "no nickname -> abbreviation");
});

test("football stats never borrow another group's column: a QB with no carries has 0 rushing yards, not his passing yards", async () => {
  const { statValue } = await import("../lib/live.mjs");
  const cousins = { stats: { "passing.C/ATT": "5/9", "passing.YDS": "45", "passing.TD": "0" } };
  assert.equal(statValue(cousins, "rushing.YDS"), 0, "12/21: was 45 (his passing yards)");
  assert.equal(statValue(cousins, "passing.YDS"), 45);
  assert.equal(statValue({ stats: { ...cousins.stats, "rushing.CAR": "2", "rushing.YDS": "7" } }, "rushing.YDS"), 7);
  // NHL goalies still read from whichever group has the label
  assert.equal(statValue({ stats: { "goalies.SV": "28" } }, "nhl.SV"), 28);
});

test("live page script parses (a stray quote once blanked the page)", async () => {
  const { renderLive } = await import("../lib/livepage.mjs");
  const js = renderLive({ token: "t" }).split("<script>")[1].split("</script>")[0];
  assert.doesNotThrow(() => new Function(js));
});

test("UI spec 12/21: display statuses, pace numbers, risk sort keys, parlay summary, tonight's dashboard", async () => {
  const { dispOf, needMore, legSummary, dashboard, buildBoard } = await import("../lib/live.mjs");
  assert.deepEqual(["onpace", "close", "behind", "needsone", "early", "pregame", "hit", "lost", "dnp"].map(dispOf),
    ["strong", "watch", "danger", "danger", "early", "pending", "hit", "lost", "void"]);
  assert.equal(needMore("over", 1, 3.5), 3);
  assert.equal(needMore("over", 3, 3), 1, "whole line: 4 needed to win");
  assert.equal(needMore("under", 4, 6.5), 2, "room for 2 more");
  assert.equal(needMore("under", 6, 6.5), 0);
  assert.equal(legSummary([{ status: "hit" }, { status: "onpace" }, { status: "behind" }]), "1 hit · 1 strong · 1 danger");
  const d = dashboard([
    { settled: false, disp: "strong", endsNow: 10, stake: 10, payout: 20 },
    { settled: false, disp: "danger", endsNow: -5, stake: 5, payout: 12 },
    { settled: false, disp: "early", endsNow: null, stake: 5, payout: 9, bonus: true },
    { settled: true, status: "hit", disp: "hit", endsNow: 9.5, stake: 10, payout: 19.5 },
    { settled: true, status: "lost", disp: "lost", endsNow: -10, stake: 10, payout: 25 },
  ]);
  assert.deepEqual([d.active, d.onTrack, d.atRisk, d.projectedNet, d.wagered, d.bonusWagered, d.potential, d.settledNet, d.winPct],
    [3, 1, 1, 5, 35, 5, 41, -0.5, 50], "projected net = active only; settled P/L kept apart; bonus stakes not in 'wagered'");
  // sort keys: the danger bet ranks riskier than the strong one
  const g = nbaGame();
  const leg = (o) => ({ ev: "e1", lg: "nba", kind: "stat", pteam: "CLE", ...o });
  const board = buildBoard({ bets: [
    { id: "safe", legs: [leg({ pid: "1", player: "Allen", stat: ["nba.REB"], side: "over", line: 7.5 })], stake: 10, payout: 20, betType: "prop" },
    { id: "risky", legs: [leg({ pid: "3", player: "Grayson Allen", stat: ["nba.PTS"], side: "over", line: 24.5 })], stake: 10, payout: 20, betType: "prop" },
  ], games: { e1: g } });
  const by = Object.fromEntries(board.bets.map((b) => [b.id, b]));
  assert.ok(by.risky.tier < by.safe.tier || by.risky.gapN < by.safe.gapN);
  assert.equal(by.risky.legs[0].need, 16);
  assert.equal(typeof board.summary.projectedNet, "number");
});

test("live page never waits on Google when a background job read the sheet in the last 6 minutes", async () => {
  const { loadPendingValues } = await import("../lib/live.mjs");
  const now = 1_800_000_000_000;
  const rows = [["sheetRow", "id"], ["5", "b1"]];
  const mem = { betsCache: { at: now - 3 * 60e3, open: [], values: rows } };
  const store = { get: async (k) => mem[k] ?? null, setJSON: async (k, v) => { mem[k] = v; } };
  const env = (k) => ({ BET_TRACKER_CSV_URL: "https://docs.google.com/spreadsheets/d/e/x/pub?output=csv" })[k];
  const inner = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error("should not be called"); };
  try {
    const r = await loadPendingValues(store, env, now, { maxAgeMs: 6 * 60e3 });
    assert.deepEqual(r.values, rows, "reuses the alerts side's read");
    assert.equal(calls, 0, "no Google request");
    assert.equal(mem.liveBetsCache.at, now - 3 * 60e3);
  } finally { globalThis.fetch = inner; }
});

test("live page opens sorted by game time (grouped by game) by default", async () => {
  const { renderLive } = await import("../lib/livepage.mjs");
  const html = renderLive({ token: "t" });
  assert.match(html, /sortBy = ss\.get\("liveSort"\) \|\| "time"/);
  assert.match(html, /const SORTS = \[\["time","Game time"\]/);
});
