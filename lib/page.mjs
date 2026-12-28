// HTML for the /edges page. Pure function so it can be tested without Netlify.
import { BOOKS, PROP_CATALOG, PROP_LABELS, SPORTS, checkUrl, crowdNote, gradeFor, isFloor, needsVerify, openLink, stakeFor } from "./scan.mjs";
import { consLevel, consNote } from "./consensus.mjs";
import { ALERT_TYPES as LIVE_ALERT_TYPES } from "./live.mjs";
/** Alt and model fair prices side by side, for CHECK items (so you can see which number you'd be relying on). */
const sgn = (n) => (n > 0 ? `+${n}` : `${n}`);
const evp = (e) => `${e >= 0 ? "+" : ""}${(e * 100).toFixed(1)}%`;
export const bothFairs = (h) => h.modelFair == null ? "" : `<div class="fairs"><span><b>${h.fairSource === "Pin ladder" ? "Pin ladder" : "Pin alt"}</b> fair ${sgn(h.fair)} · EV ${evp(h.ev)} · win ${(h.priceWin * 100).toFixed(1)}%</span><span><b>Model</b> fair ${sgn(h.modelFair)} · EV ${evp(h.modelEv)} · win ${(h.modelWin * 100).toFixed(1)}%</span></div>`;
const FAIRS_CSS = `.fairs{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:6px;font-size:13px}.fairs span{border:1px solid var(--line);border-radius:8px;padding:6px 8px}`;
const crowdHtml = (h) => {
  const n = crowdNote(h);
  return n ? `<div class="${n.startsWith("VERIFY") ? "verify" : "flag event"}">${esc(n)}</div>` : "";
};
const consHtml = (h) => (consNote(h) ? `<div class="cons ${consLevel(h)}">${esc(consNote(h))}</div>` : "");
const CONS_CSS = `.cons{margin-top:4px;font-size:13px;font-weight:600}.cons.agree{color:var(--good)}.cons.weak{color:var(--muted)}
.cons.disagree{color:var(--hot)}.cons.none{color:var(--muted);font-weight:400}`;
const flagHtml = (flags) => (flags || []).map((f) => `<div class="flag ${f.level}">${esc(f.text)}</div>`).join("");
const FLAG_CSS = `.flag{margin-top:4px;font-size:13px;font-weight:600}.flag.conflict{color:var(--hot)}.flag.opposite{color:#b26a00}
.flag.same{color:var(--good)}.flag.lock{color:var(--good);font-weight:700}.flag.middle{color:var(--good)}.flag.gap{color:#b26a00}.flag.event{color:var(--muted);font-weight:400}.flag.note{color:var(--text);font-weight:400;font-style:italic}
.flag.news{color:#b26a00}.flag.injury{color:var(--text);font-weight:400}
@media (prefers-color-scheme:dark){.flag.opposite{color:#f0b354}}`;


