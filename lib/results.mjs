// Results feed (Live Tracker v1.2): grades open bets once all their games are final, from the same ESPN box scores
// the live page uses. Morning ledger reads the feed (via an IMPORTDATA "Results" tab) instead of fetching ESPN itself.
// READ-ONLY toward the sheet: results live in Netlify Blobs ("liveResults"); this never writes to the Bet Tracker
// and never computes money (payouts, bonus bets and promo refunds stay with Claude).
import { ESPN_PATHS, evalLeg, findAthlete, isHalted, loadGame, loadPendingValues, parseLiveBets } from "./live.mjs";

export const RESULTS_KEY = "liveResults";
export const FINALS_KEY = "liveGameFinals";
export const CONFIRM_MS = 2 * 3600e3; // re-grade for 2h after the last game goes final (ESPN stat corrections)
const KEEP_DAYS = 30;
export const CSV_HEADER = ["betId", "sheetRow", "gameDate", "result", "legsWon", "legsTotal", "legResults", "finalStats", "gradedAt", "confirmed", "reason"];

/** "Kenneth Walker III" -> "Walker" (keeps capitalization; for the readable finalStats text). */
const shortName = (name) => String(name || "").trim().split(/\s+/).filter((w) => !/^(jr|sr|ii|iii|iv|v)\.?$/i.test(w)).pop() || "";
const fmt = (n) => (n == null ? "" : Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10));
/** ET calendar date (YYYY-MM-DD) of a time. */
export const etDate = (t) => new Date(t).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
/** Sheets date serial (46359) or a date string -> YYYY-MM-DD, else "". */
export function sheetDate(v) {
  const s = String(v ?? "").trim();
  if (/^\d{5}$/.test(s)) return new Date(Date.UTC(1899, 11, 30) + Number(s) * 86400e3).toISOString().slice(0, 10);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[0];
  const d = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return d ? `${d[3]}-${d[1].padStart(2, "0")}-${d[2].padStart(2, "0")}` : "";
}

/**
 * Final result of one leg: { label, final, result, reason, stat }. result: win | loss | push | void | ungradable.
 * NFL/CFB box scores only list players with a stat, so a missing row can't tell "played, 0" from "inactive":
 * that leg is ungradable rather than guessed.
 */
export function legResult(leg, game) {
  const label = leg.label || leg.player || leg.team || "";
  if (!game) return { label, final: null, result: "ungradable", reason: "no game data" };
  if (isHalted(game)) return { label, final: null, result: "ungradable", reason: "postponed" };
  const r = evalLeg(leg, game);
  const football = game.lg === "nfl" || game.lg === "cfb";
  if (leg.kind === "stat" && football && r.status !== "unclear" && !findAthlete(game, leg).athlete) {
    return { label, final: null, result: "ungradable", reason: "not in box score - 0 or inactive?" };
  }
  const map = { hit: "win", lost: "loss", push: "push", dnp: "void" };
  const result = map[r.status] || "ungradable";
  const reason = result !== "ungradable" ? "" : r.status === "unclear" ? "player match unclear" : r.status === "untracked" ? (r.text || "not tracked") : r.status;
  let stat = "";
  if (leg.kind === "stat") stat = result === "void" ? `${shortName(leg.player)} DNP` : `${shortName(r.athlete || leg.player)} ${fmt(r.s)} ${leg.unit || ""}`.trim();
  else if (leg.kind === "total") stat = `total ${fmt(r.s)}`;
  else if (game.teams?.length === 2) stat = `${game.teams[0].abbr} ${game.teams[0].score}-${game.teams[1].score} ${game.teams[1].abbr}`;
  return { label, final: r.s ?? null, result, reason, stat };
}

/** Grade a bet snapshot ({ legs, legCount }) whose games are all final. Returns the feed fields (no money). */
export function gradeBet(snap, games) {
  const legs = snap.legs || [];
  const legsTotal = Math.max(legs.length, Number(snap.legCount) || 0, 1);
  if (!legs.length) return { result: "ungradable", legsWon: 0, legsTotal, legResults: [], finalStats: "", reason: "not tracked" };
  const lr = legs.map((l) => legResult(l, games[String(l.ev)]));
  const legsWon = lr.filter((x) => x.result === "win").length;
  const finalStats = [...new Set(lr.map((x) => x.stat).filter(Boolean))].join("; ");
  const legResults = lr.map(({ label, final, result }) => ({ label, final, result }));
  const out = (result, reason = "") => ({ result, legsWon, legsTotal, legResults, finalStats, reason });
  const missing = legsTotal - legs.length;
  if (lr.some((x) => x.result === "loss")) return out("loss"); // safe whatever an untracked/ungradable leg did
  if (missing > 0) return out("ungradable", `${missing} leg${missing > 1 ? "s" : ""} not tracked`);
  const bad = lr.find((x) => x.result === "ungradable");
  if (bad) return out("ungradable", bad.reason);
  if (lr.length === 1) {
    const one = lr[0].result;
    return out(one, one === "void" ? "DNP" : one === "push" ? "push" : "");
  }
  const dropped = lr.filter((x) => x.result === "push" || x.result === "void");
  if (dropped.length === lr.length) return out(dropped.some((x) => x.result === "push") ? "push" : "void", "all legs push/void - check book");
  if (dropped.length) return out("win", `${dropped.some((x) => x.result === "push") ? "push" : "void"} leg - check book`);
  return out("win");
}

/** What the grader keeps per bet, so it can re-grade after the bet settles and drops out of Pending. */
const snapOf = (b) => ({ id: b.id, sheetRow: b.sheetRow, legs: b.legs, legCount: b.legCount, gameDate: sheetDate(b.gameDate), away: b.away, home: b.home, legsError: !!b.legsError });

