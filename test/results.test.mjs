import { test } from "node:test";
import assert from "node:assert/strict";
import { CONFIRM_MS, CSV_HEADER, feedRows, gradeBet, legResult, resultsToCsv, runGrader, sheetDate } from "../lib/results.mjs";
import { parseCsv } from "../lib/bets.mjs";

const NBA_LABELS = ["MIN", "PTS", "FG", "3PT", "FT", "REB", "AST", "TO", "STL", "BLK", "OREB", "DREB", "PF", "+/-"];
const nbaRow = (min, pts, reb, ast, threes = "0-1") => [String(min), String(pts), "0-0", threes, "0-0", String(reb), String(ast), "0", "0", "0", "0", "0", "2", "0"];

/** ESPN-shaped summary for a final (or other state) NBA game. */
function nbaSummary({ state = "post", name = "STATUS_FINAL", period = 4, away = 101, home = 99, athletes } = {}) {
  return {
    header: { competitions: [{ date: "2026-12-04T00:30Z", status: { period, displayClock: "0.0", type: { state, name, detail: "Final", shortDetail: "Final" } },
      competitors: [{ id: "4", homeAway: "home", score: String(home), team: { id: "4", abbreviation: "CHI", displayName: "Chicago Bulls" } }, { id: "5", homeAway: "away", score: String(away), team: { id: "5", abbreviation: "CLE", displayName: "Cleveland Cavaliers" } }] }] },
    boxscore: { players: [{ team: { id: "5", abbreviation: "CLE" }, statistics: [{ labels: NBA_LABELS, athletes: athletes || [
      { athlete: { id: "1", displayName: "Jarrett Allen" }, stats: nbaRow(34, 14, 10, 2) },
      { athlete: { id: "2", displayName: "Sam Merrill" }, stats: nbaRow(22, 9, 3, 1, "3-6") },
      { athlete: { id: "9", displayName: "Bench Guy" }, stats: [], didNotPlay: true, reason: "COACH'S DECISION" },
    ] }] }] },
    plays: [],
  };
}
import { extractGame } from "../lib/live.mjs";
const nba = (o) => extractGame(nbaSummary(o), "nba", "e1", 0);
const S = (o) => ({ ev: "e1", lg: "nba", kind: "stat", pteam: "CLE", ...o });

test("stat legs: over/under vs final, whole-number push, summed keys, longest play", () => {
  const g = nba();
  assert.equal(legResult(S({ pid: "1", player: "Allen", stat: ["nba.REB"], side: "under", line: 9.5 }), g).result, "loss");
  assert.equal(legResult(S({ pid: "1", player: "Allen", stat: ["nba.REB"], side: "over", line: 9.5 }), g).result, "win");
  assert.equal(legResult(S({ pid: "1", player: "Allen", stat: ["nba.REB"], side: "under", line: 10 }), g).result, "push");
  assert.equal(legResult(S({ pid: "1", player: "Allen", stat: ["nba.PTS", "nba.REB", "nba.AST"], side: "over", line: 25.5 }), g).final, 26);
  assert.equal(legResult(S({ pid: "2", player: "Merrill", stat: ["nba.3PM"], side: "over", line: 2.5, unit: "3PM" }), g).stat, "Merrill 3 3PM");
  const nfl = { ev: "n", lg: "nfl", state: "post", statusName: "STATUS_FINAL", period: 4, clockSec: 0, teams: [{ abbr: "KC", score: 24 }, { abbr: "LAR", score: 20 }], plays: [],
    athletes: { d: { id: "d", name: "Josh Downs", teamAbbr: "KC", stats: { "receiving.REC": "5", "receiving.LONG": "31" } } } };
  assert.equal(legResult({ kind: "stat", player: "Downs", pteam: "KC", pid: "d", stat: ["receiving.LONG"], side: "over", line: 24.5 }, nfl).result, "win");
});

test("DNP in NBA box -> void; NFL player missing from box -> ungradable (0 or inactive?)", () => {
  const g = nba();
  assert.equal(legResult(S({ player: "Guy", stat: ["nba.PTS"], side: "over", line: 4.5 }), g).result, "void");
  assert.equal(legResult(S({ player: "Nobody", stat: ["nba.PTS"], side: "over", line: 4.5 }), g).result, "void");
  const nfl = { ev: "n", lg: "nfl", state: "post", statusName: "STATUS_FINAL", period: 4, clockSec: 0, teams: [{ abbr: "KC", score: 24 }, { abbr: "LAR", score: 20 }], plays: [], athletes: {} };
  const r = legResult({ kind: "stat", player: "Daniels", pteam: "LAR", pid: "x", stat: ["receiving.REC"], side: "over", line: 1.5 }, nfl);
  assert.deepEqual([r.result, r.reason], ["ungradable", "not in box score - 0 or inactive?"]);
});