const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fmt = (o) => (o > 0 ? `+${o}` : `${o}`);
const et = (t, opts) => new Date(t).toLocaleString("en-US", { timeZone: "America/New_York", ...opts });
const ago = (ms) => {
  const m = Math.round(ms / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m}m ago` : `${Math.floor(m / 60)}h ${m % 60}m ago`;
};

export const CSS = `:root{--bg:#f6f7f9;--card:#fff;--text:#15181d;--muted:#5d6570;--line:#e3e6ea;--good:#0a7a3f;--hot:#b3261e;--btn:#15181d;--btntext:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#0f1115;--card:#181b21;--text:#e8eaed;--muted:#9aa2ad;--line:#2a2f37;--good:#4cc38a;--hot:#ff7b72;--btn:#e8eaed;--btntext:#0f1115}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.4 -apple-system,system-ui,sans-serif}
main{max-width:640px;margin:0 auto;padding:16px;padding-top:max(16px,env(safe-area-inset-top));padding-bottom:max(16px,env(safe-area-inset-bottom))}h1{font-size:20px;margin:4px 0}
.status{color:var(--muted);font-size:13px;margin-bottom:14px}
ul{list-style:none;padding:0;margin:0;display:grid;gap:10px}
li{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px}
.top{display:flex;justify-content:space-between;gap:12px;font-size:16px}.pick{font-weight:500}
.ev{color:var(--good);font-weight:700;white-space:nowrap}li.hot .ev{color:var(--hot)}
${FLAG_CSS}
${CONS_CSS}
h2{font-size:16px;margin:22px 0 10px}
${FAIRS_CSS}
li.stale{opacity:.6}details.older{margin-top:12px}details.older>summary{color:var(--muted);font-size:14px;cursor:pointer;padding:6px 0}
details.older ul{margin-top:8px}
.closest{display:grid;grid-template-columns:1fr 1fr;gap:2px 12px;font-size:13px;color:var(--muted);margin:-6px 0 14px}.closest b{color:var(--text)}
.closest .cl{grid-column:1/-1;font-size:12px;text-transform:uppercase;letter-spacing:.04em}.closest>span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
h1{white-space:nowrap}header .actions{gap:6px}header .actions .btn2,header .actions button{white-space:nowrap;padding:8px 10px;font-size:14px}
.closest .pos{color:var(--good);font-weight:600}.closest .neg{color:var(--muted)}.closest small{font-size:12px}
details.closestbox{margin:-6px 0 14px}details.closestbox>summary{list-style:none;cursor:pointer}details.closestbox>summary::-webkit-details-marker{display:none}
details.closestbox .closest{margin:0}.closest .more{text-transform:none;letter-spacing:0}details.closestbox[open] .more{display:none}
ul.closelist{margin-top:8px;gap:6px}ul.closelist li{padding:8px 12px}ul.closelist .pick{font-size:14px}ul.closelist .pos{color:var(--good);font-weight:700}ul.closelist .neg{color:var(--muted);font-weight:600}ul.recent li{padding:10px 14px}ul.recent .pick{font-size:15px}
.verify{margin-top:4px;color:var(--hot);font-weight:600;font-size:14px}.mid{margin-top:4px}a.open{display:inline-block;margin-top:8px;font-weight:600;font-size:14px;color:var(--btntext);background:var(--btn);border-radius:8px;padding:6px 12px;text-decoration:none}a.open.alt{background:var(--card);color:var(--text);border:1px solid var(--line)}.sub{margin-top:2px;color:var(--muted);font-size:13px}
.empty{color:var(--muted);padding:24px 0;text-align:center}
header{display:flex;align-items:center;justify-content:space-between;gap:12px}
/* Phones: actions live in a bar at the bottom, clear of status overlays/notches at the top */
.bottombar{display:none}
@media (max-width:700px){
  header .actions{display:none !important}
  .bottombar{display:flex;gap:8px;position:fixed;left:0;right:0;bottom:0;z-index:10;padding:10px 16px max(10px,env(safe-area-inset-bottom));
    background:var(--bg);border-top:1px solid var(--line)}
  .bottombar{gap:6px}.bottombar>*{flex:1 1 0;min-width:0}.bottombar .btn2,.bottombar button{width:100%;text-align:center;padding:12px 4px;font-size:15px;white-space:nowrap}
  main{padding-bottom:calc(76px + env(safe-area-inset-bottom))}
}
form{margin:0}button{font:inherit;font-weight:600;font-size:15px;border:0;border-radius:10px;padding:9px 14px;background:var(--btn);color:var(--btntext);cursor:pointer}
button:disabled{opacity:.6}
.notice{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:8px 12px;margin-bottom:12px;font-size:14px}
.err{color:var(--hot);font-size:13px;margin:-8px 0 12px}
header .actions{display:flex;gap:8px}a.btn2,button.btn2{font:inherit;font-weight:600;font-size:15px;border:1px solid var(--line);border-radius:10px;padding:8px 12px;background:var(--card);color:var(--text);text-decoration:none}
fieldset{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px 14px 12px;margin:0 0 12px}
legend{font-weight:600;padding:0 4px}.hint{color:var(--muted);font-size:13px;margin:2px 0 8px}
label.chk{display:flex;align-items:center;gap:10px;padding:7px 0;border-top:1px solid var(--line)}label.chk:first-of-type{border-top:0}
input[type=checkbox]{width:20px;height:20px;accent-color:var(--good)}
.row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:6px 0}
input[type=number],select{font:inherit;width:96px;padding:6px 8px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--text)}
.save{display:flex;gap:10px;align-items:center;margin-top:4px}
`;

/** "Next scan in 11m (NBA)" / "Next scan 9:00 AM ET" from lastRun.nextScan; "" when unknown or already past. */
/** "Today: 41 scans · 0 edges · 0 alerts · best ML +1.2% · Spread +0.9% · Total +0.3% · Props +3.9%" */
export function todayText(t) {
  if (!t) return "";
  const names = { h2h: "ML", spreads: "Spread", totals: "Total", props: "Props" };
  const best = Object.entries(names).filter(([mk]) => t.best?.[mk]).map(([mk, n]) => {
    const b = t.best[mk];
    return `<span title="${esc(`${b.sport} · ${b.pick} @ ${b.book}`)}">${n} ${b.ev >= 0 ? "+" : ""}${(b.ev * 100).toFixed(1)}%</span>`;
  });
  return `Today: ${t.scans} scan${t.scans === 1 ? "" : "s"} · ${t.edgeKeys.length} edge${t.edgeKeys.length === 1 ? "" : "s"} · ${t.alerts} alert${t.alerts === 1 ? "" : "s"}` +
    (best.length ? ` · best ${best.join(" · ")}` : "");
}

export function nextScanText(ns, now) {
  const t = Date.parse(ns?.at || "");
  if (!Number.isFinite(t) || t <= now - 60e3) return "";
  const mins = Math.max(1, Math.round((t - now) / 60000));
  const when = mins <= 60 ? `in ${mins}m` : et(t, { hour: "numeric", minute: "2-digit" }) + " ET";
  return `Next scan ${when}${ns.sport ? ` (${esc(ns.sport)})` : ""}`;
}

/** Arbs & middles between two books (info only, never pushed): a collapsed list, best first. */
function arbsHtml(arbs, now) {
  // always shown, so "nothing found" is never mistaken for "not working"
  if (!arbs?.length) return `<div class="status" style="margin-top:14px"><b>Arbs &amp; middles</b> · none right now · checked every scan</div>`;
  const row = (a) => `<li><div class="top"><span class="pick"><small>${a.type === "arb" ? "Arb" : "Middle"}</small> ${esc(a.legs.map((l) => `${l.text} ${fmt(l.odds)} @ ${l.book}`).join(" + "))}</span><span class="ev">${a.type === "arb" ? "" : "EV "}+${(a.pct * 100).toFixed(1)}%</span></div>
  <div class="sub">${esc(a.text)}</div>
  <div class="sub">${esc(SPORTS[a.sportKey] || a.sportKey || "")} · ${esc(a.game)} · ${et(a.start, { weekday: "short", hour: "numeric", minute: "2-digit" })} ET · found ${ago(now - (a.at || now))} · check both books before betting</div></li>`;
  return `<details class="closestbox"><summary><h2 style="display:inline">Arbs &amp; middles</h2> <span class="sub">${arbs.length} · info only, not alerted</span></summary>