const sameTeam = (g, name) => {
  const n = String(name || "").toLowerCase();
  return !!n && g.teams.some((t) => [t.name, t.short, t.location].some((x) => x && x.toLowerCase() === n));
};

/**
 * One grader run. Fetches only games that matter: live, starting within 10 min, unknown, or final within the
 * 2-hour correction window. Returns a summary for the function log.
 */
export async function runGrader({ store, env, now = Date.now(), fetcher = fetch, log = console.log }) {
  let parsed;
  try {
    parsed = parseLiveBets((await loadPendingValues(store, env, now)).values);
  } catch (e) {
    return { error: `Pending: ${e.message}` };
  }
  const results = (await store.get(RESULTS_KEY, { type: "json" }).catch(() => null)) || {};
  const finals = (await store.get(FINALS_KEY, { type: "json" }).catch(() => null)) || {};
  const snaps = new Map();
  for (const b of parsed.bets) if (!results[b.id]?.confirmed) snaps.set(b.id, snapOf(b));
  for (const [id, r] of Object.entries(results)) if (!r.confirmed && r.snap && !snaps.has(id)) snaps.set(id, r.snap);
  if (!snaps.size) return { skipped: "nothing to grade" };

  const wanted = new Map();
  for (const s of snaps.values()) for (const l of s.legs || []) if (l.ev && ESPN_PATHS[l.lg]) wanted.set(String(l.ev), l.lg);
  const games = {};
  let fetched = 0;
  await Promise.all([...wanted].map(async ([ev, lg]) => {
    const cached = await store.get(`liveGame/${ev}`, { type: "json" }).catch(() => null);
    const startsIn = cached ? Date.parse(cached.start) - now : 0;
    const settled = cached?.state === "post" && finals[ev] && now - finals[ev] > CONFIRM_MS + 15 * 60e3;
    if (cached && ((cached.state === "pre" && startsIn > 10 * 60e3) || settled)) { games[ev] = cached; return; }
    try {
      games[ev] = await loadGame(store, lg, ev, now, fetcher);
      fetched++;
    } catch (e) {
      if (cached) games[ev] = cached;
      log(`grader: ESPN ${lg} ${ev}: ${e.message}`);
    }
    if (games[ev]?.state === "post" && !finals[ev]) finals[ev] = now;
  }));

  const today = etDate(now);
  let graded = 0, confirmedNow = 0;
  for (const [id, s] of snaps) {
    const prev = results[id];
    let row;
    if (!(s.legs || []).length) {
      // Not tracked: report it once its game is over (matched by the pick's teams, else the sheet's game date has passed).
      const g = Object.values(games).find((x) => sameTeam(x, s.away) && sameTeam(x, s.home));
      if (!(g ? g.state === "post" : s.gameDate && s.gameDate < today)) continue;
      row = { ...gradeBet(s, games), reason: s.legsError ? "not tracked (bad leg data)" : "not tracked", gameDate: g ? etDate(g.start) : s.gameDate, confirmed: true };
    } else {
      const legGames = s.legs.map((l) => games[String(l.ev)]);
      if (legGames.some((g) => !g || g.state !== "post")) continue;
      const lastFinal = Math.max(...s.legs.map((l) => finals[String(l.ev)] || now));
      const dates = legGames.map((g) => (g.start ? etDate(g.start) : "")).filter(Boolean).sort();
      row = { ...gradeBet(s, games), gameDate: dates.at(-1) || s.gameDate, confirmed: now - lastFinal >= CONFIRM_MS, lastFinalAt: new Date(lastFinal).toISOString() };
    }
    results[id] = { betId: id, sheetRow: s.sheetRow, ...row, gradedAt: new Date(now).toISOString(), snap: s };
    graded++;
    if (row.confirmed && !prev?.confirmed) confirmedNow++;
  }
  // Keep 30 days of results, 3 days of final-seen times.
  const cutoff = etDate(now - KEEP_DAYS * 86400e3);
  for (const [id, r] of Object.entries(results)) if (r.gameDate && r.gameDate < cutoff) delete results[id];
  for (const [ev, t] of Object.entries(finals)) if (now - t > 3 * 86400e3) delete finals[ev];
  await store.setJSON(RESULTS_KEY, results);
  await store.setJSON(FINALS_KEY, finals);
  return { open: parsed.bets.length, candidates: snaps.size, gamesFetched: fetched, graded, confirmedNow };
}

/** Stored results -> feed rows (no internal fields), filtered to gameDate >= since (default: last 7 days). */
export function feedRows(results, { since = "", now = Date.now() } = {}) {
  const from = /^\d{4}-\d{2}-\d{2}$/.test(since) ? since : etDate(now - 7 * 86400e3);
  return Object.values(results || {})
    .filter((r) => (r.gameDate || "9999") >= from)
    .sort((a, b) => (a.gameDate || "").localeCompare(b.gameDate || "") || Number(a.sheetRow) - Number(b.sheetRow))
    .map((r) => ({
      betId: r.betId, sheetRow: r.sheetRow, gameDate: r.gameDate || "", result: r.result, legsWon: r.legsWon, legsTotal: r.legsTotal,
      legResults: r.legResults || [], finalStats: r.finalStats || "", gradedAt: r.gradedAt, confirmed: !!r.confirmed, reason: r.reason || "",
    }));
}

const csvCell = (v) => {
  const s = typeof v === "string" ? v : Array.isArray(v) || (v && typeof v === "object") ? JSON.stringify(v) : String(v ?? "");
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const resultsToCsv = (rows) => [CSV_HEADER.join(","), ...rows.map((r) => CSV_HEADER.map((k) => csvCell(r[k])).join(","))].join("\n") + "\n";