test("spread, moneyline, total use the final score (overtime counts)", () => {
  const g = nba({ away: 101, home: 99, period: 5 }); // CLE 101 - CHI 99 in OT
  assert.equal(legResult({ ev: "e1", kind: "spread", team: "CLE", line: -2 }, g).result, "push");
  assert.equal(legResult({ ev: "e1", kind: "spread", team: "CLE", line: -1.5 }, g).result, "win");
  assert.equal(legResult({ ev: "e1", kind: "spread", team: "CHI", line: 1.5 }, g).result, "loss");
  assert.equal(legResult({ ev: "e1", kind: "ml", team: "CHI" }, g).result, "loss");
  assert.equal(legResult({ ev: "e1", kind: "total", side: "over", line: 199.5 }, g).result, "win");
  assert.equal(legResult({ ev: "e1", kind: "ml", team: "CLE" }, g).stat, "CLE 101-99 CHI");
  const pp = nba({ state: "post", name: "STATUS_POSTPONED" });
  assert.deepEqual([legResult({ ev: "e1", kind: "ml", team: "CLE" }, pp).result, legResult({ ev: "e1", kind: "ml", team: "CLE" }, pp).reason], ["ungradable", "postponed"]);
});

test("bet rollup: singles, parlays (loss wins out, push/void drop with check book), missing legs, not tracked, unclear", () => {
  const games = { e1: nba() };
  const allenOver = S({ pid: "1", player: "Allen", stat: ["nba.REB"], side: "over", line: 9.5, label: "Allen O9.5" });
  const allenUnder = S({ pid: "1", player: "Allen", stat: ["nba.REB"], side: "under", line: 9.5, label: "Allen U9.5" });
  const merrillPush = S({ pid: "2", player: "Merrill", stat: ["nba.REB"], side: "over", line: 3, label: "Merrill O3" });
  const dnp = S({ player: "Guy", stat: ["nba.PTS"], side: "over", line: 1.5, label: "Guy O1.5" });
  assert.deepEqual(gradeBet({ legs: [dnp], legCount: 1 }, games), { result: "void", legsWon: 0, legsTotal: 1, legResults: [{ label: "Guy O1.5", final: null, result: "void" }], finalStats: "Guy DNP", reason: "DNP" });
  const lost = gradeBet({ legs: [allenOver, allenUnder], legCount: 2 }, games);
  assert.deepEqual([lost.result, lost.legsWon, lost.reason], ["loss", 1, ""]);
  assert.deepEqual([gradeBet({ legs: [allenOver, merrillPush], legCount: 2 }, games).result, gradeBet({ legs: [allenOver, merrillPush], legCount: 2 }, games).reason], ["win", "push leg - check book"]);
  assert.equal(gradeBet({ legs: [allenOver, dnp], legCount: 2 }, games).reason, "void leg - check book");
  assert.equal(gradeBet({ legs: [allenOver, merrillPush, dnp], legCount: 3 }, games).legsWon, 1);
  // SGP with a leg left out of V: loss if a tracked leg lost, else ungradable
  assert.equal(gradeBet({ legs: [allenUnder], legCount: 3 }, games).result, "loss");
  assert.deepEqual([gradeBet({ legs: [allenOver], legCount: 3 }, games).result, gradeBet({ legs: [allenOver], legCount: 3 }, games).reason], ["ungradable", "2 legs not tracked"]);
  assert.deepEqual([gradeBet({ legs: [], legCount: 1 }, games).result, gradeBet({ legs: [], legCount: 1 }, games).reason], ["ungradable", "not tracked"]);
  const twoAllens = { e1: extractGame(nbaSummary({ athletes: [{ athlete: { id: "1", displayName: "Jarrett Allen" }, stats: nbaRow(30, 10, 8, 1) }, { athlete: { id: "3", displayName: "Grayson Allen" }, stats: nbaRow(25, 12, 3, 2) }] }), "nba", "e1", 0) };
  assert.equal(gradeBet({ legs: [S({ player: "Allen", stat: ["nba.REB"], side: "over", line: 5.5 })], legCount: 1 }, twoAllens).reason, "player match unclear");
  assert.equal(gradeBet({ legs: [allenOver], legCount: 1 }, games).finalStats, "Allen 10");
});