<p class="sub">Two books together: an arb pays the same either way; a middle can win both. Prices move fast, and betting both sides often gets accounts limited, so use sparingly.</p>
<ul class="recent">${arbs.slice(0, 20).map(row).join("\n")}</ul></details>`;
}

export function renderEdges({ today = null, edges, state, lastRun, now = Date.now(), token = "", scanned = false, shortcutBooks = new Set(), flagsFor = () => [], alerts = [], closest = null, arbs = [] }) {
  const sports = Object.values(edges || {});
  const rows = sports
    .flatMap((s) => s.hits.map((h) => ({ ...h, pulledAt: s.at })))
    .filter((h) => Date.parse(h.start) > now)
    .sort((a, b) => b.ev - a.ev);

  const STALE_MS = 15 * 60e3, OLD_MS = 60 * 60e3;
  const card = (h) => {
    const age = now - h.pulledAt;
    const pin = h.fairSource
      ? h.fairNote.replace(/ · CHECK:.*$/, "")
      : h.betterLine
      ? `Pin ${h.market === "spreads" && h.pinPoint > 0 ? "+" : ""}${h.pinPoint} ${fmt(h.pinPrice)} · better number`
      : `Pin ${fmt(h.pinPrice)}`;
    const href = openLink(h.bookKey, h.link, shortcutBooks);
    const chk = checkUrl("", token, h, h.pulledAt);
    const open = [
      chk ? `<a class="open" href="${esc(chk)}">Check price</a>` : "",
      href ? `<a class="${chk ? "open alt" : "open"}" href="${esc(href)}" target="_blank" rel="noopener">Open ${esc(h.book)}</a>` : "",
    ].join(" ");
    return `<li class="${[h.ev >= 0.05 ? "hot" : "", age >= STALE_MS ? "stale" : ""].join(" ").trim()}">
  <div class="top"><span class="pick">${esc(h.pick)} <b>${fmt(h.odds)}</b></span><span class="ev">${isFloor(h) ? "≥" : ""}+${(h.ev * 100).toFixed(1)}%</span></div>
  <div class="mid">${esc(h.book)} · fair ${fmt(h.fair)} · ${esc(pin)} · <b>Grade ${gradeFor(h)} · stake $${stakeFor(h)}</b></div>
  ${needsVerify(h) ? `<div class="verify">VERIFY: stale Pinnacle / injury?</div>` : ""}
  ${consHtml(h)}
  ${crowdHtml(h)}
  ${h.check ? `<div class="verify">CHECK: Pin alt and model disagree — not alerted, verify first</div>${bothFairs(h)}` : ""}
  ${h.unconfirmed ? `<div class="flag event">Waiting for the next scan to confirm (not alerted yet)</div>` : ""}
  ${flagHtml(flagsFor(h))}
  <div class="sub">${esc(h.sport)} · ${esc(h.game)} · ${et(h.start, { weekday: "short", hour: "numeric", minute: "2-digit" })} ET · seen ${ago(age)}${age >= STALE_MS ? " · <b>may be stale, check price</b>" : ""}</div>
  ${open}
</li>`;
  };
  // Fresh and 15–60 min old (greyed) edges show; older than an hour fold away (prices have likely moved).
  const recentRows = rows.filter((h) => now - h.pulledAt < OLD_MS);
  const oldRows = rows.filter((h) => now - h.pulledAt >= OLD_MS);
  const cards = recentRows.map(card);
  const older = oldRows.length
    ? `<details class="older"><summary>Older than 1 hour (${oldRows.length}) · prices have likely moved</summary><ul>${oldRows.map(card).join("\n")}</ul></details>`
    : "";

  // Closest misses: best EV per market from each sport's latest pull (last 2 hours, games not started).
  const groups = { h2h: "ML", spreads: "Spread", totals: "Total", props: "Props" };
  const bestBy = {};
  for (const c of Object.values(closest || {})) {
    if (now - c.at > 2 * 3600e3) continue;
    for (const [mk, b] of Object.entries(c.best || {})) {
      if (b && Date.parse(b.start) > now && (!bestBy[mk] || b.ev > bestBy[mk].ev)) bestBy[mk] = b;
    }
  }
  // Compact grid as the summary (long picks are cut off there); tap to expand one full line per market.
  const closestRows = Object.entries(groups).filter(([mk]) => bestBy[mk]).map(([mk, label]) => {
    const b = bestBy[mk];
    return { label, b, e: `${b.betterLine ? "≥" : ""}${b.ev >= 0 ? "+" : ""}${(b.ev * 100).toFixed(1)}%`, cls: b.ev > 0 ? "pos" : "neg" };
  });
  const closestHtml = closestRows.length
    ? `<details class="closestbox"><summary><div class="closest"><span class="cl">Closest this hour <span class="more">· tap for details</span></span>${closestRows.map(({ label, b, e, cls }) =>
        `<span><b>${label}</b> <span class="${cls}">${e}</span> <small>${esc(b.pick)} (${esc(b.book)})</small></span>`).join("")}</div></summary>
