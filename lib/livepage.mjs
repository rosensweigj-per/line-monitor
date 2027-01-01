// /live page: a static shell that polls /api/live and renders it in the browser. Read-only.
const escAttr = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function renderLive({ token = "" }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<link rel="apple-touch-icon" href="/live-touch-icon.png"><link rel="icon" type="image/png" href="/live-touch-icon.png"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Live"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"><meta name="theme-color" content="#0d0f13">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Space+Grotesk:wght@500;600;700&display=swap" rel="stylesheet">
<title>Live tracker</title>
<style>
:root{--bg:#0d0f13;--card:#161a21;--card2:#1d222b;--line:#2a303b;--text:#eef0f3;--muted:#8d96a3;--green:#5BD18B;--orange:#F5A524;--gray:#6b7380;--red:#ff7b72}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{margin:0;background:var(--bg);color:var(--text);font:15px/1.4 Inter,-apple-system,system-ui,sans-serif}
main{max-width:430px;margin:0 auto;padding:12px 14px max(24px,env(safe-area-inset-bottom));padding-top:max(12px,env(safe-area-inset-top))}
.num,h1,.big,.tile b{font-family:"Space Grotesk",Inter,system-ui,sans-serif}
header{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px}
h1{font-size:22px;margin:0;font-weight:700;letter-spacing:-.01em}
.upd{color:var(--muted);font-size:12px;text-align:right}
.upd.stale{color:var(--orange)}
button,.btn{font:inherit;font-weight:600;border:1px solid var(--line);background:var(--card);color:var(--text);border-radius:12px;min-height:44px;padding:0 14px;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center}
.strip{display:grid;grid-template-columns:1fr 1fr 1fr 1.35fr;gap:6px;margin-bottom:6px}
.strip .tile{padding:8px 9px}.strip .tile b{font-size:20px}
.strip2{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-bottom:10px}
.strip2 .tile{padding:6px 8px;border-radius:12px}.strip2 .tile span{font-size:10px}.strip2 .tile b{font-size:14px;font-weight:600}
.neg2{color:var(--red)}
.tools{display:flex;gap:8px;margin:-4px 0 10px}.tools select{flex:1;min-width:0;min-height:40px;font:inherit;font-size:14px;font-weight:600;color:var(--text);background:var(--card);border:1px solid var(--line);border-radius:12px;padding:0 10px}
.pace{color:var(--muted);font-size:12.5px;margin-top:2px}.pace b{color:var(--text);font-weight:600}
.minigame{color:var(--muted);font-size:12px;margin:-2px 0 6px;display:flex;justify-content:space-between;align-items:center;gap:8px}
.minigame>span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.minigame a.box{min-height:24px;flex:none}
.strip .tile span,.strip2 .tile span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:10px;letter-spacing:.03em}
.lpill{font-size:10.5px;font-weight:700;border-radius:10px;padding:1px 6px;border:1px solid currentColor;text-transform:uppercase;margin-left:6px;vertical-align:1px}
.psum{font-size:13px;font-weight:600;margin-top:2px}
.tile{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:9px 11px}
.tile span{display:block;color:var(--muted);font-size:11px;text-transform:uppercase;letter-spacing:.05em}
.tile b{font-size:22px;font-weight:600}
.pos{color:var(--green)}.neg{color:var(--text)}
.chips{display:flex;gap:6px;overflow-x:auto;margin:0 -14px 12px;padding:0 14px;scrollbar-width:none}
.chips::-webkit-scrollbar{display:none}
.chip{flex:none;min-height:44px;border-radius:22px;padding:0 15px;font-size:14px;font-weight:600;background:var(--card);border:1px solid var(--line);color:var(--muted)}
.chip.on{background:var(--text);color:var(--bg);border-color:var(--text)}
.game{margin:12px 0 4px;display:flex;justify-content:space-between;align-items:center;gap:8px}
.game .right{display:flex;align-items:center;gap:4px}
a.box{display:inline-flex;align-items:center;min-height:44px;padding:0 4px 0 8px;color:var(--muted);font-size:13px;font-weight:600;text-decoration:none;white-space:nowrap}
a.box:active{color:var(--text)}
a.boxbtn{display:flex;width:100%;margin-top:12px}
.game .score{font-family:"Space Grotesk",sans-serif;font-weight:600;font-size:16px;min-width:0;line-height:1.3}
.tms{display:grid;gap:1px}.tm{display:flex;gap:10px;align-items:baseline}.tm b{min-width:2.2ch;text-align:right;font-variant-numeric:tabular-nums}
.tm.trail{color:var(--muted)}
.game .clock{color:var(--muted);font-size:13px;white-space:nowrap}
.dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--red);margin-right:6px;vertical-align:1px;animation:pulse 1.6s infinite}
@keyframes pulse{50%{opacity:.35}}
.tag{display:inline-block;font-size:11px;font-weight:600;border-radius:6px;padding:1px 6px;margin-left:6px;background:var(--card2);color:var(--muted)}
.tag.warn{color:var(--orange)}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:12px 13px;margin-bottom:8px;cursor:pointer;min-height:44px}
.card:active{background:var(--card2)}
.card.lost{opacity:.55}
.row1{display:flex;justify-content:space-between;align-items:flex-start;gap:10px}
.title{font-weight:600;font-size:15px}
.pill{flex:none;font-size:12px;font-weight:700;border-radius:20px;padding:3px 9px;text-transform:uppercase;letter-spacing:.03em;border:1px solid currentColor}
.c-green{color:var(--green)}.c-orange{color:var(--orange)}.c-gray{color:var(--gray)}.c-red{color:var(--red)}
.stat{display:flex;align-items:baseline;gap:6px;margin-top:6px}
.stat .big{font-size:26px;font-weight:700;line-height:1}
.stat .of{color:var(--muted);font-size:14px}
.bar{position:relative;height:8px;border-radius:4px;background:var(--card2);margin:8px 0 6px;overflow:visible}
.bar i{position:absolute;left:0;top:0;bottom:0;border-radius:4px;background:var(--gray)}
.bar i.green{background:var(--green)}.bar i.orange{background:var(--orange)}.bar i.red{background:var(--red)}
.bar .proj{position:absolute;top:0;bottom:0;border-radius:4px;background:repeating-linear-gradient(90deg,rgba(255,255,255,.18) 0 3px,transparent 3px 6px)}
.bar .mark{position:absolute;top:-4px;bottom:-4px;width:2px;background:var(--text);border-radius:1px}
.sub{color:var(--muted);font-size:13px}
.legs{margin-top:8px;display:grid;gap:7px}
.plegs{margin-top:10px;display:grid;gap:12px}
.pleg .pl1{display:flex;justify-content:space-between;gap:8px;align-items:baseline}
.pleg .pl1 .lval{font-weight:600;white-space:nowrap}
.pleg .bar{margin:6px 0 4px}
.pleg .pl2{display:flex;justify-content:space-between;align-items:center;gap:8px;color:var(--muted);font-size:12.5px}
.pleg .pl2 a.box{min-height:32px;font-size:12.5px}
.leg{display:grid;grid-template-columns:1fr auto;gap:2px 8px;align-items:center}
.leg .lname{font-size:14px}
.leg .lval{font-family:"Space Grotesk",sans-serif;font-size:14px;font-weight:600;text-align:right}
.leg .bar{grid-column:1/-1;height:5px;margin:2px 0 0}
.foot{display:flex;justify-content:space-between;gap:8px;margin-top:8px;font-size:12.5px;color:var(--muted)}
.foot b{color:var(--text);font-weight:600}
.empty{color:var(--muted);text-align:center;padding:40px 0}
.err{color:var(--orange);font-size:12.5px;margin:6px 0}
/* detail */
#detail{position:fixed;inset:0;background:var(--bg);overflow-y:auto;display:none;z-index:20}
#detail.on{display:block}
#detail main{padding-top:max(10px,env(safe-area-inset-top))}
.dhead{display:flex;align-items:center;gap:10px;margin-bottom:12px}
.dhead .t{font-weight:600;font-size:15px;flex:1}
.counter{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:16px;margin-bottom:10px}
.counter .big{font-size:56px;font-weight:700;line-height:1}
.counter .bar{height:12px;margin:16px 0 22px}
.counter .bar .lbl{position:absolute;top:16px;transform:translateX(-50%);font-size:11px;color:var(--muted);white-space:nowrap}
.kv{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:10px}
.kv div{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:8px 10px}
.kv span{display:block;color:var(--muted);font-size:11px;text-transform:uppercase;letter-spacing:.05em}
.kv b{font-family:"Space Grotesk",sans-serif;font-size:18px}
h3{font-size:13px;color:var(--muted);text-transform:uppercase;letter-spacing:.06em;margin:16px 0 8px;font-weight:600}
.qs{display:flex;gap:6px;align-items:flex-end;height:80px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px}
.qs div{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;font-size:11px;color:var(--muted)}
.qs i{display:block;width:100%;background:var(--green);border-radius:4px 4px 0 0;min-height:2px;margin:2px 0}
.qs b{color:var(--text);font-size:12px}
.plays{background:var(--card);border:1px solid var(--line);border-radius:12px}
.plays div{padding:9px 12px;border-top:1px solid var(--line);font-size:13.5px}
.plays div:first-child{border-top:0}
.plays span{color:var(--muted);font-size:12px;margin-right:6px}
.info{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:4px 12px}
.info div{display:flex;justify-content:space-between;gap:10px;padding:7px 0;border-top:1px solid var(--line);font-size:14px}
.info div:first-child{border-top:0}
.info span{color:var(--muted)}
#later details{margin-top:16px;border:1px solid var(--line);border-radius:14px;background:var(--card)}
#later summary{min-height:44px;display:flex;align-items:center;padding:0 14px;font-weight:600;color:var(--muted);cursor:pointer}
.lrow{display:flex;justify-content:space-between;gap:10px;padding:10px 14px;border-top:1px solid var(--line);font-size:14px}
.lrow span:last-child{color:var(--muted);white-space:nowrap}
.pickfull{color:var(--muted);font-size:12.5px;margin-top:8px;line-height:1.45}
</style></head><body>
<main id="app">
<header><h1>Live tonight</h1><div style="display:flex;align-items:center;gap:8px"><div class="upd" id="upd">loading…</div><a class="btn" href="/settings?token=${encodeURIComponent(token)}&open=live" aria-label="Live alert settings" style="padding:0 12px;font-size:18px">⚙︎</a></div></header>
<div class="strip" id="strip"></div>
<div class="strip2" id="strip2"></div>
<div class="chips" id="chips"></div>
<div class="tools"><select id="sort" aria-label="Sort bets"></select><select id="bookf" aria-label="Sportsbook"></select></div>
<div id="errs"></div>
<div id="list"><div class="empty">Loading open bets…</div></div>
<div id="later"></div>
<div style="display:flex;gap:8px;margin-top:18px"><button id="refresh" style="flex:1">Refresh</button><a class="btn" style="flex:1" href="/edges?token=${encodeURIComponent(token)}">Edges</a><a class="btn" style="flex:1" href="/settings?token=${encodeURIComponent(token)}&open=live">Alerts</a></div>
</main>
<div id="detail"></div>
<script>
const TOKEN = ${JSON.stringify(String(token)).replace(/</g, "\\u003c")};
// STRONG / WATCH / DANGER / TOO EARLY / PENDING / HIT / LOST, same colours on bets and parlay legs
const COLORS = { strong:"green", hit:"green", watch:"orange", checkbook:"orange", danger:"red", onpace:"green", close:"orange", behind:"red", needsone:"red" };
const LABEL = { strong:"strong", watch:"watch", danger:"danger", early:"too early", pending:"pending", hit:"hit", lost:"lost", push:"push", void:"void", checkbook:"check book", untracked:"not tracked",
  close:"watch", behind:"danger", needsone:"danger", onpace:"strong", pregame:"pending", unclear:"match unclear", halted:"halted", dnp:"DNP — void" };
