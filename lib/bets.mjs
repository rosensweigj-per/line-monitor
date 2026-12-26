// "Already bet" flags from the Bet Tracker Google Sheet, tab "Pending" (a live view of open bets on the
// Bets tab; settled bets drop off automatically; A2 reads "none" when there are none). READ-ONLY by design:
// the only Google calls are an OAuth token request with the spreadsheets.readonly scope and a
// values GET. Nothing in this file (or anywhere in the monitor) writes to the sheet.
import { createSign } from "node:crypto";
import { BOOKS, BOOK_SHORT, PROP_LABELS, dec, stakeFor } from "./scan.mjs";

export const DEFAULT_SHEET_ID = "1-B7rhvOf9bto3u-P_cgtyBJ2I87n13i9bbtxvANyWrY";
export const READONLY_SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly";
const CACHE_MS = 2 * 60e3;

/** The sheet's gameKey for a monitor hit: oddsApiEventId|market|side|point (point blank for moneylines). */
export function gameKeyFor(h) {
  const side = h.player ? `${h.player} ${h.side}` : h.side;
  const point = h.market === "h2h" || h.point == null ? "" : String(h.point);
  return [h.eventId, h.market, side, point].join("|");
}

function parseKey(k) {
  const [eventId, market, side, point] = String(k || "").split("|");
  if (!eventId || !market || !side) return null;
  const m = side.match(/^(.*) (Over|Under)$/);
  const isProp = market.startsWith("player_") || market.startsWith("team_totals") || market.startsWith("alternate_team_totals");
  return {
    eventId, market, side,
    // for props (and team totals) the "side" is "Player|Team Over|Under": split so the opposite side is the same player's/team's other half
    player: isProp && m ? m[1] : "",
    ou: m ? m[2] : "",
    point: point === "" || point == null ? null : Number(point),
  };
}

/** "theScore Bet", "DraftKings", "Hard Rock Bet" ... -> monitor book key (or "" if unknown). */
export function bookKeyFromName(name) {
  const norm = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const n = norm(name);
  for (const variant of [n, n.replace(/(sportsbook|bet)$/, ""), n.replace(/sportsbook$/, "")]) {
    for (const [k, label] of Object.entries(BOOKS)) if (variant && (norm(k) === variant || norm(label) === variant)) return k;
  }
  return "";
}

/** Sheet values (rows of strings, header first) -> open (pending) bets that carry a gameKey. Columns found by header name. */
export function parseOpenBets(values) {
  if (!values?.length) return [];
  const head = values[0].map((h) => String(h).trim());
  const col = (name) => head.indexOf(name);
  const c = {
    id: col("id"), book: col("book"), odds: col("odds"), stake: col("stake"), status: col("status"),
    gameKey: col("gameKey"), funding: col("funding"), sheetRow: col("sheetRow"), sport: col("sport"),
    payout: col("potentialPayout"), legs: col("legs"),
  };
  if (c.gameKey < 0) return [];
  const out = [];
  for (const r of values.slice(1)) {
    // Open = pending or blank (the Pending tab only lists those; settled statuses are skipped defensively).
    const status = c.status < 0 ? "" : String(r[c.status] || "").trim().toLowerCase();
    if (status && status !== "pending") continue;
    const key = parseKey(r[c.gameKey]);
    if (!key) continue;
    out.push({
      ...key,
      id: r[c.id] || "",
      book: r[c.book] || "",
      bookKey: bookKeyFromName(r[c.book]),
      odds: Number(r[c.odds]),
      stake: Number(String(r[c.stake] ?? "").replace(/[$,]/g, "")) || 0,
      bonus: c.funding >= 0 && String(r[c.funding] || "").trim().toLowerCase() === "bonus",
      payout: c.payout >= 0 ? Number(String(r[c.payout] ?? "").replace(/[$,]/g, "")) || 0 : 0,
      legs: c.legs >= 0 ? Number(r[c.legs]) || 1 : 1,
      sheetRow: c.sheetRow >= 0 ? r[c.sheetRow] || "" : "",
      sport: c.sport >= 0 ? r[c.sport] || "" : "",
      gameKey: String(r[c.gameKey]).trim(),
    });
  }
  return out;
}