<ul class="closelist">${closestRows.map(({ label, b, e, cls }) => {
        const chk = checkUrl("", token, b, now);
        return `<li><div class="top"><span class="pick"><small>${label}</small> ${esc(b.pick)} <b>${fmt(b.odds)}</b> <small>@ ${esc(b.book)}</small></span><span class="${cls}">${e}</span></div>
  <div class="sub">${b.fair != null ? `fair ${fmt(b.fair)}${b.pinPrice != null ? ` (Pin ${fmt(b.pinPrice)})` : ""} · ` : ""}${esc(b.sport)}${b.game ? ` · ${esc(b.game)}` : ""} · ${et(b.start, { weekday: "short", hour: "numeric", minute: "2-digit" })} ET</div>
  ${chk ? `<a class="open alt" href="${esc(chk)}">Check price</a>` : ""}</li>`;
      }).join("\n")}</ul></details>`
    : "";

  // Alerts already sent for games that haven't started. Ones the latest scan no longer finds are marked,
  // so an alert can always be found and re-checked live.
  const openKeys = new Set(rows.map((h) => h.key));
  const recent = (alerts || []).filter((a) => Date.parse(a.start) > now);
  const recentHtml = recent.length ? `<h2>Recent alerts</h2><ul class="recent">${recent.map((a) => {
    const chk = checkUrl("", token, a, a.alertedAt);
    const live = openKeys.has(a.key);
    return `<li>
  <div class="top"><span class="pick">${esc(a.pick)} <b>${fmt(a.odds)}</b> <small>@ ${esc(a.book)}</small></span><span class="ev">${isFloor(a) ? "≥" : ""}+${(a.ev * 100).toFixed(1)}%</span></div>
  <div class="sub">${esc(a.sport)} · ${esc(a.game)} · ${et(a.start, { weekday: "short", hour: "numeric", minute: "2-digit" })} ET · alerted ${ago(now - a.alertedAt)} · ${live ? "still in latest scan" : "<b>not in latest scan</b>"}</div>
  ${consHtml(a)}
  ${crowdHtml(a)}
  ${flagHtml(flagsFor(a))}
  ${chk ? `<a class="open" href="${esc(chk)}">Check price</a>` : ""}
</li>`;
  }).join("\n")}</ul>` : "";

  const status = [
    lastRun?.at ? `Last scan ${ago(now - Date.parse(lastRun.at))}` : "No scans yet",
    nextScanText(lastRun?.nextScan, now),
    lastRun?.paused && now - Date.parse(lastRun.pausedAt) < 15 * 60e3 ? `<b>Paused: ${esc(lastRun.paused)}</b>` : "",
    state?.remaining != null ? `${state.remaining} Odds API credits` : "",
  ].filter(Boolean).join(" · ");

  // Problems from the last run (API errors), so a manual scan shows what went wrong.
  const errors = Object.entries({ ...(lastRun?.sports || {}), ...(lastRun?.props || {}) })
    .filter(([, v]) => /^error/.test(v))
    .map(([k, v]) => `${esc(SPORTS[k] || k)}: ${esc(v.replace(/^error: /, ""))} · Odds API problem, retries next scan`);
  const n = lastRun?.newHits?.length || 0;
  const notice = scanned
    ? `<div class="notice">Scan done · ${n ? `${n} new alert${n > 1 ? "s" : ""} sent` : "no new alerts"}</div>`
    : "";

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<link rel="apple-touch-icon" href="/apple-touch-icon.png"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Edges"><meta name="theme-color" content="#0a2e1a">
<title>Open edges</title>
<style>${CSS}</style></head><body><main>
<header><h1>Open edges</h1><div class="actions">
<a class="btn2" href="/best?token=${encodeURIComponent(token)}" aria-label="Best price lookup">Best $</a>
<a class="btn2" href="/live?token=${encodeURIComponent(token)}">Live</a>
<a class="btn2" href="/settings?token=${encodeURIComponent(token)}">Settings</a>
<a class="btn2" href="/edges?token=${encodeURIComponent(token)}" aria-label="Refresh page (no credits)">Refresh</a>
<form method="post" action="/edges?token=${encodeURIComponent(token)}" onsubmit="var b=this.querySelector('button');b.disabled=true;b.textContent='Scanning…'">
<button type="submit">Scan now</button></form></div></header>
<nav class="bottombar" aria-label="Actions">
<a class="btn2" href="/best?token=${encodeURIComponent(token)}">Best $</a>
<a class="btn2" href="/sgp?token=${encodeURIComponent(token)}">SGP</a>
<a class="btn2" href="/live?token=${encodeURIComponent(token)}">Live</a>
<a class="btn2" href="/settings?token=${encodeURIComponent(token)}" aria-label="Settings">⚙︎</a>
<a class="btn2" href="/edges?token=${encodeURIComponent(token)}" aria-label="Refresh page (no credits)">↻</a>
<form method="post" action="/edges?token=${encodeURIComponent(token)}" onsubmit="var b=this.querySelector('button');b.disabled=true;b.textContent='…'">
<button type="submit" aria-label="Scan now">Scan</button></form></nav>
<div class="status">${status}</div>
${errors.length ? `<div class="err">${errors.join("<br>")}</div>` : ""}
${notice}
${today ? `<div class="status today">${todayText(today)}</div>` : ""}
${cards.length ? `<ul>${cards.join("\n")}</ul>` : `<p class="empty">No open edges right now.</p>`}
${recentHtml}
${arbsHtml(arbs, now)}
${closestHtml}
${older}
</main>
<script>
// Home-screen app: the phone shows the page as it was when the app went to the background. Reload (GET, never a
// rescan) when it comes back after 30+ seconds, so new alerts are there without tapping anything.
(function(){var t=Date.now(),u="/edges?token=${encodeURIComponent(token)}";
function back(){if(Date.now()-t>30000)location.replace(u)}
document.addEventListener("visibilitychange",function(){if(document.visibilityState==="visible")back()});
window.addEventListener("pageshow",function(e){if(e.persisted)back()});})();
</script></body></html>`;
}

const HOURS = Array.from({ length: 25 }, (_, h) => [h, h === 0 || h === 24 ? "12 AM" : h === 12 ? "12 PM" : h < 12 ? `${h} AM` : `${h - 12} PM`]);
const chk = (name, label, on) =>
  `<label class="chk"><input type="checkbox" name="${name}"${on ? " checked" : ""}> ${esc(label)}</label>`;