// Game time (grouped by game) is the default since 1/1; the rest are one-tap re-sorts for this visit
const SORTS = [["time","Game time"],["risk","Biggest risk"],["closest","Closest to hitting"],["behind","Furthest behind"],["payout","Biggest payout"],["az","A–Z"]];
// ESPN box score page per league (opens the ESPN app on iPhone when it's installed).
const ESPN_WEB = { nfl:"nfl", cfb:"college-football", nba:"nba", ncaab:"mens-college-basketball", nhl:"nhl", mlb:"mlb" };
const boxUrl = (g) => g && ESPN_WEB[g.lg] ? "https://www.espn.com/" + ESPN_WEB[g.lg] + "/boxscore/_/gameId/" + encodeURIComponent(g.ev) : "";
const FILTERS = [["all","All"],["props","Props"],["sgps","Parlays"],["sides","Sides"],["settled","Settled tonight"]];
const ss = { get: (k) => { try { return sessionStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { sessionStorage.setItem(k, v); } catch {} } };
let data = null, lastOk = 0, filter = ss.get("liveFilter") || "all", sortBy = ss.get("liveSort") || "time", bookF = ss.get("liveBook") || "", timer = null, failing = false;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
const fmt = (n) => n == null ? "–" : Number.isInteger(n) ? String(n) : (Math.round(n * 10) / 10).toFixed(1);
const usd = (n) => (n < 0 ? "−$" : "$") + Math.abs(n).toFixed(Math.abs(n) % 1 ? 2 : 0);
const sgnUsd = (n) => (n > 0 ? "+" : "") + usd(n);
const odds = (o) => (o > 0 ? "+" : "") + o;
const color = (st) => COLORS[st] || "gray";
const pill = (st) => '<span class="pill c-' + color(st) + '">' + esc(LABEL[st] || st) + '</span>';

function bar(l, big) {
  if (!(l.kind === "stat" || l.kind === "total") || l.line == null || l.s == null) return "";
  const L = Number(l.line), s = Number(l.s), p = l.p == null ? null : Number(l.p);
  const max = Math.max(L + 0.5, s, p || 0) * 1.18 || 1;
  const w = (v) => Math.max(0, Math.min(100, (v / max) * 100)).toFixed(1) + "%";
  return '<div class="bar">' + (p != null && p > s ? '<span class="proj" style="left:' + w(s) + ';width:calc(' + w(p) + ' - ' + w(s) + ')"></span>' : "") +
    '<i class="' + color(l.disp || l.status) + '" style="width:' + w(s) + '"></i><span class="mark" style="left:' + w(L) + '"></span>' +
    (big ? '<span class="lbl" style="left:' + w(L) + '">line ' + fmt(L) + '</span>' + (p != null ? '<span class="lbl" style="left:' + w(p) + ';top:-18px">proj ' + fmt(p) + '</span>' : "") : "") + '</div>';
}
function legValue(l) {
  if (l.kind === "stat" || l.kind === "total") return l.s == null ? "" : fmt(l.s) + " / " + (l.side === "under" ? "u" : "o") + fmt(l.line);
  return esc(l.text || "");
}
function gameOf(ev) { return data.games.find((g) => g.ev === ev); }
// Distinct games a bet's legs are in (a parlay across games vs one game).
const gamesIn = (b) => [...new Set(b.legs.map((l) => l.ev).filter(Boolean))];
const multiGame = (b) => gamesIn(b).length > 1;
// Moneyline/spread legs: a bar for how much of that leg's game is played, coloured by where the leg stands.
function gbar(l) {
  const g = gameOf(l.ev);
  if (!g) return "";
  const f = g.state === "post" ? 1 : g.state === "pre" ? 0 : Math.max(0, Math.min(1, Number(g.fraction) || 0));
  return '<div class="bar" title="game ' + Math.round(f * 100) + '% played"><i class="' + color(l.disp || l.status) + '" style="width:' + (f * 100).toFixed(1) + '%"></i></div>';
}
function legGameLine(l) {
  const g = gameOf(l.ev), gl = gameLine(g);
  if (!g) return '<div class="pl2"><span>no game data</span></div>';
  return '<div class="pl2"><span>' + gl.score + ' · ' + gl.clock + '</span>' + (boxUrl(g) ? '<a class="box" href="' + boxUrl(g) + '" target="_blank" rel="noopener" aria-label="ESPN box score for this leg">Box ↗</a>' : "") + '</div>';
}
function parlayLegs(b, multi) {
  return '<div class="plegs">' + b.legs.map((l) =>
    '<div class="pleg"><div class="pl1"><span class="lname"><span class="c-' + color(l.disp || l.status) + '">●</span> ' + esc(l.label) + '<span class="lpill c-' + color(l.disp || l.status) + '">' + esc(LABEL[l.disp] || l.disp || "") + '</span></span><span class="lval">' + legValue(l) + '</span></div>' +
    (l.kind === "stat" ? paceLine(l) : "") +
    (l.kind === "stat" || l.kind === "total" ? bar(l) : gbar(l)) + (multi ? legGameLine(l) : "") + '</div>').join("") + '</div>';
}
function gameLine(g) {
  if (!g) return "";
  const [a, h] = g.teams;
  const nm = (t) => t?.display || t?.abbr || "";
  const score = g.state === "pre" ? esc(nm(a) + " @ " + nm(h)) : esc(nm(a)) + " " + a?.score + " – " + esc(nm(h)) + " " + h?.score;
  const clock = g.state === "in" ? '<span class="dot"></span>' + esc(g.shortDetail) : g.state === "pre" ? new Date(g.start).toLocaleTimeString([], { hour:"numeric", minute:"2-digit" }) : esc(g.shortDetail || "Final");
  return { score, clock };
}
// Game header: one team per line with its score (leading team bright), so long school names never wrap mid-name.
function gameStack(g) {
  const [a, h] = g.teams;
  const nm = (t) => esc(t?.display || t?.abbr || "");
  if (g.state === "pre") return '<span class="tms"><span class="tm">' + nm(a) + '</span><span class="tm">@ ' + nm(h) + '</span></span>';
  const lead = (t, o) => Number(t?.score) > Number(o?.score) ? " lead" : Number(t?.score) < Number(o?.score) ? " trail" : "";
  return '<span class="tms"><span class="tm' + lead(a, h) + '"><b>' + esc(a?.score) + '</b>' + nm(a) + '</span><span class="tm' + lead(h, a) + '"><b>' + esc(h?.score) + '</b>' + nm(h) + '</span></span>';
}
function pass(b) {
  if (filter === "props") return b.kind === "prop";
  if (filter === "sgps") return b.kind === "sgp";
  if (filter === "sides") return b.kind === "side";
  if (filter === "settled") return b.settled;
  return true;
}
// "1 reb in 17 min · proj 1.9 · needs 3 more (−1.6 vs line)" for a prop leg
function paceLine(l) {
  if (l.kind !== "stat" || l.max || ["hit","lost","push","void","pending","untracked"].includes(l.disp)) return "";
  const under = l.side === "under";
  const parts = [];
  if (l.context) parts.push(esc(l.context));
  if (l.p != null && !l.early) {
    const gap = Math.round((under ? l.line - l.p : l.p - l.line) * 10) / 10;
    parts.push('proj <b>' + fmt(l.p) + '</b> (' + (gap >= 0 ? "+" : "−") + fmt(Math.abs(gap)) + ' vs line)');
  } else parts.push("too early to project");
  if (l.need != null) parts.push(under ? (l.need === 0 ? "<b>no room left</b>" : "room for <b>" + l.need + "</b> more") : "needs <b>" + l.need + "</b> more");
  return '<div class="pace">' + parts.join(" · ") + '</div>';
}
// in a sorted (flat) list each card carries its own game line
let flatGame = false;
function miniGame(b) {
  const g = gameOf(b.ev); if (!g) return "";
  const gl = gameLine(g);
  return '<div class="minigame"><span>' + gl.score + ' · ' + gl.clock + '</span>' + (boxUrl(g) ? '<a class="box" href="' + boxUrl(g) + '" target="_blank" rel="noopener">Box ↗</a>' : "") + '</div>';
}
function cardTitle(b) {
  return b.legs.length === 1 && b.tracked ? b.legs[0].label
    : b.tracked && b.legs.length > 1 ? (multiGame(b) ? gamesIn(b).length + "-game parlay" : b.legs.length + "-leg parlay") : b.short;
}
function card(b) {
  const l0 = b.legs[0];
  const single = b.legs.length === 1;
  let body = "";
  if (!b.tracked) body = '<div class="sub">' + esc(b.text) + '</div>';
  else if (single && (l0.kind === "stat" || l0.kind === "total")) {
    body = '<div class="stat"><span class="big">' + fmt(l0.s) + '</span><span class="of">/ ' + (l0.side === "under" ? "Under " : "Over ") + fmt(l0.line) + " " + esc(l0.unit) + '</span></div>' + bar(l0) +
      (l0.kind === "stat" && paceLine(l0) ? paceLine(l0) : '<div class="sub">' + esc([l0.status === "early" ? "too early" : l0.p != null && b.status !== "hit" && b.status !== "lost" ? "proj " + fmt(l0.p) : l0.text, l0.context].filter(Boolean).join(" · ")) + '</div>');
  } else if (single) {
    // moneyline / spread: a bar for how much of the game is played, coloured by where the bet stands
    body = gbar(l0) + '<div class="sub">' + esc([l0.text, l0.context].filter(Boolean).join(" · ")) + '</div>';
  } else {
    // parlays: a status bar per leg; across games, each leg also shows its own score, clock and box score link
    body = '<div class="psum c-' + color(b.disp || b.status) + '">' + esc(b.legSummary || b.text) + '</div>' +
      (b.status === "lost" ? '<div class="sub">a leg lost — parlay can no longer win</div>' : /check book/.test(b.text) ? '<div class="sub">' + esc(b.text) + '</div>' : "") + parlayLegs(b, multiGame(b));
  }
  const tags = (b.promo ? '<span class="tag warn">' + esc(b.promo.text) + '</span>' : "") + (b.bonus ? '<span class="tag">bonus</span>' : "");
  const ends = b.endsNow == null ? "" : '<span>ends now <b class="' + (b.endsNow > 0 ? "pos" : "") + '">' + sgnUsd(b.endsNow) + '</b></span>';
  const title = cardTitle(b);
  return '<div class="card ' + esc(b.status) + '" data-id="' + esc(b.id) + '"><div class="row1"><div class="title">' + esc(title) + tags + '</div>' + pill(b.disp || b.status) + '</div>' + (flatGame && !multiGame(b) ? miniGame(b) : "") + body +
    '<div class="foot"><span>' + esc(b.book) + ' ' + odds(b.odds) + ' · ' + usd(b.stake) + (b.bonus ? " bonus" : "") + ' → ' + usd(b.payout) + '</span>' + ends + '</div></div>';
}
function render() {
  if (!data) return;
  const s = data.summary;
  const sgnCls = (n) => n > 0 ? "pos" : n < 0 ? "neg2" : "";
  $("strip").innerHTML = '<div class="tile"><span>Active</span><b>' + s.active + '</b></div>' +
    '<div class="tile"><span>On track</span><b class="pos">' + s.onTrack + '</b></div>' +
    '<div class="tile"><span>At risk</span><b class="' + (s.atRisk ? "neg2" : "") + '">' + s.atRisk + '</b></div>' +
    '<div class="tile"><span>Projected net</span><b class="' + sgnCls(s.projectedNet) + '">' + sgnUsd(s.projectedNet) + '</b></div>';
  $("strip2").innerHTML = '<div class="tile"><span>Wagered</span><b>' + usd(s.wagered) + '</b></div>' +
    '<div class="tile"><span>Potential</span><b>' + usd(s.potential) + '</b></div>' +
    '<div class="tile"><span>Settled P/L</span><b class="' + sgnCls(s.settledNet) + '">' + (s.settledCount ? sgnUsd(s.settledNet) : "–") + '</b></div>' +
    '<div class="tile"><span>Win %</span><b>' + (s.winPct == null ? "–" : s.winPct + "% <small style=\'color:var(--muted);font-weight:500\'>" + s.won + "-" + s.lost + "</small>") + '</b></div>';
  $("sort").innerHTML = SORTS.map(([k, t]) => '<option value="' + k + '"' + (k === sortBy ? " selected" : "") + '>Sort: ' + t + '</option>').join("");
  const books = [...new Set(data.bets.map((b) => b.book).filter(Boolean))].sort();
  if (bookF && !books.includes(bookF)) bookF = "";
  $("bookf").innerHTML = '<option value="">All books</option>' + books.map((k) => '<option' + (k === bookF ? " selected" : "") + '>' + esc(k) + '</option>').join("");
  $("chips").innerHTML = FILTERS.map(([k, t]) => '<button class="chip' + (k === filter ? " on" : "") + '" data-f="' + k + '">' + t + '</button>').join("");
  const errs = [...(data.errors || [])];
  if (data.badRows?.length) errs.push("Bad leg data on Bets rows " + data.badRows.join(", ") + " (shown as not tracked)");
  $("errs").innerHTML = errs.map((e) => '<div class="err">⚠ ' + esc(e) + '</div>').join("");
  renderLater();
  if (data.none) { $("list").innerHTML = '<div class="empty">No open bets</div>'; return; }
  if (!data.bets.length) { $("list").innerHTML = '<div class="empty">No bets today</div>'; return; }
  const bets = data.bets.filter(pass).filter((b) => !bookF || b.book === bookF);
  if (!bets.length) { $("list").innerHTML = '<div class="empty">Nothing here</div>'; return; }
  let html = "", cur = null;
  flatGame = sortBy !== "time";
  if (flatGame) {
    // one list, best-to-act-on first; settled bets apart at the bottom (unless "Settled tonight" is the filter)
    const cmp = {
      risk: (a, b) => a.tier - b.tier || a.gapN - b.gapN,
      closest: (a, b) => a.needN - b.needN || b.gapN - a.gapN,
      behind: (a, b) => a.gapN - b.gapN,
      payout: (a, b) => b.net - a.net,
      az: (a, b) => cardTitle(a).localeCompare(cardTitle(b)),
    }[sortBy] || ((a, b) => a.ord - b.ord);
    const act = bets.filter((b) => !b.settled).sort(cmp), done = bets.filter((b) => b.settled).sort(cmp);
    html = act.map(card).join("") + (done.length && act.length ? '<div class="game"><span class="score">Settled tonight</span><span class="clock">' + done.length + '</span></div>' : "") + done.map(card).join("");
    $("list").innerHTML = html;
    if (location.hash.startsWith("#bet=")) showDetail(decodeURIComponent(location.hash.slice(5)));
    return;
  }
  // live parlays first, settled ones (won / lost) at the bottom
  const parlays = bets.filter(multiGame).sort((x, y) => (x.settled ? 1 : 0) - (y.settled ? 1 : 0));
  for (const b of bets.filter((x) => !multiGame(x))) {
    if (b.ev !== cur) {
      cur = b.ev;
      const g = gameOf(b.ev), gl = gameLine(g);
      html += g ? '<div class="game"><span class="score">' + gameStack(g) + (g.stale ? '<span class="tag warn">stale · ' + g.ageSec + 's ago</span>' : "") + (g.halted ? '<span class="tag warn">' + esc(g.detail) + '</span>' : "") + '</span><span class="right"><span class="clock">' + gl.clock + '</span>' + (boxUrl(g) ? '<a class="box" href="' + boxUrl(g) + '" target="_blank" rel="noopener" aria-label="ESPN box score">Box ↗</a>' : "") + '</span></div>'
        : '<div class="game"><span class="score">' + esc(b.sport || "Other") + '</span><span class="clock">no game data</span></div>';
    }
    html += card(b);
  }
  if (parlays.length) html += '<div class="game"><span class="score">Parlays</span><span class="clock">' + parlays.length + ' bet' + (parlays.length > 1 ? "s" : "") + '</span></div>' + parlays.map(card).join("");
  $("list").innerHTML = html;
  if (location.hash.startsWith("#bet=")) showDetail(decodeURIComponent(location.hash.slice(5)));
}
// Open bets on later days: a collapsed list (not tracked live until their day).
function renderLater() {
  const L = data.later || [];
  const wasOpen = !!document.querySelector("#later details[open]");
  const day = (d) => d ? new Date(d + "T12:00:00").toLocaleDateString([], { weekday:"short", month:"numeric", day:"numeric" }) : "";
  $("later").innerHTML = !L.length ? "" : '<details' + (wasOpen ? " open" : "") + '><summary>Later · ' + L.length + ' bet' + (L.length > 1 ? "s" : "") + '</summary>' +
    L.map((b) => '<div class="lrow"><span>' + esc(b.short) + '</span><span>' + esc(day(b.date)) + ' · ' + esc(b.book) + ' ' + odds(b.odds) + ' · ' + usd(b.stake) + (b.bonus ? " bonus" : "") + '</span></div>').join("") + '</details>';
}
function tickUpdated() {
  if (!lastOk) return;
  const age = Math.round((Date.now() - lastOk) / 1000);
  const el = $("upd");
  el.className = "upd" + (failing ? " stale" : "");
  el.textContent = (failing ? "stale · " : "updated ") + (age < 5 ? "just now" : age + "s ago") + (data && data.refreshSec === 0 && data.bets.length ? " · all final" : "");
}
async function load() {
  clearTimeout(timer);
  try {
    const r = await fetch("/api/live?token=" + encodeURIComponent(TOKEN), { cache: "no-store" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    data = await r.json(); lastOk = Date.now(); failing = false;
    render();
  } catch (e) {
    failing = true;
    if (!data) $("list").innerHTML = '<div class="empty">Couldn\\'t load (' + esc(e.message) + '). Retrying…</div>';
  }
  tickUpdated();
  schedule();
}
// Next refresh: 25s while live, 5 min pregame, none when all final, 30s after a failure. Never while the page is hidden
// (another tab, phone locked, app in background), so a forgotten open tab doesn't keep calling the site.
function schedule() {
  clearTimeout(timer);
  const sec = failing ? 30 : data?.refreshSec;
  if (!sec || document.hidden) return;
  const wait = Math.max(0, sec * 1000 - (Date.now() - (lastOk || Date.now())));
  timer = setTimeout(load, failing ? sec * 1000 : wait);
}
// ---------- detail ----------
function showDetail(id) {
  const b = data?.bets.find((x) => x.id === id);
  if (!b) return;
  const g = gameOf(b.ev), gl = gameLine(g);
  const hdr = multiGame(b) ? esc(gamesIn(b).length + "-game parlay") + ' <span class="sub">' + esc(b.text) + '</span>' : g ? gl.score + ' <span class="sub">' + gl.clock + '</span>' : "";
  let h = '<main><div class="dhead"><button onclick="history.back()" aria-label="Back">‹ Back</button><div class="t">' + hdr + '</div>' + pill(b.disp || b.status) + '</div>';
  if (!b.tracked) h += '<div class="counter"><div class="title">' + esc(b.short) + '</div><div class="sub" style="margin-top:6px">' + esc(b.text) + ' — score only</div></div>';
  const multi = multiGame(b);
  for (const l of b.legs) {
    h += '<div class="counter"><div class="row1"><div class="title">' + esc(l.label) + '</div>' + pill(l.disp || l.status) + '</div>' + (multi ? '<div class="pleg">' + legGameLine(l) + '</div>' : "");
    if (l.kind === "stat" || l.kind === "total") {
      h += '<div class="stat" style="margin-top:10px"><span class="big">' + fmt(l.s) + '</span><span class="of">' + (l.side === "under" ? "Under " : "Over ") + fmt(l.line) + " " + esc(l.unit) + '</span></div>' + bar(l, true) +
        '<div class="sub">' + esc([l.early ? "early — no projection yet" : l.p != null ? "projected " + fmt(l.p) : l.text, l.context].filter(Boolean).join(" · ")) + '</div>';
    } else h += '<div class="stat" style="margin-top:10px"><span class="big" style="font-size:30px">' + esc(l.text) + '</span></div>' + gbar(l) + '<div class="sub">' + esc(l.context || "") + '</div>';
    const d = l.detail;
    if (d) {
      const kv = [];
      if (d.minutes != null) kv.push(["Minutes", fmt(d.minutes)], ["Per 36", fmt(d.per36)], ["Fouls", d.fouls]);
      if (d.targets != null) kv.push(["Targets", d.targets]);
      if (d.carries != null) kv.push(["Carries", d.carries]);
      if (d.toi != null) kv.push(["TOI", esc(d.toi)]);
      if (kv.length) h += '<div class="kv" style="margin:14px 0 0">' + kv.map(([k, v]) => '<div><span>' + k + '</span><b>' + v + '</b></div>').join("") + '</div>';
      if (d.byPeriod?.length) {
        const mx = Math.max(1, ...d.byPeriod.map((q) => q.v));
        h += '<h3>' + esc(l.unit || "Stat") + ' by period</h3><div class="qs">' + d.byPeriod.map((q) => '<div><b>' + q.v + '</b><i style="height:' + Math.round((q.v / mx) * 48) + 'px"></i>' + (g?.lg === "ncaab" ? "H" : "Q") + q.period + '</div>').join("") + '</div>';
      }
      if (d.recent?.length) h += '<h3>Recent</h3><div class="plays">' + d.recent.map((p) => '<div><span>' + esc(p.when) + '</span>' + esc(p.text) + '</div>').join("") + '</div>';
    }
    h += '</div>';
  }
  if (!multi && boxUrl(g)) h += '<a class="btn boxbtn" href="' + boxUrl(g) + '" target="_blank" rel="noopener">ESPN box score ↗</a>';
  const rows = [["Book", esc(b.book)], ["Price", odds(b.odds)], ["Stake", usd(b.stake) + (b.bonus ? " (bonus)" : "")], ["Payout", usd(b.payout) + (b.bonus ? " profit" : "")]];
  if (b.fair) rows.push(["Fair", esc(odds(Number(b.fair)))]);
  if (b.evPct) rows.push(["EV", esc(b.evPct) + "%"]);
  if (b.closeFair) rows.push(["Close", esc(odds(Number(b.closeFair))) + (b.clvPct ? " · CLV " + esc(b.clvPct) + "%" : "")]);
  if (b.endsNow != null) rows.push(["If it ends now", '<b class="' + (b.endsNow > 0 ? "pos" : "") + '">' + sgnUsd(b.endsNow) + '</b>']);
  if (b.promo) rows.push(["Promo", esc(b.promo.text)]);
  h += '<h3>Bet</h3><div class="info">' + rows.map(([k, v]) => '<div><span>' + k + '</span><b>' + v + '</b></div>').join("") + '</div><div class="pickfull">' + esc(b.pick) + '</div>';
  const others = multi ? [] : data.bets.filter((x) => x.ev === b.ev && x.id !== b.id && b.ev);
  if (others.length) h += '<h3>Also on this game</h3>' + others.map(card).join("");
  h += '</main>';
  const el = $("detail");
  el.innerHTML = h; el.classList.add("on"); document.body.style.overflow = "hidden";
}
function hideDetail() { $("detail").classList.remove("on"); document.body.style.overflow = ""; }
document.addEventListener("click", (e) => {
  const chip = e.target.closest(".chip");
  if (chip) { filter = chip.dataset.f; ss.set("liveFilter", filter); render(); return; }
  if (e.target.closest("a")) return; // Box ↗ links open ESPN, not the bet detail
  const c = e.target.closest(".card");
  if (c) { const id = c.dataset.id; if (location.hash === "#bet=" + encodeURIComponent(id)) showDetail(id); else location.hash = "bet=" + encodeURIComponent(id); $("detail").scrollTop = 0; }
});
window.addEventListener("hashchange", () => location.hash.startsWith("#bet=") ? showDetail(decodeURIComponent(location.hash.slice(5))) : hideDetail());
$("refresh").addEventListener("click", load);
$("sort").addEventListener("change", (e) => { sortBy = e.target.value; ss.set("liveSort", sortBy); render(); });
$("bookf").addEventListener("change", (e) => { bookF = e.target.value; ss.set("liveBook", bookF); render(); });
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { clearTimeout(timer); return; }
  if (!lastOk || Date.now() - lastOk > 20000) load(); else schedule();
});
setInterval(tickUpdated, 5000);
load();
</script></body></html>`;
}
export { escAttr };