/**
 * Leans tab values (header first) -> leans that carry a gameKey (column "gameKey", R). sheetRow is the Leans row
 * number (header = row 1). Used only to capture closing lines; leans never alert.
 */
export function parseLeans(values) {
  if (!values?.length) return [];
  const head = values[0].map((h) => String(h).trim());
  const c = { id: head.indexOf("id"), sport: head.indexOf("sport"), gameKey: head.indexOf("gameKey"), bet: head.indexOf("bet (Y/N)") };
  if (c.gameKey < 0) return [];
  const out = [];
  values.slice(1).forEach((r, i) => {
    const key = parseKey(r[c.gameKey]);
    if (!key) return;
    out.push({
      ...key, kind: "lean",
      id: (c.id >= 0 && r[c.id]) || `lean_row${i + 2}`,
      sheetRow: String(i + 2),
      sport: c.sport >= 0 ? r[c.sport] || "" : "",
      bet: c.bet >= 0 ? String(r[c.bet] || "").trim().toUpperCase() === "Y" : false,
      book: "", bookKey: "", odds: NaN, stake: 0,
      gameKey: String(r[c.gameKey]).trim(),
    });
  });
  return out;
}

/** Leans with a gameKey from BET_TRACKER_LEANS_URL (published Leans tab, either link form), cached 2 min. Never throws. */
export async function loadLeans(store, env, now = Date.now()) {
  let url = String(env("BET_TRACKER_LEANS_URL") || "").trim();
  if (!url) return { leans: [], off: true };
  url = url.replace("/pubhtml", "/pub");
  if (!/[?&]output=csv/.test(url)) url += (url.includes("?") ? "&" : "?") + "output=csv";
  let cached = null;
  try {
    cached = await store.get("leansCache", { type: "json" });
    if (cached && cached.url === url && now - cached.at < CACHE_MS) return { leans: cached.leans };
    const leans = parseLeans(await fetchCsvValues(url));
    await store.setJSON("leansCache", { at: now, url, leans });
    return { leans };
  } catch (e) {
    return { leans: cached?.url === url ? cached.leans : [], error: e.message };
  }
}

const signed = (n) => (n > 0 ? `+${n}` : `${n}`);
const money = (n) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
const stakeTxt = (b) => `${money(b.stake)}${b.bonus ? " bonus" : ""}`;
function describe(b) {
  const label = PROP_LABELS[b.market] ? ` ${PROP_LABELS[b.market]}` : "";
  const what = b.market === "h2h" ? `${b.side} ML` : b.point != null ? `${b.side} ${b.market === "spreads" ? signed(b.point) : b.point}${label}` : b.side;
  return `${what}${Number.isFinite(b.odds) ? ` ${signed(b.odds)}` : ""}`;
}

// ---------- locks, middles and gaps against an open bet on the other side (info only) ----------

const money2 = (n) => `${n < 0 ? "−" : "+"}$${Math.abs(n).toFixed(2)}`;
const usd2 = (n) => `$${n.toFixed(2)}`;
const isWhole = (x) => Number.isFinite(x) && Number.isInteger(x);
const lastWord = (t) => String(t || "").trim().split(/\s+/).pop();

/** Open bet's side as short text: "Under 2.5", "Celtics -2.5", "Celtics ML". */
function sideText(b) {
  if (b.market === "h2h") return `${b.side} ML`;
  if (b.market === "spreads") return `${b.side} ${signed(b.point)}`;
  return `${b.ou || b.side} ${b.point}`;
}
/** What the open bets pay if they win (net of their stakes) and lose if they lose. Bonus bets: payout is net, loss is 0. */
function heldTotals(bets) {
  let win = 0, loss = 0, stake = 0;
  for (const b of bets) {
    const pay = b.payout > 0 ? b.payout : b.bonus ? b.stake * (dec(b.odds) - 1) : b.stake * dec(b.odds);
    win += b.bonus ? pay : pay - b.stake;
    if (!b.bonus) loss += b.stake;
    stake += b.stake;
  }
  return { win, loss, stake };
}
/** Integers strictly inside (lo, hi), as text: "exactly 2", "2 or 3", "2 to 5". */
function windowText(lo, hi, fmt = (v) => String(v)) {
  const vals = [];
  for (let v = Math.floor(lo) + 1; v < hi && vals.length < 50; v++) if (v > lo) vals.push(v);
  if (!vals.length) return "";
  if (vals.length === 1) return `exactly ${fmt(vals[0])}`;
  if (vals.length === 2) return `${fmt(vals[0])} or ${fmt(vals[1])}`;
  return `${fmt(vals[0])} to ${fmt(vals.at(-1))}`;
}