test("CSV: exact header, legResults JSON quoted, filtered by ET game date (default 7 days)", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  const results = {
    a: { betId: "a", sheetRow: "906", gameDate: "2026-12-03", result: "loss", legsWon: 0, legsTotal: 1, legResults: [{ label: "Allen U9.5, reb", final: 10, result: "loss" }], finalStats: "Allen 10 REB", gradedAt: "2026-12-04T06:00:00.000Z", confirmed: true, reason: "", snap: {} },
    old: { betId: "old", sheetRow: "1", gameDate: "2026-11-20", result: "win", legsWon: 1, legsTotal: 1, legResults: [], confirmed: true },
  };
  const rows = feedRows(results, { now });
  assert.deepEqual(rows.map((r) => r.betId), ["a"]);
  assert.equal(feedRows(results, { now, since: "2026-11-01" }).length, 2);
  const csv = resultsToCsv(rows);
  assert.equal(csv.split("\n")[0], "betId,sheetRow,gameDate,result,legsWon,legsTotal,legResults,finalStats,gradedAt,confirmed,reason");
  assert.deepEqual(CSV_HEADER.length, 11);
  const parsed = parseCsv(csv);
  assert.deepEqual(JSON.parse(parsed[1][6]), [{ label: "Allen U9.5, reb", final: 10, result: "loss" }]);
  assert.equal(parsed[1][9], "true");
  assert.equal(sheetDate("46359"), "2026-12-03");
});

const HEAD = ["sheetRow", "id", "book", "sport", "betType", "pick", "odds", "stake", "potentialPayout", "legs", "status", "loggedAt", "fairOdds", "evPct", "closeFair", "clvPct", "funding", "bonusEarned", "gameDate", "gameKey", "pairId", "espnLegs"];
const prow = (o) => HEAD.map((h) => (o[h] == null ? "" : typeof o[h] === "string" ? o[h] : JSON.stringify(o[h])));
const memStore = () => ({ m: {}, async get(k) { return this.m[k] ?? null; }, async setJSON(k, v) { this.m[k] = JSON.parse(JSON.stringify(v)); } });

