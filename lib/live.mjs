// Live Tracker: open bets from the Bet Tracker's Pending tab + ESPN box scores -> per-leg progress, status and
// projection. READ-ONLY: it reads the published Pending CSV (or the read-only Sheets GET) and public ESPN JSON.
// It never writes to the sheet, places bets, signs in to books or calls the Odds API.
import { fetchCsvValues, fetchSheetValues, sheetCreds } from "./bets.mjs";

export const ESPN_PATHS = {
  nfl: "football/nfl",
  cfb: "football/college-football",
  nba: "basketball/nba",
  ncaab: "basketball/mens-college-basketball",
  nhl: "hockey/nhl",
  mlb: "baseball/mlb",
};
const BETS_CACHE_MS = 60e3;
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
/** A bet whose game is on a later ET day than today (from the sheet's gameDate). Not shown or fetched yet. */
export const isLaterBet = (b, now = Date.now()) => { const d = sheetDate(b.gameDate); return !!d && d > etDate(now); };
export const GAME_CACHE_MS = 20e3;
// NBA/NCAAB: no projection until the player has this many minutes (per-minute rates are too noisy before that).
export const EARLY_MIN = 12;

// ---------- clock math per league ----------
const CLOCK = {
  nba: { periods: 4, plen: 12 * 60, ot: 5 * 60 },
  ncaab: { periods: 2, plen: 20 * 60, ot: 5 * 60 },
  nfl: { periods: 4, plen: 15 * 60, ot: 10 * 60 },
  cfb: { periods: 4, plen: 15 * 60, ot: 0 },
  nhl: { periods: 3, plen: 20 * 60, ot: 5 * 60 },
};
const clockSec = (s) => {
  const m = String(s ?? "").match(/^(\d+):(\d+(?:\.\d+)?)$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
};

/** Seconds of game time played and regulation length (seconds) for clock sports; null for MLB. */
export function gameElapsed(g) {
  const c = CLOCK[g.lg];
  if (!c) return null;
  const reg = c.periods * c.plen;
  if (g.state === "pre") return { elapsed: 0, reg, total: reg, remainInPeriod: c.plen };
  if (g.state === "post") return { elapsed: Math.max(reg, g.otElapsed || reg), reg, total: Math.max(reg, g.otElapsed || reg), remainInPeriod: 0 };
  const p = Math.max(1, g.period || 1);
  const left = Math.max(0, g.clockSec ?? 0);
  if (p <= c.periods) return { elapsed: (p - 1) * c.plen + (c.plen - left), reg, total: reg, remainInPeriod: left };
  const otLen = c.ot || c.plen;
  const elapsed = reg + (p - c.periods - 1) * otLen + (otLen - left);
  return { elapsed, reg, total: elapsed + left, remainInPeriod: left };
}

/** Share of the game played, 0..1 (overtime counts as no extra time). MLB: outs played out of 54. */
export function gameFraction(g) {
  if (g.state === "pre") return 0;
  if (g.state === "post") return 1;
  if (g.lg === "mlb") return Math.min(1, (g.outs ?? 0) / 54);
  const e = gameElapsed(g);
  return e ? Math.min(1, e.elapsed / e.reg) : 0;
}

// ---------- ESPN summary -> compact game ----------
const num = (v) => {
  if (v == null || v === "" || v === "--") return 0;
  const s = String(v);
  if (/^\d+:\d+/.test(s)) return +(clockSec(s) / 60).toFixed(2); // TOI "12:34" -> minutes
  const m = s.match(/^-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : 0;
};
const madeOf = (v) => num(String(v ?? "").split(/[-/]/)[0]); // "3-7" -> 3, "1/2" -> 1

/** MLB outs played from the status detail ("Top 5th", "Mid 5th", "Bot 5th", "End 5th") plus current outs. */
function mlbOuts(status, situation) {
  const inning = status?.period || 1;
  const d = String(status?.type?.detail || status?.type?.shortDetail || "");
  const outs = Number(situation?.outs) || 0;
  if (/^end/i.test(d)) return inning * 6;
  if (/^mid/i.test(d)) return (inning - 1) * 6 + 3;
  if (/^bot/i.test(d)) return (inning - 1) * 6 + 3 + outs;
  return (inning - 1) * 6 + outs;
}

/** Normalize a plays list (NBA/NHL/MLB plays[] or NFL/CFB drives) to compact rows. */
function compactPlays(summary) {
  let plays = summary.plays;
  if (!Array.isArray(plays)) {
    const d = summary.drives || {};
    plays = [...(d.previous || []).flatMap((x) => x.plays || []), ...((d.current && !(d.previous || []).some((x) => x.id === d.current.id)) ? d.current.plays || [] : [])];
  }
  return (plays || []).map((p) => ({
    period: p.period?.number ?? 0,
    clock: p.clock?.displayValue || "",
    text: String(p.text || p.shortText || "").replace(/\s+/g, " ").trim(),
    team: p.team?.id || "",
    ids: (p.participants || []).map((x) => String(x.athlete?.id || "")).filter(Boolean),
    type: p.type?.text || "",
    scoring: !!p.scoringPlay,
    value: p.scoreValue ?? 0,
  }));
}

/** NBA/NCAAB per-player stats by period from plays: { athleteId: { [period]: { PTS, REB, AST, 3PM } } }. */
function basketballByPeriod(plays) {
  const out = {};
  const add = (id, per, k, v) => {
    if (!id) return;
    const a = (out[id] ||= {});
    const p = (a[per] ||= { PTS: 0, REB: 0, AST: 0, "3PM": 0 });
    p[k] += v;
  };
  for (const p of plays) {
    if (p.scoring && p.value > 0) {
      add(p.ids[0], p.period, "PTS", p.value);
      if (p.value === 3) add(p.ids[0], p.period, "3PM", 1);
      if (p.ids[1] && /assist/i.test(p.text)) add(p.ids[1], p.period, "AST", 1);
    } else if (/rebound/i.test(p.type) && p.ids[0]) add(p.ids[0], p.period, "REB", 1);
  }
  return out;
}

/** ESPN summary JSON -> compact game used by everything else (small enough to cache in Blobs). */
export function extractGame(summary, lg, ev, now = Date.now()) {
  const comp = summary?.header?.competitions?.[0] || {};
  const st = comp.status || {};
  const teams = (comp.competitors || []).map((t) => ({
    id: String(t.id || t.team?.id || ""),
    abbr: t.team?.abbreviation || "",
    name: t.team?.displayName || "",
    short: t.team?.shortDisplayName || t.team?.name || "",
    location: t.team?.location || "",
    home: t.homeAway === "home",
    score: Number(t.score) || 0,
  })).sort((a, b) => Number(a.home) - Number(b.home)); // away first
  const athletes = {};
  for (const tp of summary?.boxscore?.players || []) {
    const teamAbbr = tp.team?.abbreviation || "";
    const teamId = String(tp.team?.id || "");
    for (const g of tp.statistics || []) {
      const group = g.name || lg;
      const labels = g.labels || [];
      for (const a of g.athletes || []) {
        const id = String(a.athlete?.id || "");
        if (!id) continue;
        const rec = (athletes[id] ||= {
          id, name: a.athlete?.displayName || "", short: a.athlete?.shortName || "", teamAbbr, teamId,
          dnp: false, reason: "", stats: {},
        });
        if (a.didNotPlay) { rec.dnp = true; rec.reason = a.reason || ""; }
        (a.stats || []).forEach((v, i) => { if (labels[i]) rec.stats[`${group}.${labels[i]}`] = v; });
      }
    }
  }
  const plays = compactPlays(summary || {});
  const state = st.type?.state || "pre";
  const g = {
    ev: String(ev), lg, state,
    statusName: st.type?.name || "",
    detail: st.type?.detail || "",
    shortDetail: st.type?.shortDetail || "",
    period: st.period || 0,
    clock: st.displayClock || "",
    clockSec: clockSec(st.displayClock),
    start: comp.date || "",
    teams,
    athletes,
    byPeriod: lg === "nba" || lg === "ncaab" ? basketballByPeriod(plays) : null,
    plays: plays.slice(-80),
    fetchedAt: now,
  };
  if (lg === "mlb") g.outs = mlbOuts(st, summary?.situation);
  if (state === "post" && CLOCK[lg]) {
    const c = CLOCK[lg];
    g.otElapsed = c.periods * c.plen + Math.max(0, (g.period || c.periods) - c.periods) * (c.ot || c.plen);
  }
  return g;
}

export const isHalted = (g) => /POSTPONED|SUSPENDED|CANCELED|CANCELLED|DELAYED|FORFEIT/i.test(g?.statusName || "");

// ---------- player + stat lookup ----------
const SUFFIX = /^(jr|sr|ii|iii|iv|v)$/;
const words = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
export const lastName = (s) => { const w = words(s).filter((x) => !SUFFIX.test(x)); return w[w.length - 1] || ""; };
const TEAM_ALIAS = { UTA: "UTAH", WAS: "WSH", GSW: "GS", NYK: "NY", SAS: "SA", NOP: "NO", PHO: "PHX", LV: "LV", LVR: "LV", JAC: "JAX", LA: "LAR", NJD: "NJ", TBL: "TB", SJS: "SJ", LAK: "LA" };
const teamEq = (a, b) => {
  const x = String(a || "").toUpperCase(), y = String(b || "").toUpperCase();
  return !!x && !!y && (x === y || TEAM_ALIAS[x] === y || TEAM_ALIAS[y] === x);
};

/** Find a leg's player in the box score: { athlete } | { ambiguous: true } | { missing: true }. pid first, then last name + team. */
export function findAthlete(game, leg) {
  if (leg.pid && game.athletes[String(leg.pid)]) return { athlete: game.athletes[String(leg.pid)] };
  const all = Object.values(game.athletes);
  const full = words(leg.player).filter((x) => !SUFFIX.test(x)).join(" ");
  const ln = lastName(leg.player);
  const onTeam = (a) => !leg.pteam || teamEq(a.teamAbbr, leg.pteam);
  let hits = all.filter((a) => onTeam(a) && lastName(a.name) === ln);
  if (hits.length > 1 && full.includes(" ")) {
    const exact = hits.filter((a) => words(a.name).filter((x) => !SUFFIX.test(x)).join(" ") === full);
    if (exact.length) hits = exact;
  }
  if (hits.length === 1) return { athlete: hits[0] };
  if (hits.length > 1) return { ambiguous: true };
  return { missing: true };
}

/** Value of one stat key ("<group>.<LABEL>") for an athlete. Looked up by label, never by position. */
const FOOTBALL_GROUPS = new Set(["passing", "rushing", "receiving", "fumbles", "defensive", "interceptions", "kickReturns", "puntReturns", "kicking", "punting"]);
export function statValue(a, key) {
  const [group, label] = String(key).split(".");
  // 3PM comes from "3PT" ("3-7" = 3 made). NHL: ESPN's "SOG" column is empty (all 0); shots on goal are in "S".
  const want = label === "3PM" ? "3PT" : group === "nhl" && label === "SOG" ? "S" : label;
  const read = (k) => (label === "3PM" ? madeOf(a.stats[k]) : num(a.stats[k]));
  if (`${group}.${want}` in a.stats) return read(`${group}.${want}`);
  const k = Object.keys(a.stats).find((x) => x.endsWith(`.${want}`) && (group === "nba" || group === "nhl" || group === "ncaab" || x.startsWith(`${group}.`)));
  if (k) return read(k);
  // Football keys name their group (rushing.YDS): a player missing from that group has 0 there (e.g. a QB with no carries
  // yet). Never fall back to another group's column, or rushing yards would read his passing yards (Cousins, 12/21).
  if (FOOTBALL_GROUPS.has(group)) return 0;
  // NHL goalies' saves etc. only exist in one group; any group with the label will do
  const any = Object.keys(a.stats).find((x) => x.endsWith(`.${want}`));
  return any ? read(any) : 0;
}

const pick = (a, labels) => {
  for (const l of labels) {
    const k = Object.keys(a.stats).find((x) => x.endsWith(`.${l}`));
    if (k) return a.stats[k];
  }
  return undefined;
};

// ---------- projection ----------
/** Projected final stat for a player leg. Returns { p, early, context }. */
export function projectStat(game, a, s) {
  if (game.state === "post") return { p: s, context: "final" };
  if (game.state === "pre") return { p: null, context: "pregame" };
  const lg = game.lg;
  if (lg === "nba" || lg === "ncaab") {
    const pm = num(pick(a, ["MIN"]));
    const pf = num(pick(a, ["PF"]));
    const context = `${Math.round(pm)} min · ${pf} PF`;
    if (pm < EARLY_MIN) return { p: null, early: true, context };
    const e = gameElapsed(game);
    const elapsedMin = Math.max(pm, e.elapsed / 60, 1);
    const len = e.total / 60;
    let expMin = Math.min((pm / elapsedMin) * len, lg === "nba" ? 42 : 38);
    const lastReg = CLOCK[lg].periods;
    if (pf >= 5 || (pf >= 4 && (game.period || 1) < lastReg)) expMin *= 0.85;
    expMin = Math.max(expMin, pm);
    return { p: s + (s / pm) * (expMin - pm), context };
  }
  const frac = gameFraction(game);
  const context = lg === "mlb" ? game.shortDetail || game.detail : `${periodName(game)} ${game.clock}`.trim();
  if (frac < 0.1) return { p: null, early: true, context };
  if (frac >= 1) return { p: s, context };
  return { p: s / frac, context };
}

export function periodName(g) {
  const p = g.period || 0;
  if (g.lg === "ncaab") return p <= 2 ? `H${p}` : `OT${p - 2 > 1 ? p - 2 : ""}`;
  const reg = CLOCK[g.lg]?.periods || 9;
  if (p > reg) return `OT${p - reg > 1 ? p - reg : ""}`;
  return g.lg === "nhl" ? `P${p}` : g.lg === "mlb" ? `Inn ${p}` : `Q${p}`;
}

// ---------- status ----------
export const STATUS = {
  close: { label: "close", color: "orange", rank: 0 },
  behind: { label: "behind", color: "gray", rank: 1 },
  needsone: { label: "needs one", color: "gray", rank: 1 },
  early: { label: "early", color: "gray", rank: 2 },
  onpace: { label: "on pace", color: "green", rank: 3 },
  pregame: { label: "pregame", color: "gray", rank: 4 },
  untracked: { label: "not tracked", color: "gray", rank: 5 },
  unclear: { label: "player match unclear", color: "gray", rank: 5 },
  halted: { label: "halted", color: "gray", rank: 5 },
  checkbook: { label: "check book", color: "orange", rank: 6 },
  hit: { label: "hit", color: "green", rank: 6 },
  push: { label: "push", color: "gray", rank: 7 },
  dnp: { label: "DNP — likely void", color: "gray", rank: 7 },
  lost: { label: "lost", color: "gray", rank: 8 },
};

/** Over/Under status from current s, line L, projection p (null = no projection yet), and whether the game is final. */
export function ouStatus(side, s, L, p, final) {
  const isOver = String(side).toLowerCase() !== "under";
  if (isOver) {
    if (s > L) return "hit";
    if (final) return s === L ? "push" : "lost";
    if (p == null) return "early";
    if (p >= L + 0.5) return "onpace";
    if (p >= L - 1) return "close";
    return "behind";
  }
  if (s > L) return "lost";
  if (final) return s === L ? "push" : "hit";
  if (L - s <= 1 || (p != null && p > L - 0.5)) return "close";
  return "onpace";
}

const fmt = (n) => (n == null ? "" : Number.isInteger(n) ? String(n) : n.toFixed(1));
const signed = (n) => (n > 0 ? `+${fmt(n)}` : fmt(n));

function findTeam(game, name) {
  const n = words(name).join(" ");
  if (!n) return null;
  return game.teams.find((t) => teamEq(t.abbr, name) || [t.name, t.short, t.location].some((x) => words(x).join(" ") === n))
    || game.teams.find((t) => words(t.name).join(" ").includes(n) || n.includes(words(t.name).join(" ")))
    || null;
}

const SIDE_CLOSE = { nba: 3, ncaab: 3, nfl: 3, cfb: 3, nhl: 1, mlb: 1 };

/** Legs on a "longest" stat (LONG), e.g. a 25+ yard reception. */
export const isMaxStat = (leg) => (leg.stat || []).some((k) => /\.LONG$/i.test(k));

/** Evaluate one leg against its game. Returns a plain object for the JSON output. */
export function evalLeg(leg, game) {
  const base = {
    label: leg.label || leg.player || leg.team || "", kind: leg.kind, ev: String(leg.ev || ""), lg: leg.lg,
    side: leg.side || "", line: leg.line ?? null, unit: leg.unit || "", player: leg.player || "", team: leg.team || "",
  };
  if (!game) return { ...base, status: "untracked", text: "no game data" };
  const final = game.state === "post";
  if (isHalted(game)) return { ...base, status: "halted", text: game.detail || "halted" };

  if (leg.kind === "stat") {
    if (game.state === "pre") return { ...base, status: "pregame", s: 0, text: "pregame" };
    const found = findAthlete(game, leg);
    if (found.ambiguous) return { ...base, status: "unclear", text: "player match unclear" };
    const footballish = game.lg === "nfl" || game.lg === "cfb";
    if (found.missing && !footballish) return { ...base, status: "dnp", text: "DNP — likely void" };
    const a = found.athlete;
    if (a?.dnp) return { ...base, status: "dnp", text: `DNP — likely void${a.reason ? ` (${a.reason.toLowerCase()})` : ""}`, pid: a.id };
    // NFL/CFB box scores only list players who recorded a stat: no row means 0 so far.
    const s = a ? (leg.stat || []).reduce((t, k) => t + statValue(a, k), 0) : 0;
    const proj = a ? projectStat(game, a, s) : { p: footballish ? (gameFraction(game) >= 0.1 ? 0 : null) : null, context: `${periodName(game)} ${game.clock}` };
    const L = Number(leg.line);
    if (isMaxStat(leg)) {
      // "Longest" stats (25+ yd catch = receiving.LONG over 24.5) don't add up over a game: one play does it or it
      // doesn't. No pace projection; hit once s > L, lost at final, otherwise still alive.
      const under = String(leg.side).toLowerCase() === "under";
      const status = s > L ? (under ? "lost" : "hit") : final ? (under ? "hit" : "lost") : under ? "onpace" : "needsone";
      const need = Number.isInteger(L) ? L + 1 : Math.ceil(L);
      const text = status === "hit" && !under ? `hit · ${fmt(s)}-yd catch` : status === "lost" && under ? `lost · ${fmt(s)}-yd catch`
        : `longest ${fmt(s)} · ${under ? `no ${need}+ yet` : `needs a ${need}+`}`;
      return {
        ...base, status, s, p: null, max: true, context: final ? "final" : `${periodName(game)} ${game.clock}`.trim(), text,
        pid: a?.id || "", athlete: a ? a.name : leg.player, detail: a ? legDetail(game, a, leg) : null,
      };
    }
    let p = proj.p == null ? null : final ? s : Math.max(s, proj.p);
    const status = ouStatus(leg.side, s, L, p, final);
    const text = status === "hit" && String(leg.side).toLowerCase() !== "under" ? `hit · ${fmt(s)} ${leg.unit || ""}`.trim()
      : status === "lost" && String(leg.side).toLowerCase() === "under" ? `lost · ${fmt(s)} > ${fmt(L)}`
      : proj.early ? "early" : p == null ? "" : `proj ${fmt(Math.round(p * 10) / 10)}`;
    return {
      ...base, status, s, p: p == null ? null : Math.round(p * 10) / 10, early: !!proj.early, context: proj.context, text,
      pid: a?.id || "", athlete: a ? a.name : leg.player,
      detail: a ? legDetail(game, a, leg) : null,
    };
  }

  const [away, home] = game.teams;
  if (!away || !home) return { ...base, status: "untracked", text: "no score" };
  if (leg.kind === "total") {
    if (game.state === "pre") return { ...base, status: "pregame", s: 0, text: "pregame" };
    const sum = away.score + home.score;
    const frac = gameFraction(game);
    const p = final ? sum : frac >= 0.1 ? Math.max(sum, sum / frac) : null;
    const status = ouStatus(leg.side, sum, Number(leg.line), p, final);
    return { ...base, status, s: sum, p: p == null ? null : Math.round(p * 10) / 10, early: p == null && !final, context: `${periodName(game)} ${game.clock}`.trim(), text: p == null ? "early" : final ? `final ${sum}` : `pace ${fmt(Math.round(p))}` };
  }
  const t = findTeam(game, leg.team);
  if (!t) return { ...base, status: "untracked", text: `team "${leg.team}" not in game` };
  const opp = t === away ? home : away;
  const margin = t.score - opp.score;
  if (game.state === "pre") return { ...base, status: "pregame", text: "pregame", teamAbbr: t.abbr };
  const close = SIDE_CLOSE[game.lg] ?? 3;
  base.context = final ? "final" : `${periodName(game)} ${game.clock}`.trim();
  if (leg.kind === "ml") {
    const status = final ? (margin > 0 ? "hit" : margin < 0 ? "lost" : "push") : margin > 0 ? "onpace" : margin >= -close ? "close" : "behind";
    const text = margin > 0 ? `${final ? "won" : "leading"} by ${margin}` : margin < 0 ? `${final ? "lost" : "trails"} by ${-margin}` : "tied";
    return { ...base, status, s: margin, text, teamAbbr: t.abbr };
  }
  // spread
  const cover = margin + Number(leg.line);
  const status = final ? (cover > 0 ? "hit" : cover < 0 ? "lost" : "push") : cover > 0 ? "onpace" : cover >= -close ? "close" : "behind";
  const text = cover > 0 ? `covering by ${fmt(cover)}` : cover < 0 ? `needs ${fmt(-cover)}` : "on the number";
  return { ...base, status, s: margin, text, teamAbbr: t.abbr };
}

/** Would this leg win if the game ended right now? true / false / null (push or unknown). */
export function winsNow(l) {
  if (["hit"].includes(l.status)) return true;
  if (["lost"].includes(l.status)) return false;
  if (["dnp", "push"].includes(l.status)) return null;
  if (["pregame", "untracked", "unclear", "halted"].includes(l.status)) return undefined;
  if (l.kind === "stat" || l.kind === "total") {
    const L = Number(l.line);
    const under = String(l.side).toLowerCase() === "under";
    if (l.s === L) return null;
    return under ? l.s < L : l.s > L;
  }
  if (l.kind === "ml") return l.s > 0 ? true : l.s < 0 ? false : null;
  if (l.kind === "spread") { const c = l.s + Number(l.line); return c > 0 ? true : c < 0 ? false : null; }
  return undefined;
}

/** Minutes, fouls, per-36, by-period and recent plays for the Detail screen. */
function legDetail(game, a, leg) {
  const d = {};
  if (game.lg === "nba" || game.lg === "ncaab") {
    const min = num(pick(a, ["MIN"]));
    d.minutes = min;
    d.fouls = num(pick(a, ["PF"]));
    const s = (leg.stat || []).reduce((t, k) => t + statValue(a, k), 0);
    d.per36 = min > 0 ? Math.round((s / min) * 36 * 10) / 10 : null;
    const bp = game.byPeriod?.[a.id];
    if (bp) {
      const labels = (leg.stat || []).map((k) => k.split(".")[1]);
      const maxP = Math.max(game.period || 0, ...Object.keys(bp).map(Number));
      d.byPeriod = Array.from({ length: Math.max(maxP, 0) }, (_, i) => {
        const per = bp[i + 1] || {};
        return { period: i + 1, v: labels.reduce((t, l) => t + (per[l] || 0), 0) };
      });
    }
  } else if (game.lg === "nfl" || game.lg === "cfb") {
    const tg = pick(a, ["TGTS"]), car = pick(a, ["CAR"]);
    if (tg != null) d.targets = num(tg);
    if (car != null) d.carries = num(car);
  } else if (game.lg === "nhl") {
    const toi = pick(a, ["TOI"]);
    if (toi != null) d.toi = toi;
  }
  const ln = lastName(a.name);
  d.recent = game.plays
    .filter((p) => p.ids.includes(a.id) || (ln && words(p.text).includes(ln)))
    .slice(-5).reverse()
    .map((p) => ({ when: `${periodName({ ...game, period: p.period })} ${p.clock}`.trim(), text: p.text.slice(0, 160) }));
  return d;
}

// ---------- Pending rows -> bets ----------
const money = (v) => Number(String(v ?? "").replace(/[$,]/g, "")) || 0;

/** Promo tag from the pick text: Safety Net, Second Chance, Bet Reset (+ "loss → $X bonus"). */
export function promoTag(pickText) {
  const t = String(pickText || "");
  const kind = /safety net/i.test(t) ? "Safety Net" : /second chance/i.test(t) ? "Second Chance" : /bet reset/i.test(t) ? "Bet Reset" : "";
  // Only when this bet is covered ("… if it loses"), not when it was paid for with an earlier promo's refund.
  if (!kind || !/if it loses/i.test(t)) return null;
  const m = t.match(/\(\$(\d+(?:\.\d+)?)\s+(?:back|bonus)/i);
  return { kind, text: m ? `${kind} · loss → $${m[1]} bonus` : kind, refund: m ? Number(m[1]) : null };
}

/** "Blake Corum Over 59.5 rush yds + … (Kansas City Chiefs @ Los Angeles Rams) — …" -> short pick + matchup. */
export function splitPick(pickText) {
  const t = String(pickText || "");
  const head = t.split(/\s+—\s+/)[0];
  const m = head.match(/^(.*?)\s*\(([^()]+?)\s+@\s+([^()]+?)\)\s*$/);
  return m ? { short: m[1].trim(), away: m[2].trim(), home: m[3].trim() } : { short: head.trim(), away: "", home: "" };
}

/**
 * Pending values (header first) -> { bets, badRows, none }. Columns by header name. espnLegs (V) is parsed as JSON;
 * bad JSON -> not tracked + the row number in badRows.
 */
export function parseLiveBets(values) {
  if (!values?.length) return { bets: [], badRows: [], none: true };
  const head = values[0].map((h) => String(h).trim());
  const c = Object.fromEntries(["sheetRow", "id", "book", "sport", "betType", "pick", "odds", "stake", "potentialPayout", "legs", "status", "loggedAt", "fairOdds", "evPct", "closeFair", "clvPct", "funding", "gameKey", "pairId", "espnLegs", "gameDate"].map((k) => [k, head.indexOf(k)]));
  const get = (r, k) => (c[k] >= 0 ? String(r[c[k]] ?? "").trim() : "");
  const rows = values.slice(1).filter((r) => r.some((x) => String(x ?? "").trim() !== ""));
  if (!rows.length || /^none$/i.test(String(rows[0][0] ?? "").trim())) return { bets: [], badRows: [], none: true };
  const bets = [], badRows = [];
  for (const r of rows) {
    const status = get(r, "status").toLowerCase();
    if (status && status !== "pending") continue;
    let legs = [], legsError = false;
    const raw = get(r, "espnLegs");
    if (raw) {
      try {
        const j = JSON.parse(raw);
        legs = Array.isArray(j) ? j.filter((l) => l && typeof l === "object") : [];
        if (!Array.isArray(j)) throw new Error("not an array");
      } catch {
        legs = []; legsError = true; badRows.push(get(r, "sheetRow") || "?");
      }
    }
    const pickText = get(r, "pick");
    bets.push({
      id: get(r, "id"), sheetRow: get(r, "sheetRow"), book: get(r, "book"), sport: get(r, "sport"), betType: get(r, "betType"),
      pick: pickText, ...splitPick(pickText), odds: Number(get(r, "odds")) || 0, stake: money(get(r, "stake")),
      payout: money(get(r, "potentialPayout")), legCount: Number(get(r, "legs")) || 1, loggedAt: get(r, "loggedAt"), gameDate: get(r, "gameDate"),
      fair: get(r, "fairOdds"), evPct: get(r, "evPct"), closeFair: get(r, "closeFair"), clvPct: get(r, "clvPct"),
      bonus: get(r, "funding").toLowerCase() === "bonus", gameKey: get(r, "gameKey"), pairId: get(r, "pairId"),
      legs, legsError, promo: promoTag(pickText),
    });
  }
  return { bets, badRows };
}

// ---------- the board ----------
const isSettled = (st) => ["hit", "lost", "push"].includes(st);

/** Evaluate one bet. games: { [ev]: compact game }. */
// ---------- display status, pace and sort keys (12/21 UI spec; internal statuses above stay as they are) ----------
/** Internal status -> what the page shows: STRONG / WATCH / DANGER / TOO EARLY / PENDING / HIT / LOST / PUSH / VOID / … */
export const DISPLAY = {
  onpace: "strong", close: "watch", behind: "danger", needsone: "danger", early: "early", pregame: "pending",
  hit: "hit", lost: "lost", push: "push", dnp: "void", checkbook: "checkbook", untracked: "untracked", unclear: "untracked", halted: "pending",
};
export const dispOf = (status) => DISPLAY[status] || status;
// lower = closer to losing (for the "Biggest risk" sort); settled bets go last
const TIER = { danger: 0, watch: 1, early: 2, pending: 2, checkbook: 2, untracked: 3, strong: 4, hit: 5, push: 8, void: 8, lost: 9 };

/** How many more a stat leg needs (overs) or can still afford (unders), from current s and line L. */
export function needMore(side, s, L) {
  if (s == null || L == null) return null;
  return String(side).toLowerCase() === "under" ? Math.max(0, Math.ceil(L) - 1 - s) : Math.max(0, Math.floor(L) + 1 - s);
}
/** Per-leg sort numbers: gapN (projection vs line, + good) and needN (distance still to go), both scaled to the line. */
function legKeys(l, game) {
  const under = String(l.side).toLowerCase() === "under";
  const frac = game ? (game.state === "post" ? 1 : game.state === "pre" ? 0 : gameFraction(game)) : 0;
  if (l.kind === "stat" || l.kind === "total") {
    const L = Number(l.line), scale = Math.max(Math.abs(L), 1);
    const p = l.p ?? l.s ?? 0;
    const gapN = (under ? L - p : p - L) / scale;
    const needN = under ? 1 - frac : (needMore(l.side, l.s ?? 0, L) ?? 0) / scale;
    return { gapN, needN };
  }
  if (l.kind === "ml" || l.kind === "spread") {
    const cover = (l.s ?? 0) + (l.kind === "spread" ? Number(l.line) : 0);
    return { gapN: cover / 10, needN: cover > 0 ? 0 : (-cover + 0.5) / 10 };
  }
  return { gapN: 0, needN: 1 };
}

export function evalBet(bet, games) {
  let legs = bet.legs.map((l) => evalLeg(l, games[String(l.ev)]));
  let ev = bet.legs[0]?.ev ? String(bet.legs[0].ev) : "";
  if (!ev && bet.away && bet.home) {
    // Not tracked: find its game among the games we already have by the "(Away @ Home)" in the pick text.
    const g = Object.values(games).find((x) => findTeam(x, bet.away) && findTeam(x, bet.home) && findTeam(x, bet.away) !== findTeam(x, bet.home));
    if (g) ev = g.ev;
  }
  const tracked = legs.length > 0;
  // A parlay with legs not tracked here (sheet "legs" > tracked legs) or with a void/DNP leg: the book reprices it
  // (and can drop a boost), so the logged payout no longer applies.
  const untrackedLegs = Math.max(0, (bet.legCount || legs.length) - legs.length);
  const voided = legs.length > 1 && legs.some((l) => l.status === "dnp");
  const live = legs.filter((l) => l.status !== "dnp");
  let status, text;
  const hits = legs.filter((l) => l.status === "hit").length;
  if (!tracked) {
    status = "untracked"; text = bet.legsError ? "not tracked (bad leg data)" : "not tracked";
  } else if (live.some((l) => l.status === "lost")) {
    status = "lost"; text = legs.length > 1 ? `lost · ${hits} of ${legs.length} legs hit` : legs[0].text;
  } else if (!live.length) {
    status = "dnp"; text = "DNP — likely void";
  } else if (live.every((l) => l.status === "hit" || l.status === "push") && untrackedLegs) {
    status = "checkbook";
    text = `${hits} of ${legs.length} tracked legs hit · ${untrackedLegs} leg${untrackedLegs > 1 ? "s" : ""} not tracked — check book`;
  } else if (live.every((l) => l.status === "hit" || l.status === "push")) {
    status = live.some((l) => l.status === "hit") ? "hit" : "push";
    text = legs.length > 1 ? `won · ${hits} of ${legs.length} legs hit${voided ? " · void leg: book reprices, check book" : ""}` : legs[0].text;
  } else {
    const open = live.filter((l) => !isSettled(l.status));
    status = open.sort((a, b) => STATUS[a.status].rank - STATUS[b.status].rank)[0].status;
    if (open.some((l) => l.status === "behind")) status = "behind";
    text = legs.length > 1 ? `${hits} of ${legs.length} legs hit` : legs[0].text;
  }
  // "If it ends now"
  let endsNow = null;
  if (tracked) {
    const w = live.map(winsNow);
    const profit = bet.bonus ? bet.payout : bet.payout - bet.stake;
    const loss = bet.bonus ? 0 : -bet.stake;
    if (status === "dnp" || status === "push") endsNow = 0;
    else if (w.includes(false)) endsNow = loss;
    else if (w.includes(undefined)) endsNow = null;
    else if (w.every((x) => x === true)) endsNow = untrackedLegs || voided ? null : profit; // repriced by the book: unknown
    else endsNow = null; // a leg sits exactly on the number
    if (endsNow != null) endsNow = Math.round(endsNow * 100) / 100;
  }
  const kind = legs.length > 1 || /parlay/i.test(bet.betType) ? "sgp" : legs[0]?.kind === "stat" || /prop/i.test(bet.betType) ? "prop" : "side";
  return {
    id: bet.id, sheetRow: bet.sheetRow, book: bet.book, sport: bet.sport, betType: bet.betType, kind, short: bet.short, pick: bet.pick,
    odds: bet.odds, stake: bet.stake, payout: bet.payout, bonus: bet.bonus, promo: bet.promo, fair: bet.fair, evPct: bet.evPct,
    closeFair: bet.closeFair, clvPct: bet.clvPct, pairId: bet.pairId, ev, tracked, status, text, legsHit: hits, legsTotal: legs.length,
    endsNow, settled: isSettled(status) || status === "dnp", legs: legs.map((l) => ({ ...l, disp: dispOf(l.status),
      ...(l.kind === "stat" && !l.max && !["hit", "lost", "push", "dnp", "pregame"].includes(l.status) ? { need: needMore(l.side, l.s, Number(l.line)) } : {}) })),
    disp: dispOf(status), ...sortKeys(status, legs, games, bet), legSummary: legs.length > 1 ? legSummary(legs) : "",
  };
}

/** "1 hit · 1 strong · 1 danger" for a parlay. */
export function legSummary(legs) {
  const order = ["hit", "strong", "watch", "danger", "early", "pending", "lost", "push", "void", "checkbook", "untracked"];
  const words = { strong: "strong", watch: "watch", danger: "danger", early: "too early", pending: "pending", hit: "hit", lost: "lost", push: "push", void: "void", checkbook: "check book", untracked: "not tracked" };
  const n = {};
  for (const l of legs) { const d = dispOf(l.status); n[d] = (n[d] || 0) + 1; }
  return order.filter((d) => n[d]).map((d) => `${n[d]} ${words[d]}`).join(" · ");
}

function sortKeys(status, legs, games, bet) {
  const open = legs.filter((l) => !["hit", "push", "dnp"].includes(l.status));
  const keys = open.map((l) => legKeys(l, games[String(l.ev)]));
  return {
    tier: TIER[dispOf(status)] ?? 3,
    gapN: keys.length ? Math.round(Math.min(...keys.map((k) => k.gapN)) * 1000) / 1000 : 0,
    needN: keys.length ? Math.round(Math.max(...keys.map((k) => k.needN)) * 1000) / 1000 : 0,
    net: Math.round((bet.bonus ? bet.payout : bet.payout - bet.stake) * 100) / 100,
  };
}

/**
 * Name to show for a team on the page: the school for college ("Eastern Illinois", falling back to ESPN's short form,
 * then the abbreviation, when the school name is long), the nickname for the pros ("Bulls").
 */
export function teamDisplay(t, lg) {
  const college = lg === "ncaab" || lg === "cfb";
  const pick = college ? [t.location, t.short, t.abbr] : [t.short, t.abbr];
  return pick.find((x) => x && (!college || x === t.abbr || x.length <= 18)) || t.abbr || t.name || "";
}

/** Compact game -> what the page needs for a game header. */
export function gameHeader(g, now = Date.now()) {
  return {
    ev: g.ev, lg: g.lg, state: g.state, statusName: g.statusName, detail: g.detail, shortDetail: g.shortDetail,
    period: g.period, clock: g.clock, start: g.start, fraction: Math.round(gameFraction(g) * 1000) / 1000,
    teams: g.teams.map((t) => ({ id: t.id, abbr: t.abbr, name: t.name, home: t.home, score: t.score, display: teamDisplay(t, g.lg) })),
    halted: isHalted(g), stale: !!g.stale, ageSec: Math.round((now - (g.fetchedAt || now)) / 1000),
  };
}

const stateRank = (g) => (!g ? 3 : g.state === "in" ? 0 : g.state === "pre" ? 1 : 2);

/** Tonight's dashboard: active bets only for the live figures; settled ones for actual P/L and win %. */
export function dashboard(bets) {
  const active = bets.filter((b) => !b.settled);
  const settled = bets.filter((b) => b.settled && b.endsNow != null);
  const r2 = (n) => Math.round(n * 100) / 100;
  const won = settled.filter((b) => b.status === "hit").length, lost = settled.filter((b) => b.status === "lost").length;
  return {
    active: active.length,
    onTrack: active.filter((b) => b.disp === "strong").length,
    atRisk: active.filter((b) => b.disp === "danger").length,
    watch: active.filter((b) => b.disp === "watch").length,
    projectedNet: r2(active.filter((b) => b.endsNow != null).reduce((t, b) => t + b.endsNow, 0)),
    projectedCount: active.filter((b) => b.endsNow != null).length,
    wagered: r2(bets.filter((b) => !b.bonus).reduce((t, b) => t + (b.stake || 0), 0)),
    bonusWagered: r2(bets.filter((b) => b.bonus).reduce((t, b) => t + (b.stake || 0), 0)),
    potential: r2(active.reduce((t, b) => t + (b.payout || 0), 0)),
    settledNet: r2(settled.reduce((t, b) => t + b.endsNow, 0)),
    settledCount: settled.length,
    winPct: won + lost ? Math.round((won / (won + lost)) * 100) : null,
    won, lost,
  };
}

/** Bets + games -> the /api/live JSON. */
export function buildBoard({ bets, games, now = Date.now(), badRows = [], none = false, errors = [], later = [] }) {
  const evaluated = bets.map((b) => evalBet(b, games));
  const order = (b) => {
    const g = games[b.ev];
    return [stateRank(g), g?.state === "in" ? -gameFraction(g) : g?.state === "pre" ? Date.parse(g.start) || 0 : 0, b.ev, STATUS[b.status]?.rank ?? 9];
  };
  evaluated.sort((a, b) => {
    const x = order(a), y = order(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    return 0;
  });
  evaluated.forEach((b, i) => { b.ord = i; }); // "Game time" sort = this order (live by progress, then pregame, then final)
  // every leg's game, not just each bet's first: parlay cards show a score, clock, bar and box link per leg
  const usedEvs = [...new Set(evaluated.flatMap((b) => [b.ev, ...b.legs.map((l) => l.ev)]).filter(Boolean))];
  const gameList = usedEvs.map((ev) => games[ev]).filter(Boolean).map((g) => gameHeader(g, now));
  const anyLive = gameList.some((g) => g.state === "in" && !g.halted);
  const anyPre = gameList.some((g) => g.state === "pre");
  const ends = evaluated.filter((b) => b.endsNow != null);
  return {
    generatedAt: new Date(now).toISOString(),
    refreshSec: anyLive ? 25 : anyPre ? 300 : 0,
    none: none || (!bets.length && !later.length),
    later: later.map((b) => ({ id: b.id, short: b.short, sport: b.sport, book: b.book, odds: b.odds, stake: b.stake, payout: b.payout, bonus: b.bonus, date: sheetDate(b.gameDate) }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    summary: {
      ...dashboard(evaluated),
      open: evaluated.length,
      live: evaluated.filter((b) => games[b.ev]?.state === "in").length,
      onPace: evaluated.filter((b) => b.status === "onpace" || b.status === "hit").length,
      endsNow: Math.round(ends.reduce((t, b) => t + b.endsNow, 0) * 100) / 100,
      endsNowCount: ends.length,
    },
    games: gameList,
    bets: evaluated,
    badRows,
    errors,
  };
}

// ---------- loading (network + cache) ----------

/** Pending values: BET_TRACKER_CSV_URL (published CSV) or read-only service account (A:V). Cached 60s in Blobs. */
export async function loadPendingValues(store, env, now = Date.now(), { maxAgeMs = BETS_CACHE_MS } = {}) {
  const csvUrl = env("BET_TRACKER_CSV_URL");
  const creds = csvUrl ? null : sheetCreds(env);
  if (!csvUrl && !creds) throw new Error("No Bet Tracker link: set BET_TRACKER_CSV_URL");
  const cached = await store.get("liveBetsCache", { type: "json" }).catch(() => null);
  if (cached && now - cached.at < maxAgeMs) return { values: cached.values, at: cached.at };
  // the alerts side may have just read the same sheet: reuse that instead of a second slow Google request
  if (csvUrl) {
    const shared = await store.get("betsCache", { type: "json" }).catch(() => null);
    if (shared?.values && now - shared.at < maxAgeMs && (!cached || shared.at > cached.at)) {
      await store.setJSON("liveBetsCache", { at: shared.at, values: shared.values });
      return { values: shared.values, at: shared.at };
    }
  }
  try {
    // Google's published copy usually answers in 3–4s; allow 8s (still far short of a black-screen hang)
    const values = csvUrl ? await fetchCsvValues(csvUrl, { timeoutMs: 8000 }) : await fetchSheetValues(creds, now, "A:V");
    await store.setJSON("liveBetsCache", { at: now, values });
    return { values, at: now };
  } catch (e) {
    if (cached) return { values: cached.values, at: cached.at, error: e.message };
    throw e;
  }
}

const mem = new Map(); // ev -> compact game (per function instance)

/** One game's compact state, cached 20s in memory and Blobs. On a failed fetch keeps the last good copy (stale). */
export async function loadGame(store, lg, ev, now = Date.now(), fetcher = fetch) {
  const key = `liveGame/${ev}`;
  let last = mem.get(ev);
  if (last && now - last.fetchedAt < GAME_CACHE_MS) return last;
  if (!last) last = await store.get(key, { type: "json" }).catch(() => null);
  if (last && now - last.fetchedAt < GAME_CACHE_MS) { mem.set(ev, last); return last; }
  if (last && last.state === "post" && now - last.fetchedAt < 10 * 60e3) { mem.set(ev, last); return last; } // finals barely change
  const path = ESPN_PATHS[lg];
  if (!path) throw new Error(`unknown league "${lg}"`);
  try {
    // a slow ESPN response never holds the page up: after 5s keep the last good copy (shown as stale)
    const res = await fetcher(`https://site.api.espn.com/apis/site/v2/sports/${path}/summary?event=${encodeURIComponent(ev)}`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`ESPN HTTP ${res.status}`);
    const g = extractGame(await res.json(), lg, ev, now);
    mem.set(ev, g);
    await store.setJSON(key, g).catch(() => {});
    return g;
  } catch (e) {
    if (last) return { ...last, stale: true, error: e.message };
    throw e;
  }
}

/** Everything /api/live needs. Never throws: errors come back in `errors`. */
export async function loadBoard(store, env, now = Date.now(), fetcher = fetch, { maxBetsAgeMs = BETS_CACHE_MS } = {}) {
  const errors = [];
  let parsed = { bets: [], badRows: [], none: true };
  try {
    const { values, error, at } = await loadPendingValues(store, env, now, { maxAgeMs: maxBetsAgeMs });
    if (error) {
      const mins = Math.max(1, Math.round((now - at) / 60000));
      errors.push(/timeout|aborted/i.test(error)
        ? `Google was slow to send your bet list, so this is the copy from ${mins} min ago. A bet you just logged may not show yet.`
        : `Couldn't read your bet list (${error}), so this is the copy from ${mins} min ago.`);
    }
    parsed = parseLiveBets(values);
  } catch (e) {
    errors.push(`Pending: ${e.message}`);
  }
  if (parsed.badRows.length) console.log(`live: bad espnLegs JSON on Bets rows ${parsed.badRows.join(", ")}`);
  // Bets on a later day are listed separately, without fetching their games.
  const later = parsed.bets.filter((b) => isLaterBet(b, now));
  const today = parsed.bets.filter((b) => !isLaterBet(b, now));
  const wanted = new Map();
  for (const b of today) for (const l of b.legs) if (l.ev && l.lg) wanted.set(String(l.ev), l.lg);
  const games = {};
  await Promise.all([...wanted].map(async ([ev, lg]) => {
    try { games[ev] = await loadGame(store, lg, ev, now, fetcher); }
    catch (e) { errors.push(`ESPN ${lg} ${ev}: ${e.message}`); }
  }));
  return buildBoard({ bets: today, games, now, badRows: parsed.badRows, none: parsed.none, errors, later });
}

// ---------- alerts (v1.1) ----------
export const ALERT_TYPES = {
  hit: { env: "LIVE_ALERT_HIT", def: false, label: "Over leg hits" },
  underOne: { env: "LIVE_ALERT_UNDER_ONE", def: true, label: "Under is one away from losing" },
  needOne: { env: "LIVE_ALERT_NEED_ONE", def: false, label: "Over needs 1 more late (last 6 min NBA, 4th quarter NFL)" },
  final: { env: "LIVE_ALERT_FINAL", def: true, label: "Bet won or lost at final" },
};
export const alertOn = (env, type) => {
  const v = env(ALERT_TYPES[type].env);
  return v == null || v === "" ? ALERT_TYPES[type].def : String(v) !== "0";
};

const isLate = (g) => {
  if (!g || g.state !== "in") return false;
  if (g.lg === "nba") return g.period > 4 || (g.period === 4 && g.clockSec <= 360);
  if (g.lg === "ncaab") return g.period > 2 || (g.period === 2 && g.clockSec <= 360);
  if (g.lg === "nfl" || g.lg === "cfb") return g.period >= 4;
  if (g.lg === "nhl") return g.period >= 3;
  if (g.lg === "mlb") return g.period >= 8;
  return false;
};

/**
 * Alert events for a board vs the sent-keys map. Returns [{ key, type, title, body }]; over-leg hits are combined.
 * gamesByEv: compact games (for clock checks).
 */
export function alertEvents(board, gamesByEv, sent, on) {
  const out = [], hitLines = [], hitKeys = [];
  for (const b of board.bets) {
    b.legs.forEach((l, i) => {
      if (l.kind !== "stat") return;
      const g = gamesByEv[l.ev];
      const under = String(l.side).toLowerCase() === "under";
      const L = Number(l.line);
      const k = (e) => `${b.id}|${i}|${e}`;
      if (on.hit && !under && l.status === "hit" && !sent[k("hit")]) {
        hitLines.push(`${l.label}: ${fmt(l.s)} ✓`); hitKeys.push(k("hit"));
      }
      if (on.underOne && under && !l.max && g?.state === "in" && l.s <= L && L - l.s <= 1 && !sent[k("underOne")]) {
        out.push({ key: k("underOne"), type: "underOne", title: `${l.athlete || l.player} ${fmt(l.s)} ${l.unit} — Under ${fmt(L)} one away`, body: `${l.label} · ${b.book} · ${l.context || ""}`.trim() });
      }
      if (on.needOne && !under && !l.max && l.status !== "hit" && g && isLate(g) && L - l.s < 1 && !sent[k("needOne")]) {
        out.push({ key: k("needOne"), type: "needOne", title: `${l.athlete || l.player} needs 1 more — Over ${fmt(L)}`, body: `${l.label} · ${fmt(l.s)} now · ${l.context || ""} · ${b.book}` });
      }
    });
    const allFinal = b.legs.length && b.legs.every((l) => gamesByEv[l.ev]?.state === "post");
    if (on.final && (b.status === "hit" || b.status === "lost") && (allFinal || b.status === "lost") && !sent[`${b.id}|-|final`]) {
      const won = b.status === "hit";
      const amt = won ? (b.bonus ? b.payout : b.payout - b.stake) : b.bonus ? 0 : b.stake;
      out.push({
        key: `${b.id}|-|final`, type: "final",
        title: `${won ? "Won" : "Lost"} ${won ? "+" : "−"}$${fmt(Math.round(amt * 100) / 100)} · ${b.short.slice(0, 80)}`,
        body: `${b.book} ${b.odds > 0 ? "+" : ""}${b.odds} · ${b.text}${!won && b.promo ? ` · ${b.promo.text}` : ""}`,
      });
    }
  }
  if (hitLines.length) out.unshift({ key: hitKeys.join(","), keys: hitKeys, type: "hit", title: hitLines.length === 1 ? `Hit: ${hitLines[0]}` : `${hitLines.length} legs hit`, body: hitLines.join("\n") });
  return out;
}

/**
 * Scheduled run: only does work while a game with open bets is live (or about to start). Sends one push per event,
 * stores sent keys in Blobs ("liveAlertsSent"). push(title, body, link) is injected.
 */
export async function runLiveAlerts({ store, env, push, siteUrl = "", now = Date.now(), fetcher = fetch, log = console.log }) {
  const on = Object.fromEntries(Object.keys(ALERT_TYPES).map((t) => [t, alertOn(env, t)]));
  if (!Object.values(on).some(Boolean)) return { skipped: "all live alert types off" };
  const gate = (await store.get("liveAlertGate", { type: "json" }).catch(() => null)) || {};
  if (gate.nextAt && now < gate.nextAt) return { skipped: `next check ${new Date(gate.nextAt).toISOString()}` };
  const board = await loadBoard(store, env, now, fetcher);
  const games = {};
  await Promise.all(board.games.map(async (h) => {
    const g = mem.get(h.ev) || (await store.get(`liveGame/${h.ev}`, { type: "json" }).catch(() => null));
    if (g) games[h.ev] = g;
  }));
  // When to look again: every tick while live; at the first start while all pregame; else in 10 min (new bets).
  const live = board.games.some((g) => g.state === "in");
  const starts = board.games.filter((g) => g.state === "pre").map((g) => Date.parse(g.start)).filter(Number.isFinite);
  const nextAt = live ? 0 : starts.length ? Math.max(now + 60e3, Math.min(...starts) - 60e3) : now + 10 * 60e3;
  await store.setJSON("liveAlertGate", { nextAt, at: now });

  const sent = (await store.get("liveAlertsSent", { type: "json" }).catch(() => null)) || {};
  for (const [k, t] of Object.entries(sent)) if (now - t > 3 * 86400e3) delete sent[k];
  const events = alertEvents(board, games, sent, on);
  const token = env("RUN_TOKEN");
  const link = siteUrl && token ? { url: `${siteUrl.replace(/\/$/, "")}/live?token=${encodeURIComponent(token)}`, title: "Live tracker" } : null;
  const done = [];
  for (const e of events) {
    try {
      await push(e.title, e.body, link);
      for (const k of e.keys || [e.key]) sent[k] = now;
      done.push(e.type);
    } catch (err) {
      log(`live alert failed: ${err.message}`);
    }
  }
  if (done.length) await store.setJSON("liveAlertsSent", sent);
  return { live, bets: board.bets.length, sent: done, nextAt: nextAt ? new Date(nextAt).toISOString() : "every tick", errors: board.errors };
}