/**
 * Lock / middle / gap math for an alert `h` (odds, point, side) against open bets on the opposite side of the same
 * market at another book (`held`, same number or not), with `stake` the alert's flat stake. Returns flags.
 *  - same number: lock if both outcomes can be made positive (equal-profit stake S2* = (heldWin + heldLoss) / d2);
 *    otherwise "possible hedge" with the worst case at the flat stake.
 *  - different numbers: middle (a window where both win) or gap (a window where both lose), with the outcomes outside it.
 */
export function hedgeFlags(h, held, stake) {
  const singles = held.filter((b) => (b.legs || 1) <= 1);
  if (!singles.length || !Number.isFinite(h.odds)) return [];
  const d2 = dec(h.odds), S2 = stake;
  const groups = new Map();
  for (const b of singles) { const k = String(b.point ?? ""); groups.set(k, [...(groups.get(k) || []), b]); }
  const out = [];
  for (const bets of groups.values()) {
    const b0 = bets[0];
    const { win, loss, stake: S1 } = heldTotals(bets);
    const bk = BOOK_SHORT[b0.bookKey] || b0.book;
    const desc = `${bk} ${sideText(b0)} ${bets.map((b) => signed(b.odds)).filter((x, i, a) => a.indexOf(x) === i).join("/")} (${usd2(S1).replace(".00", "")}${bets.some((b) => b.bonus) ? " bonus" : ""})`;
    const heldWins = win - S2, newWins = S2 * (d2 - 1) - loss;
    const myText = h.market === "h2h" ? `${h.side} ML` : h.market === "spreads" ? `${h.side} ${signed(h.point)}` : `${h.side} ${h.point}`;
    const voids = h.market.startsWith("player_") ? " · voids if he sits" : "";
    // relation between the two numbers
    let rel = "same", lo, hi, fmt;
    if (h.market === "spreads") {
      // margin m = held team minus alert team; held covers m > -pb; alert covers m < ph
      const s = h.point + b0.point;
      if (s > 0) { rel = "middle"; lo = -b0.point; hi = h.point; } else if (s < 0) { rel = "gap"; lo = h.point; hi = -b0.point; }
      fmt = (m) => (m > 0 ? `${lastWord(b0.side)} by ${m}` : m < 0 ? `${lastWord(h.side)} by ${-m}` : "a tie");
    } else if (h.market !== "h2h" && h.point !== b0.point) {
      const newOver = /^over$/i.test(h.side);
      const [o, u] = newOver ? [h.point, b0.point] : [b0.point, h.point]; // the Over line and the Under line
      if (o < u) { rel = "middle"; lo = o; hi = u; } else { rel = "gap"; lo = u; hi = o; }
    }
    const pushAt = [...new Set([h.point, b0.point].filter((x) => h.market !== "h2h" && h.market !== "spreads" && isWhole(x)))];
    const push = pushAt.length ? ` · push at ${pushAt.join(" / ")}` : "";
    if (rel === "same") {
      const s2star = (win + loss) / d2, lock = win - s2star;
      if (lock >= 0.005) {
        out.push({ level: "lock", lock: Math.round(lock * 100) / 100, stakeEq: Math.round(s2star * 100) / 100,
          text: `🔒 Lock with your ${desc}: bet ${usd2(S2).replace(".00", "")} here → ${money2(heldWins)} / ${money2(newWins)} · or ${usd2(Math.round(s2star * 100) / 100)} → ${money2(lock)} either way${push}${voids}` });
      } else {
        const worstHeld = heldWins <= newWins;
        out.push({ level: "opposite", text: `⚠ You have the other side (${desc}) — possible hedge · no lock · worst case ${money2(Math.min(heldWins, newWins))} if ${worstHeld ? sideText(b0) : myText} wins${push}` });
      }
    } else if (rel === "middle") {
      const both = win + S2 * (d2 - 1);
      out.push({ level: "middle", text: `↔ Middle with your ${desc}: both win at ${windowText(lo, hi, fmt)} (${money2(both)}) · otherwise ${money2(heldWins)} / ${money2(newWins)}${push}${voids}` });
    } else {
      const w = windowText(lo, hi, fmt);
      out.push({ level: "gap", text: `⚠ Gap with your ${desc}: ${w ? `both lose at ${w} (${money2(-loss - S2)})` : "no number loses both"} · otherwise ${money2(heldWins)} / ${money2(newWins)}${push}` });
    }
  }
  return out;
}