test("grader: grades when final, re-grades for 2h (stat corrections) then confirms and freezes; survives settle; skips far-off games", async () => {
  const store = memStore();
  const env = (k) => ({ BET_TRACKER_CSV_URL: "https://docs.google.com/spreadsheets/x" })[k];
  const legs = [{ ev: "e1", lg: "nba", kind: "stat", player: "Allen", pteam: "CLE", pid: "1", stat: ["nba.REB"], side: "under", line: 9.5, unit: "REB", label: "Allen U9.5 reb" }];
  const later = [{ ev: "e2", lg: "nba", kind: "ml", team: "CLE", label: "CLE ML" }];
  const pending = (rows) => { store.m.liveBetsCache = { at: Infinity, values: [HEAD, ...rows] }; };
  pending([
    prow({ sheetRow: "906", id: "allen", pick: "Allen U9.5 (Cleveland Cavaliers @ Chicago Bulls)", legs: "1", status: "pending", gameDate: "46359", espnLegs: legs }),
    prow({ sheetRow: "908", id: "td", pick: "Parkinson 1st TD (Kansas City Chiefs @ Los Angeles Rams)", legs: "1", status: "pending", gameDate: "46359", espnLegs: [] }),
    prow({ sheetRow: "950", id: "future", pick: "CLE ML", legs: "1", status: "pending", gameDate: "46361", espnLegs: later }),
  ]);
  // e2 is cached as a game 2 days out: never fetched
  store.m["liveGame/e2"] = { ev: "e2", lg: "nba", state: "pre", start: "2026-12-06T00:00:00Z", teams: [], athletes: {}, plays: [], fetchedAt: 0 };
  let reb = "9", calls = [];
  const fetcher = async (url) => {
    calls.push(String(url));
    return new Response(JSON.stringify(nbaSummary({ athletes: [{ athlete: { id: "1", displayName: "Jarrett Allen" }, stats: nbaRow(34, 14, reb, 2) }] })));
  };
  const t0 = Date.parse("2026-12-04T05:00:00Z"); // 12 AM ET 12/4
  const r1 = await runGrader({ store, env, now: t0, fetcher, log: () => {} });
  assert.equal(r1.graded, 2); // allen (final) + td (not tracked, its game date has passed)
  assert.ok(calls.every((u) => !u.includes("event=e2")));
  let res = store.m.liveResults;
  assert.deepEqual([res.allen.result, res.allen.confirmed, res.allen.finalStats], ["win", false, "Allen 9 REB"]);
  assert.deepEqual([res.td.result, res.td.reason, res.td.confirmed, res.td.gameDate], ["ungradable", "not tracked", true, "2026-12-03"]);
  assert.equal(res.allen.gameDate, "2026-12-03"); // ET date of a 7:30 PM ET tip
  assert.equal(res.future, undefined);

  // ESPN corrects Allen to 10 rebounds an hour later; the bet has meanwhile been settled and left Pending
  pending([prow({ sheetRow: "950", id: "future", pick: "CLE ML", legs: "1", status: "pending", gameDate: "46361", espnLegs: later })]);
  reb = "10";
  await runGrader({ store, env, now: t0 + 3600e3, fetcher, log: () => {} });
  res = store.m.liveResults;
  assert.deepEqual([res.allen.result, res.allen.confirmed], ["loss", false]);

  await runGrader({ store, env, now: t0 + CONFIRM_MS + 60e3, fetcher, log: () => {} });
  res = store.m.liveResults;
  assert.equal(res.allen.confirmed, true);
  const frozenAt = res.allen.gradedAt;
  reb = "11";
  await runGrader({ store, env, now: t0 + CONFIRM_MS + 20 * 60e3, fetcher, log: () => {} });
  assert.equal(store.m.liveResults.allen.gradedAt, frozenAt); // confirmed rows are never touched again
  assert.ok(!("snap" in feedRows(store.m.liveResults, { now: t0 })[0]));
});

test("grader does nothing when there is nothing to grade", async () => {
  const store = memStore();
  store.m.liveBetsCache = { at: Infinity, values: [HEAD, ["none"]] };
  const r = await runGrader({ store, env: (k) => ({ BET_TRACKER_CSV_URL: "https://docs.google.com/spreadsheets/x" })[k], fetcher: async () => { throw new Error("should not fetch"); } });
  assert.equal(r.skipped, "nothing to grade");
});