/** Settings form. `cur` comes from currentSettings(); `custom` = settings have been saved from this page. */
export function renderSettings({ cur, token = "", saved = false, custom = false, open = "" }) {
  const t = encodeURIComponent(token);
  const hourLabel = (h) => (HOURS.find(([x]) => x === h) || [, `${h}`])[1];
  const hourSel = (name, val, lo, hi) =>
    `<select name="${name}">${HOURS.filter(([h]) => h >= lo && h <= hi)
      .map(([h, l]) => `<option value="${h}"${h === val ? " selected" : ""}>${l}</option>`).join("")}</select>`;
  const pctIn = (name, v) => `<input type="number" name="${name}" step="0.5" min="0" max="50" value="${+(v * 100).toFixed(2)}">`;
  const minIn = (name, v, max = 240) => `<input type="number" name="${name}" step="5" min="5" max="${max}" value="${v}">`;
  const toggle = (name, on, label = "") =>
    `<label class="tog"><input type="checkbox" name="${name}"${on ? " checked" : ""}>${label ? ` <span>${esc(label)}</span>` : ""}</label>`;
  const section = (title, summary, body, id = "") =>
    `<details${id ? ` id="${id}"` : ""}${id && id === open ? " open" : ""}><summary><span class="st">${title}</span><span class="sum">${summary}</span></summary><div class="body">${body}</div></details>`;
  const pct = (v) => `${+(v * 100).toFixed(1)}%`;

  const booksOn = Object.keys(BOOKS).filter((k) => !cur.booksOff.has(k));
  const sportsOn = Object.keys(SPORTS).filter((k) => cur.sports.has(k));
  const propsOn = Object.keys(PROP_CATALOG).filter((k) => cur.propSports.has(k));

  const alerts = section(
    "Alerts",
    `ML ${pct(cur.minEvMl)} · Spr ${pct(cur.minEvSpread)} · Tot ${pct(cur.minEvTotal)} · Props ${pct(cur.propMinEv)} · odds ${cur.minOddsMain} to +${cur.maxOdds}` +
      (Object.values(cur.bumps).some((b) => b > 0) ? ` · ${Object.entries(cur.bumps).filter(([, b]) => b > 0).map(([k, b]) => `${SPORTS[k]} +${pct(b)}`).join(", ")}` : ""),
    `<div class="hint">Alert when EV is at least:</div>
<div class="grid2">
<label class="cell"><span>Moneylines</span><span>${pctIn("min_ev_ml", cur.minEvMl)} %</span></label>
<label class="cell"><span>Spreads</span><span>${pctIn("min_ev_spread", cur.minEvSpread)} %</span></label>
<label class="cell"><span>Totals</span><span>${pctIn("min_ev_total", cur.minEvTotal)} %</span></label>
<label class="cell"><span>Props</span><span>${pctIn("prop_min_ev", cur.propMinEv)} %</span></label>
</div>
<div class="row"><span>Shortest odds to alert, main lines <small>(e.g. 150 = nothing shorter than −150; props unaffected)</small></span><span>− <input type="number" name="min_odds_main" step="10" min="100" max="1000" value="${Math.abs(cur.minOddsMain)}"></span></div>
<div class="row"><span>Longest odds to alert <small>(e.g. 200 = nothing longer than +200)</small></span><span>+ <input type="number" name="max_odds" step="10" min="100" max="500" value="${cur.maxOdds}"></span></div>
<div class="hint">Extra EV required by sport, added to the thresholds above (0 = none):</div>
<div class="grid2">
${Object.entries(SPORTS).map(([k, l]) => `<label class="cell"><span>${esc(l)}</span><span>+ ${pctIn(`bump_${k}`, cur.bumps[k])} %</span></label>`).join("\n")}
</div>
<div class="row"><span>Price alerts by the consensus <small>(no-vig average of the other books, Pinnacle counted twice; off = Pinnacle only, the original method)</small></span>${toggle("pricing_cons", cur.consPricing)}</div>
<div class="row"><span>Only alert when consensus agrees <small>(other books +3% or better at the same number; the rest stay on the edges page)</small></span>${toggle("cons_required", cur.consRequired)}</div>
<div class="row"><span>Alert on locks below threshold <small>(an open bet + the other side at another book that guarantees a profit)</small></span>${toggle("lock_alerts", cur.lockAlerts)}</div>
<div class="row"><span>Smallest lock to alert <small>($ guaranteed)</small></span><span>$ <input type="number" name="lock_min" step="0.25" min="0" max="100" value="${cur.lockMin}"></span></div>
<div class="row"><span>Confirm moneylines over two scans <small>(alert only if the edge holds)</small></span>${toggle("confirm_ml", cur.confirmMl)}</div>
<div class="row"><span>Separate alerts per scan <small>(rest go in one summary)</small></span><span><input type="number" name="max_each" step="1" min="1" max="20" value="${cur.maxEach}"></span></div>
<div class="row"><span>Delete alerts after <small>(0 = keep)</small></span><span><input type="number" name="ttl" step="1" min="0" max="240" value="${cur.ttl}"> min</span></div>`
  );

  const books = section(
    "Books",
    `${booksOn.length} of ${Object.keys(BOOKS).length} on${cur.shortcutBooks.size ? ` · ${cur.shortcutBooks.size} via Shortcut` : ""}`,
    `<div class="btable"><div class="bh"><span></span><span>On</span><span>Shortcut</span></div>
${Object.entries(BOOKS).map(([k, l]) => `<div class="br"><span>${esc(l)}</span>${toggle(`book_${k}`, !cur.booksOff.has(k))}${toggle(`sc_${k}`, cur.shortcutBooks.has(k))}</div>`).join("\n")}
</div>
<div class="hint">Off: the book is ignored and the next-best book takes the alert.<br>
Shortcut: for apps whose links open Safari (BetRivers). Make an iPhone Shortcut named "Open BetRivers" (etc.)
with one action, Open App → that book.</div>`
  );

  const sports = section(
    "Sports &amp; props",
    `${sportsOn.map((k) => SPORTS[k]).join(", ") || "none"}${propsOn.length ? ` · props: ${propsOn.map((k) => SPORTS[k]).join(", ")}` : ""}`,
    `<div class="chips">${Object.entries(SPORTS).map(([k, l]) => `<label class="chip"><input type="checkbox" name="sport_${k}"${cur.sports.has(k) ? " checked" : ""}> ${esc(l)}</label>`).join("")}</div>
${Object.entries(PROP_CATALOG).map(([sp, markets]) => `<div class="propgrp">
${toggle(`props_${sp}`, cur.propSports.has(sp), `${SPORTS[sp]} player props`)}
<div class="chips small">${Object.entries(markets).map(([k, [, name]]) => `<label class="chip"><input type="checkbox" name="prop_${k}"${cur.propMarkets.has(k) ? " checked" : ""}> ${esc(name)}</label>`).join("")}</div>
</div>`).join("\n")}
<div class="hint">Each prop type costs about 1 credit per game per check.</div>`
  );

  // Stakes first: the setting changed most often (since 12/25 its own section, not tucked into Schedule)
  const stakes = section(
    "Stakes",
    `Main lines $${cur.stakeMain} · props B/C $${cur.stakeProp} · A/A+ $${cur.stakePropA}`,
    `<div class="hint">Shown on every alert, edge card and Check price page. The grade comes from the EV at the price you bet.</div>
<div class="row"><span>Stake, main lines <small>($ per bet, flat; 0 = by EV tier)</small></span><span><input type="number" name="stake_main" step="5" min="0" max="1000" value="${cur.stakeMain}"></span></div>
<div class="row"><span>Stake, props B/C <small>($ per bet; 0 = by EV tier)</small></span><span><input type="number" name="stake_prop" step="5" min="0" max="1000" value="${cur.stakeProp}"></span></div>
<div class="row"><span>Stake, props A/A+ <small>($ per bet when EV is 6%+; since 12/17)</small></span><span><input type="number" name="stake_prop_a" step="5" min="0" max="1000" value="${cur.stakePropA}"></span></div>`,
    "stakes"
  );

  const schedule = section(
    "Schedule",
    `${hourLabel(cur.start)}–${hourLabel(cur.end)} ET · ${cur.tipMin}/${cur.nearMin}/${cur.farMin} min · props ${cur.propMin} min`,
    `<div class="row"><span>Scan from</span><span>${hourSel("start", cur.start, 0, 23)} to ${hourSel("end", cur.end, 1, 24)}</span></div>
<div class="hint">How often to check a sport (minutes, 5 is fastest). Faster uses more credits: 3 per sport per check.</div>
<div class="row"><span>Game within 1 hour</span><span>${minIn("tip_min", cur.tipMin)} min</span></div>
<div class="row"><span>Game within 4 hours</span><span>${minIn("near_min", cur.nearMin)} min</span></div>
<div class="row"><span>Further out</span><span>${minIn("far_min", cur.farMin, 480)} min</span></div>
<div class="row"><span>Player props</span><span>${minIn("prop_min", cur.propMin, 480)} min</span></div>
<div class="row"><span>Daily cap <small>(credits/day, 0 = off)</small></span><span><input type="number" name="daily_cap" step="100" min="0" max="20000" value="${cur.dailyCap}"></span></div>
<div class="row"><span>Better-number checks <small>(credits/day, 0 = off)</small></span><span><input type="number" name="alt_cap" step="10" min="0" max="1000" value="${cur.altCap}"></span></div>
<div class="row"><span>Start props</span><span><input type="number" name="prop_window" step="1" min="1" max="36" value="${cur.propWindow}"> h before</span></div>`
  );

  const liveOn = Object.entries(LIVE_ALERT_TYPES).filter(([k]) => cur.liveAlerts?.[k]);
  const live = section(
    "Live tracker alerts",
    liveOn.length ? liveOn.map(([, a]) => a.label.replace(/ \(.*\)$/, "")).join(" · ") : "off",
    `<div class="hint">Pushover alerts from /live while a game with open bets is live (checked every 2 min). One alert per leg and event.</div>
${Object.entries(LIVE_ALERT_TYPES).map(([k, a]) => `<div class="row"><span>${esc(a.label)}</span>${toggle(`live_${k}`, !!cur.liveAlerts?.[k])}</div>`).join("\n")}`
,
    "live"
  );

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<link rel="apple-touch-icon" href="/apple-touch-icon.png"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Edges"><meta name="theme-color" content="#0a2e1a">
<title>Line alert settings</title>
<style>${CSS}
details{background:var(--card);border:1px solid var(--line);border-radius:12px;margin-bottom:10px}
summary{list-style:none;cursor:pointer;padding:13px 14px;display:flex;flex-direction:column;gap:2px}
summary::-webkit-details-marker{display:none}
.st{font-weight:600;font-size:16px;display:flex;justify-content:space-between}
.st::after{content:"▾";color:var(--muted);font-size:14px}
details[open] .st::after{content:"▴"}
.sum{color:var(--muted);font-size:13px}
.body{padding:0 14px 12px;border-top:1px solid var(--line)}
.body .hint{margin-top:10px}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:6px 0 4px}
.cell{display:flex;justify-content:space-between;align-items:center;gap:6px;border:1px solid var(--line);border-radius:10px;padding:6px 8px}
.cell input{width:64px}
small{color:var(--muted)}
.btable{margin-top:8px}.bh,.br{display:grid;grid-template-columns:1fr 56px 76px;align-items:center;padding:7px 0}
.bh{color:var(--muted);font-size:12px;text-transform:uppercase;letter-spacing:.04em;padding:4px 0}
.br{border-top:1px solid var(--line)}.bh span:not(:first-child),.br .tog{justify-self:center}
.tog{display:inline-flex;align-items:center;gap:8px}
.chips{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:10px}
.chips.small{grid-template-columns:repeat(2,1fr);margin:8px 0 0}
.chip input,.tog input{flex-shrink:0}.chip{display:flex;align-items:center;gap:8px;border:1px solid var(--line);border-radius:10px;padding:8px;font-size:14px}
.propgrp{margin-top:14px;padding-top:12px;border-top:1px solid var(--line)}.propgrp>.tog{font-weight:600}
.savebar{position:sticky;bottom:0;padding:10px 0 max(10px,env(safe-area-inset-bottom));background:var(--bg);display:flex;gap:10px;align-items:center}
.savebar button{flex:1;font-size:16px;padding:12px}
.reset{margin-top:14px;text-align:center}.reset button{background:none;color:var(--muted);text-decoration:underline;font-weight:400;padding:4px}
</style></head><body><main>
<header><h1>Settings</h1><div class="actions" style="display:flex !important"><a class="btn2" href="/live?token=${t}">Live</a><a class="btn2" href="/edges?token=${t}">Edges</a></div></header>
<div class="status">Tap a section to change it. Applies from the next scan.</div>
${saved ? `<div class="notice">Saved.</div>` : ""}
<form method="post" action="/settings?token=${t}${open ? `&open=${encodeURIComponent(open)}` : ""}">
${alerts}
${stakes}
${books}
${sports}
${schedule}
${live}
<div class="savebar"><button type="submit">Save</button></div>
</form>
${custom ? `<form class="reset" method="post" action="/settings?token=${t}&reset=1" onsubmit="return confirm('Go back to the Netlify environment variable values?')">
<button type="submit">Reset to Netlify values</button></form>` : ""}
</main></body></html>`;
}

const prob = (o) => (o < 0 ? -o / (-o + 100) : 100 / (o + 100));
const signed = (n) => (n > 0 ? `+${n}` : `${n}`);

/**
 * /check page. `then` = values from the alert (query params); `result` = recheck() output, or null with `error`.
 */
export function renderCheck({ then, result, error = null, token = "", now = Date.now(), minEv = 0.03, book = "", pick = "", game = "", start = null, shortcutBooks = new Set(), flags = [] }) {
  const t = encodeURIComponent(token);
  const age = then.at ? ago(now - then.at) : "";
  const h = result?.status === "ok" ? result.hit : null;
  let verdict, cls;
  if (error) [verdict, cls] = [`Couldn't re-check: ${esc(error)}`, "bad"];
  else if (result?.status === "started") [verdict, cls] = ["Game has started", "bad"];
  else if (result?.status === "nopin") [verdict, cls] = ["Pinnacle isn't offering this market now — no fair price", "bad"];
  else if (result?.status === "nocons") [verdict, cls] = ["Fewer than 3 other books price this number now — no consensus fair price", "bad"];
  else if (!h) [verdict, cls] = [`${esc(book)} no longer offers this line (or its number is now worse than Pinnacle's)`, "bad"];
  else if (h.ev >= minEv) [verdict, cls] = [`Still +EV · ${isFloor(h) ? "≥" : ""}+${(h.ev * 100).toFixed(1)}%<div class="stake">Grade ${gradeFor(h)} · stake $${stakeFor(h)}</div>${needsVerify(h) ? `<div class="vfy">VERIFY: stale Pinnacle / injury?</div>` : ""}`, "good"];
  else if (h.ev >= 0) [verdict, cls] = [`Thin · +${(h.ev * 100).toFixed(1)}% (below your ${(minEv * 100).toFixed(1)}%)<div class="stake">Skip, or at most $5</div>`, "warn"];
  else [verdict, cls] = [`Gone · ${(h.ev * 100).toFixed(1)}% EV — don't bet`, "bad"];

  const why = [];
  if (h) {
    if (then.point != null && h.point !== then.point) why.push(`${esc(book)} moved its number: ${then.point} → ${h.point}`);
    if (h.odds !== then.odds) why.push(`${esc(book)} price moved: ${signed(then.odds)} → ${signed(h.odds)}`);
    const dp = prob(h.fair) - prob(then.fair);
    if (Math.abs(dp) >= 0.005) why.push(`${h.fairSource === "consensus" ? "The consensus" : "Pinnacle"} moved ${dp > 0 ? "toward" : "against"} this side: fair ${signed(then.fair)} → ${signed(h.fair)}`);
    if (!why.length) why.push("Nothing meaningful moved since the alert.");
    if (h.fairSource) {
      why.push(`Fair at this number: ${esc(h.fairNote.replace(/ · CHECK:.*$/, ""))}`);
      if (h.check) why.push(`<b>CHECK: Pin alt and model disagree.</b>${bothFairs(h)}`);
    } else if (h.betterLine) {
      why.push("Better number than Pinnacle's: EV shown is a floor (no alt price available).");
    }
    if (h.pinUpdated) why.push(`Pinnacle's price last changed ${ago(now - Date.parse(h.pinUpdated))}.`);
  }

  const row = (label, a, b) => `<div class="row"><span>${label}</span><span class="cmp"><span class="then">${a}</span><span class="now">${b}</span></span></div>`;
  const evTxt = (e) => (e == null ? "—" : `${(e * 100).toFixed(1)}%`);
  const label = h?.pick || pick;
  const openHref = openLink(then.bookKey, h?.link, shortcutBooks);

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<link rel="apple-touch-icon" href="/apple-touch-icon.png"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="theme-color" content="#0a2e1a">
<title>Check price</title>
<style>${CSS}
.verdict{border-radius:12px;padding:14px;font-size:18px;font-weight:700;margin:10px 0 12px;border:1px solid var(--line);background:var(--card)}
${FLAG_CSS}
.flags{margin:-4px 0 12px}.flags .flag{font-size:15px;margin-top:6px}
${FAIRS_CSS}
${CONS_CSS}
.verdict .stake{font-size:16px;color:var(--text);margin-top:4px}.verdict .vfy{font-size:14px;color:var(--hot);margin-top:4px}
.verdict.good{color:var(--good)}.verdict.bad{color:var(--hot)}.verdict.warn{color:#b26a00}
@media (prefers-color-scheme:dark){.verdict.warn{color:#f0b354}}
.cmp{display:flex;gap:14px;font-variant-numeric:tabular-nums}.then{color:var(--muted);min-width:64px;text-align:right}.now{font-weight:600;min-width:64px;text-align:right}
.why{margin:0;padding-left:18px;color:var(--text)}.why li{background:none;border:0;padding:2px 0;border-radius:0}
a.open.big{display:block;text-align:center;font-size:17px;padding:12px;margin-top:10px}
</style></head><body><main>
<header><h1>Check price</h1><div class="actions"><a class="btn2" href="/edges?token=${t}">Edges</a></div></header>
<div class="status">${SPORTS[then.sportKey] ? `<b>${esc(SPORTS[then.sportKey])}</b> · ` : ""}${esc(label)} @ ${esc(book)}${game ? ` · ${esc(game)}` : ""}${start ? ` · ${et(start, { weekday: "short", hour: "numeric", minute: "2-digit" })} ET` : ""}</div>
<div class="verdict ${cls}">${verdict}${h && consNote(h) ? `<div class="cons ${consLevel(h)}">${esc(consNote(h))}</div>` : ""}</div>
${flags.length ? `<div class="flags">${flagHtml(flags)}</div>` : ""}
<fieldset><legend>Alert ${age ? `(${age})` : ""} → now</legend>
${row(`${esc(book)} price`, then.odds != null ? signed(then.odds) : "—", h ? signed(h.odds) : "—")}
${then.point != null || h?.point != null ? row("Line", then.point ?? "—", h?.point ?? "—") : ""}
${row(then.pricing === "consensus" || h?.fairSource === "consensus" ? "Fair (consensus)" : "Fair (no-vig Pin)", then.fair != null ? signed(then.fair) : "—", h ? signed(h.fair) : "—")}
${row("Pinnacle price", then.pinPrice != null ? signed(then.pinPrice) : "—", h?.pinPrice != null ? signed(h.pinPrice) : "—")}
${row("EV", evTxt(then.ev), h ? evTxt(h.ev) : "—")}
${row("Grade · stake", then.ev != null && then.odds != null ? `${gradeFor(then)} · $${stakeFor(then)}` : "—", h && h.ev >= minEv ? `${gradeFor(h)} · $${stakeFor(h)}` : h ? "skip" : "—")}
</fieldset>
${why.length ? `<fieldset><legend>What changed</legend><ul class="why">${why.map((w) => `<li>${w}</li>`).join("")}</ul></fieldset>` : ""}
${openHref ? `<a class="open big ${cls === "good" ? "" : "alt"}" href="${esc(openHref)}" target="_blank" rel="noopener">Open ${esc(book)}</a>` : ""}
<a class="open alt big" href="" onclick="location.reload();return false">Re-check (1 credit)</a>
</main></body></html>`;
}

/**
 * /shadow: paper test of the Pinnacle method vs the consensus method. Summary table per method and market group,
 * then the most recent logged edges. Nothing here alerts or stakes; results are at a flat 1 unit.
 */
export function renderShadow({ summary = [], recent = [], token = "", now = Date.now(), since = null, startedAt = null, allRules = false }) {
  const t = encodeURIComponent(token);
  const pct = (x) => (x == null ? "—" : `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)}%`);
  const u = (x) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}u`;
  const row = (s) => `<tr><td><b>${s.method === "consensus" ? "Consensus" : "Pinnacle"}</b></td><td>${esc(s.group)}</td><td>${s.bets}</td><td>${pct(s.avgEv)}</td>
<td>${pct(s.consClv)} <small>${s.consN ? `${s.consBeat}/${s.consN}` : ""}</small></td><td>${pct(s.pinClv)} <small>${s.pinN ? `${s.pinBeat}/${s.pinN}` : ""}</small></td>
<td>${s.group === "props" ? "<small>n/a</small>" : `${s.record} <small>${s.settled ? u(s.units) : ""}</small>`}</td><td>${s.roi == null ? "—" : pct(s.roi)}</td></tr>`;
  const line = (e) => `<li><div class="top"><span class="pick"><small>${e.method === "consensus" ? "CONS" : "PIN"}</small> ${esc(e.player ? `${e.player} ${e.side} ${e.point}` : e.market === "h2h" ? `${e.side} ML` : `${e.side} ${e.point > 0 && e.market === "spreads" ? "+" : ""}${e.point ?? ""}`)} <b>${fmt(e.odds)}</b> <small>@ ${esc(e.book)}</small></span><span class="pos">${pct(e.ev)}</span></div>
<div class="sub">${esc(e.sport)} · ${esc(e.game || "")} · ${et(e.start, { weekday: "short", hour: "numeric", minute: "2-digit" })} ET · fair ${fmt(e.fair)}${e.closedAt ? ` · close: cons ${e.consClose != null ? fmt(e.consClose) : "—"} (${pct(e.consClv)}), Pin ${e.pinClose != null ? fmt(e.pinClose) : "—"} (${pct(e.pinClv)})` : ""}${e.result ? ` · <b>${e.result}</b>` : ""}</div></li>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Paper test</title><style>${CSS}
table{width:100%;border-collapse:collapse;font-size:13px;background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden}
th,td{padding:7px 6px;text-align:left;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--muted);font-weight:600;font-size:12px}
.wrap{overflow-x:auto;margin-bottom:14px}.pos{color:var(--good);font-weight:600}h2{font-size:16px;margin:18px 0 8px}ul.recent li{padding:10px 12px}
</style></head><body><main>
<header><h1>Paper test</h1><div class="actions"><a class="btn2" href="/edges?token=${t}">Edges</a></div></header>
<div class="status">Pinnacle method vs consensus method${allRules ? " · all rows (incl. before the 11/18 fix)" : startedAt ? ` · same rules since ${et(startedAt, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} ET` : ""}${since ? ` · since ${et(since, { month: "short", day: "numeric" })}` : ""}.
Both methods: flat 3%, same odds window, every book, no confirmation, no sport extras; each edge scored against BOTH closes.
No alerts, no stakes: flat 1 unit per edge, first price seen.
CLV columns: average and how many beat that close. Props can't be settled automatically (no stats feed).</div>
<div class="wrap"><table><tr><th>Method</th><th>Markets</th><th>Edges</th><th>Avg EV</th><th>CLV vs consensus close</th><th>CLV vs Pin close</th><th>Record (units)</th><th>ROI</th></tr>
${summary.length ? summary.map(row).join("\n") : `<tr><td colspan="8" class="empty">Nothing logged yet.</td></tr>`}</table></div>
<h2>Latest logged edges</h2>
${recent.length ? `<ul class="recent">${recent.map(line).join("\n")}</ul>` : `<p class="empty">None yet.</p>`}
</main></body></html>`;
}