/** Would this hit plus the opposite bet `b` leave a window where both win? */
export function isMiddle(h, b) {
  if (h.market === "h2h" || h.point == null || b.point == null) return false;
  if (h.market === "spreads") return h.point + b.point > 0; // e.g. +3.5 here, other side -2.5 -> lands on 3 wins both
  const over = h.side === "Over" ? h.point : b.point;
  const under = h.side === "Over" ? b.point : h.point;
  return over < under; // Over 219.5 + Under 221.5 -> 220 or 221 wins both
}

/**
 * Flags for one hit against open bets. Never suppresses anything; returns [{ level, text }], most serious first.
 * levels: "conflict" (other side at the SAME book), "opposite", "same", "event" (same game, other market/player).
 */
export function betFlags(h, open, stake = null) {
  if (!open?.length || !h?.eventId) return [];
  const nm = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const mySide = nm(h.player ? `${h.player} ${h.side}` : h.side);
  const sameGame = open.filter((b) => b.eventId === h.eventId);
  if (!sameGame.length) return [];
  const sameMarket = sameGame.filter((b) => b.market === h.market && (!h.player || nm(b.player) === nm(h.player)));
  const same = sameMarket.filter((b) => nm(b.side) === mySide);
  const opp = sameMarket.filter((b) => nm(b.side) !== mySide);
  const other = sameGame.filter((b) => !sameMarket.includes(b));
  const flags = [];

  const conflict = opp.filter((b) => b.bookKey && b.bookKey === h.bookKey);
  if (conflict.length) {
    flags.push({ level: "conflict", text: `⛔ Other side already at ${h.book}: ${conflict.map((b) => `${describe(b)} ${stakeTxt(b)}`).join(", ")} — never opposite sides at one book` });
  }
  const oppElsewhere = opp.filter((b) => !conflict.includes(b));
  if (oppElsewhere.length) {
    // the math: lock / middle / gap with the alert's flat stake (or the old wording if there's no price to work with)
    const math = Number.isFinite(h.odds) ? hedgeFlags(h, oppElsewhere, stake ?? stakeFor(h)) : [];
    if (math.length) flags.push(...math);
    else {
      const middle = oppElsewhere.some((b) => isMiddle(h, b));
      flags.push({ level: "opposite", text: `⚠ You have the other side (${oppElsewhere.map((b) => `${b.book} ${describe(b)} ${stakeTxt(b)}`).join(", ")}) — possible ${middle ? "middle/hedge" : "hedge"}` });
    }
  }
  if (same.length) {
    const cash = same.filter((b) => !b.bonus).reduce((s, b) => s + b.stake, 0);
    const bonus = same.filter((b) => b.bonus).reduce((s, b) => s + b.stake, 0);
    const amt = [cash ? money(cash) : "", bonus ? `${money(bonus)} bonus` : ""].filter(Boolean).join(" + ");
    flags.push({ level: "same", text: `✓ You have ${amt} on this (${same.map((b) => `${b.book} ${describe(b).replace(/^.* (?=[+-]\d+$)/, "")}${b.point != null && b.point !== h.point ? ` at ${b.market === "spreads" ? signed(b.point) : b.point}` : ""}`).join(", ")})` });
  }
  if (other.length) {
    flags.push({ level: "event", text: `ℹ Also on this game: ${other.map((b) => `${describe(b)} (${b.book})`).join(", ")}` });
  }
  return flags;
}

// ---------- Google Sheets (read-only) ----------