// Real 12/3 finals: the 19 bets (Bets rows 897-915) graded from saved ESPN final box scores.
import { readFileSync } from "node:fs";
const NFL="401873096", CC="401910087", WM="401910086", UP="401910089";
const st=(ev,lg,player,pteam,pid,stat,side,line,unit,label)=>({ev,lg,kind:"stat",player,pteam,pid,stat,side,line,unit,label});
const LEGS = {
  897:[{ev:NFL,lg:"nfl",kind:"spread",team:"KC",line:-1,label:"Chiefs -1"}],
  898:[{ev:NFL,lg:"nfl",kind:"spread",team:"KC",line:-1,label:"Chiefs -1"}],
  899:[st(NFL,"nfl","Corum","LAR","4429096",["rushing.YDS"],"over",59.5,"rush yds","Blake Corum O59.5 rush yds"),
       st(NFL,"nfl","Kelce","KC","15847",["receiving.YDS"],"over",39.5,"rec yds","Travis Kelce O39.5 rec yds")],
  900:[{ev:"401892845",lg:"nhl",kind:"ml",team:"DET",label:"Red Wings ML"}],
  901:[{ev:NFL,lg:"nfl",kind:"ml",team:"KC",label:"Chiefs ML"},
       st(NFL,"nfl","Mahomes","KC","3139477",["passing.YDS"],"over",238.5,"pass yds","Patrick Mahomes O238.5 pass yds"),
       {ev:NFL,lg:"nfl",kind:"total",side:"over",line:43,label:"Over 43"}],
  902:[st(WM,"nba","Dybantsa","WSH","5142718",["nba.3PM"],"over",1.5,"3PM","AJ Dybantsa O1.5 threes")],
  903:[st(CC,"nba","Thomas","CLE","5041951",["nba.AST"],"under",1.5,"AST","Meleek Thomas U1.5 ast")],
  904:[st(NFL,"nfl","Daniels","LAR","4605951",["receiving.REC"],"over",1.5,"rec","CJ Daniels O1.5 rec")],
  905:[st(UP,"nba","Camara","POR","4431736",["nba.REB"],"under",4.5,"REB","Toumani Camara U4.5 reb")],
  906:[st(CC,"nba","Allen","CLE","4066328",["nba.REB"],"under",9.5,"REB","Jarrett Allen U9.5 reb")],
  907:[{ev:"401920696",lg:"ncaab",kind:"ml",team:"UVM",label:"Vermont ML"}],
  908:[],
  909:[st(NFL,"nfl","Corum","LAR","4429096",["receiving.REC"],"over",2.5,"rec","Blake Corum O2.5 rec")],
  910:[st(NFL,"nfl","Downs","KC","4688813",["receiving.LONG"],"over",24.5,"yd long","Josh Downs 25+ yd reception")],
  911:[st(NFL,"nfl","Allen","KC","4912218",["receiving.REC"],"under",1.5,"rec","Cyrus Allen U1.5 rec"),
       st(NFL,"nfl","Atwell","LAR","4360797",["receiving.REC"],"over",0.5,"rec","Tutu Atwell O0.5 rec"),
       st(NFL,"nfl","Mumpfield","LAR","4710855",["receiving.REC"],"under",3.5,"rec","Konata Mumpfield U3.5 rec")],
  912:[st(CC,"nba","Merrill","CLE","4066757",["nba.REB"],"over",2.5,"REB","Sam Merrill O2.5 reb")],
  913:[st(UP,"nba","Sensabaugh","UTAH","5105839",["nba.AST"],"over",2.5,"AST","Brice Sensabaugh O2.5 ast")],
  914:[st(NFL,"nfl","Smith","LAR","4386544",["receiving.REC"],"under",1.5,"rec","Xavier Smith U1.5 rec"),
       st(NFL,"nfl","Downs","KC","4688813",["receiving.REC"],"over",3.5,"rec","Josh Downs O3.5 rec"),
       st(NFL,"nfl","Williams","LAR","4430737",["rushing.YDS"],"under",39.5,"rush yds","Kyren Williams U39.5 rush yds")],
  915:[st(UP,"nba","Cissoko","POR","5081727",["nba.REB"],"over",3.5,"REB","Sidy Cissoko O3.5 reb")],
};
const LG = { "401873096": "nfl", "401892845": "nhl", "401910086": "nba", "401910087": "nba", "401910089": "nba", "401920696": "ncaab" };
const FINALS = Object.fromEntries(Object.entries(LG).map(([ev, lg]) =>
  [ev, extractGame(JSON.parse(readFileSync(new URL(`./fixtures/espn-${ev}-final.json`, import.meta.url), "utf8")), lg, ev, Date.parse("2026-12-04T09:00Z"))]));
const COUNTS = { 899: 2, 901: 3, 911: 3, 914: 3 };
const EXPECT = {
  897: "win", 898: "win", 899: "loss", 900: "loss", 901: "loss", 902: "loss", 903: "win", 904: "loss", 905: "loss", 906: "loss",
  907: "loss", 908: "ungradable", 909: "loss", 910: "win", 911: "loss", 912: "win", 913: "win", 914: "win", 915: "win",
};

test("12/3 finals: all 19 real bets grade as checked by hand against the box scores", () => {
  for (const ev of Object.keys(LG)) assert.equal(FINALS[ev].state, "post", ev);
  const got = Object.fromEntries(Object.entries(LEGS).map(([row, legs]) => [row, gradeBet({ legs, legCount: COUNTS[row] || 1 }, FINALS)]));
  assert.deepEqual(Object.fromEntries(Object.entries(got).map(([r, g]) => [r, g.result])), Object.fromEntries(Object.entries(EXPECT).map(([r, v]) => [r, v])));
  assert.equal(got[899].legsWon, 1);
  assert.equal(got[901].legsWon, 2);
  assert.equal(got[911].legsWon, 2);
  assert.equal(got[914].legsWon, 3);
  assert.equal(got[908].reason, "not tracked");
  assert.match(got[906].finalStats, /Allen 12 REB/);
  assert.match(got[910].finalStats, /Downs 27/);
  assert.match(got[900].finalStats, /COL 4-0 DET/);
  assert.match(got[897].finalStats, /KC 17-10 LAR/);
});