/** Service-account credentials from env: GOOGLE_SA_EMAIL + GOOGLE_SA_KEY, or GOOGLE_SERVICE_ACCOUNT_JSON. */
export function sheetCreds(env) {
  let email = env("GOOGLE_SA_EMAIL"), key = env("GOOGLE_SA_KEY");
  const json = env("GOOGLE_SERVICE_ACCOUNT_JSON");
  if ((!email || !key) && json) {
    try { const j = JSON.parse(json); email ||= j.client_email; key ||= j.private_key; } catch { /* ignore */ }
  }
  if (!email || !key) return null;
  return {
    email,
    key: key.replace(/\\n/g, "\n"),
    sheetId: env("BET_TRACKER_SHEET_ID") || DEFAULT_SHEET_ID,
    tab: env("BET_TRACKER_TAB") || "Pending",
  };
}

const b64url = (b) => Buffer.from(b).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

async function accessToken({ email, key }, now = Date.now()) {
  const iat = Math.floor(now / 1000);
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64url(JSON.stringify({ iss: email, scope: READONLY_SCOPE, aud: "https://oauth2.googleapis.com/token", iat, exp: iat + 3600 }));
  const sig = createSign("RSA-SHA256").update(`${head}.${claim}`).sign(key);
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${claim}.${b64url(sig)}` }),
  });
  if (!res.ok) throw new Error(`Google auth HTTP ${res.status} ${(await res.text()).slice(0, 160)}`);
  return (await res.json()).access_token;
}

/** Read the Pending tab, columns A:T by default (values only, GET). The live tracker asks for A:V. */
export async function fetchSheetValues(creds, now = Date.now(), cols = "A:T") {
  const token = await accessToken(creds, now);
  const range = encodeURIComponent(`${creds.tab}!${cols}`);
  const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${creds.sheetId}/values/${range}?majorDimension=ROWS`, {
    method: "GET",
    headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Sheets HTTP ${res.status} ${(await res.text()).slice(0, 160)}`);
  return (await res.json()).values || [];
}

// ---------- Published CSV (File → Share → Publish to web → Pending tab → CSV) ----------

/** Minimal RFC 4180 CSV parser: quoted fields may contain commas, quotes ("") and newlines. */
export function parseCsv(text) {
  const rows = [];
  let row = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') q = false;
      else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows;
}

/** GET the published CSV. Read-only by nature: a published link can't change the sheet. */
export async function fetchCsvValues(url, { timeoutMs = 4000 } = {}) {
  if (!/^https:\/\/docs\.google\.com\/spreadsheets\//.test(url)) throw new Error("BET_TRACKER_CSV_URL must be a docs.google.com/spreadsheets link");
  // Google's published CSV is sometimes slow; never let it hold a page up (pages fall back to the last copy)
  const res = await fetch(url, { method: "GET", redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`CSV HTTP ${res.status}`);
  const text = await res.text();
  if (/^\s*<(!doctype|html)/i.test(text)) throw new Error("CSV link returned a web page — publish the Pending tab as CSV (File → Share → Publish to web)");
  return parseCsv(text.replace(/^\uFEFF/, ""));
}

/**
 * Open bets, cached in the monitor's own blob store for 2 minutes. Returns { open, error }.
 * No credentials -> { open: [] } (feature off). Errors never throw: alerts must not depend on the sheet.
 */
export async function loadOpenBets(store, env, now = Date.now(), { maxAgeMs = CACHE_MS } = {}) {
  const csvUrl = env("BET_TRACKER_CSV_URL");
  const creds = csvUrl ? null : sheetCreds(env);
  if (!csvUrl && !creds) return { open: [], off: true };
  let cached = null;
  try {
    cached = await store.get("betsCache", { type: "json" });
    if (cached && now - cached.at < maxAgeMs) return { open: cached.open };
    const values = csvUrl ? await fetchCsvValues(csvUrl) : await fetchSheetValues(creds, now);
    const open = parseOpenBets(values);
    // raw rows kept too, so the Live tracker can reuse this read instead of asking Google again
    await store.setJSON("betsCache", { at: now, open, values });
    return { open };
  } catch (e) {
    // slow or failed: the last copy beats nothing (the 5-minute run keeps it fresh)
    return { open: cached?.open || [], error: e.message, stale: !!cached };
  }
}
