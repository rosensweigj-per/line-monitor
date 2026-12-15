// Arbs and middles between two books, from the odds the scan already pulled (no extra credits). Shown on the edges
// page only, never pushed: arbs between US books are rare, small and get accounts limited. Info only; nothing is bet.
//  - Arb: both sides of the same number at two different books add up to a guaranteed profit.
//  - Middle: two different numbers leave a window where both win. Its EV is just the sum of the two legs' EVs against
//    the consensus fair price at each number (linearity), so no window model is needed; the chance both win is
//    P(A) + P(B) − 1. Only half-point lines (no pushes) are used for middles.
import { BOOKS, BOOK_SHORT, dec } from "./scan.mjs";
import { consensusProb } from "./consensus.mjs";

const nm = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const sg = (n) => (n > 0 ? `+${n}` : `${n}`);
const usd = (n) => `${n < 0 ? "−" : "+"}$${Math.abs(n).toFixed(2)}`;
const half = (x) => Number.isFinite(x) && Math.abs(x % 1) === 0.5;
const lastWord = (t) => String(t || "").trim().split(/\s+/).pop();

function legText(mk, o) {
  if (mk === "h2h") return `${o.name} ML`;
  if (mk === "spreads") return `${o.name} ${sg(o.point)}`;
  if (mk.startsWith("player_")) return `${o.description} ${o.name} ${o.point}`;
  return `${o.name} ${o.point}`;
}
function windowText(lo, hi, fmt = String) {
  const v = [];
  for (let x = Math.floor(lo) + 1; x < hi && v.length < 50; x++) if (x > lo) v.push(x);
  if (!v.length) return "";
  return v.length === 1 ? `exactly ${fmt(v[0])}` : v.length === 2 ? `${fmt(v[0])} or ${fmt(v[1])}` : `${fmt(v[0])} to ${fmt(v.at(-1))}`;
}

/**
 * Arbs and middles in one game/event. markets: keys to look at. Returns items:
 * { type: "arb"|"middle", pct, eventId, sportKey, game, start, market, legs: [{bookKey, book, text, odds, stake}], text }
 * pct: arb = guaranteed return on total stake; middle = EV on total stake.
 */
export function arbsInGame(g, sportKey, { markets = ["h2h", "spreads", "totals"], skipBooks = new Set(), stake = 10, minArb = 0.01, minMiddle = 0.01 } = {}) {
  const out = [];
  const game = `${g.away_team} @ ${g.home_team}`;
  for (const mk of markets) {
    const offers = [];
    for (const b of g.bookmakers || []) {
      if (!BOOKS[b.key] || skipBooks.has(b.key)) continue;
      for (const o of b.markets?.find((m) => m.key === mk)?.outcomes || []) if (Number.isFinite(o.price)) offers.push({ bookKey: b.key, o, d: dec(o.price) });
    }
    const isOU = mk === "totals" || mk.startsWith("player_");
    for (let i = 0; i < offers.length; i++) for (let j = i + 1; j < offers.length; j++) {
      const A = offers[i], B = offers[j];
      if (A.bookKey === B.bookKey) continue;
      const a = A.o, b = B.o;
      let rel = null, lo, hi, fmt;
      if (mk === "h2h") { if (nm(a.name) !== nm(b.name)) rel = "same"; }
      else if (mk === "spreads") {
        if (nm(a.name) === nm(b.name)) continue;
        const s = a.point + b.point;
        if (s === 0) rel = "same";
        else if (s > 0 && half(a.point) && half(b.point)) { rel = "middle"; lo = -a.point; hi = b.point; fmt = (m) => (m > 0 ? `${lastWord(a.name)} by ${m}` : m < 0 ? `${lastWord(b.name)} by ${-m}` : "a tie"); }
      } else if (isOU) {
        if (a.name === b.name || nm(a.description) !== nm(b.description)) continue;
        const [ov, un] = a.name === "Over" ? [a, b] : [b, a];
        if (ov.point === un.point) rel = "same";
        else if (ov.point < un.point && half(ov.point) && half(un.point)) { rel = "middle"; lo = ov.point; hi = un.point; }
      }
      if (!rel) continue;
      const base = { eventId: g.id, sportKey, game, start: g.commence_time, market: mk };
      const leg = (X, st) => ({ bookKey: X.bookKey, book: BOOK_SHORT[X.bookKey] || BOOKS[X.bookKey], text: legText(mk, X.o), odds: X.o.price, stake: Math.round(st * 100) / 100 });
      if (rel === "same") {
        const inv = 1 / A.d + 1 / B.d;
        if (inv >= 1) continue;
        const pct = 1 / inv - 1;
        if (pct < minArb) continue;
        // $100 in total, split so both outcomes pay the same
        const sa = 100 * (1 / A.d) / inv, sb = 100 - sa;
        out.push({ ...base, type: "arb", pct, legs: [leg(A, sa), leg(B, sb)], text: `$${sa.toFixed(2)} / $${sb.toFixed(2)} (per $100) → ${usd(100 * pct)} either way` });
      } else {
        // each leg's EV against the consensus fair price at its own number (leaving its own book out)
        const ca = consensusProb(g.bookmakers, mk, a, A.bookKey), cb = consensusProb(g.bookmakers, mk, b, B.bookKey);
        if (!ca || !cb) continue;
        const evA = ca.p * A.d - 1, evB = cb.p * B.d - 1;
        const pct = (evA + evB) / 2;
        if (pct < minMiddle) continue;
        const both = stake * (A.d - 1) + stake * (B.d - 1), onlyA = stake * (A.d - 1) - stake, onlyB = stake * (B.d - 1) - stake;
        const pBoth = Math.max(0, ca.p + cb.p - 1);
        out.push({ ...base, type: "middle", pct, pBoth, legs: [leg(A, stake), leg(B, stake)],
          text: `$${stake} each: both win at ${windowText(lo, hi, fmt)} (${usd(both)}, about ${(pBoth * 100).toFixed(0)}%) · otherwise ${usd(onlyA)} / ${usd(onlyB)}` });
      }
    }
  }
  // best per pair of sides (one arb or middle per market line), best first
  const seen = new Set();
  return out.sort((x, y) => y.pct - x.pct).filter((x) => {
    const k = [x.eventId, x.market, x.type, ...x.legs.map((l) => l.text).sort()].join("|");
    return !seen.has(k) && seen.add(k);
  });
}

/**
 * Update the stored list (blob "arbs": { [eventId]: { at, items } }) with this run's games; drop started games.
 * pulled: [{ game, sportKey, markets }]. Returns the flat list, best first.
 */
export function updateArbs(prev, pulled, { now = Date.now(), ...opts } = {}) {
  const next = {};
  for (const [id, v] of Object.entries(prev || {})) if (v.items?.length && Date.parse(v.items[0].start) > now) next[id] = v;
  for (const { game, sportKey, markets } of pulled) {
    if (Date.parse(game.commence_time) <= now) continue;
    // this pull replaces what we had for these markets in this game
    const kept = (next[game.id]?.items || []).filter((x) => !markets.includes(x.market));
    const items = [...kept, ...arbsInGame(game, sportKey, { ...opts, markets }).map((x) => ({ ...x, at: now }))];
    if (items.length) next[game.id] = { at: now, items }; else delete next[game.id];
  }
  return next;
}

export const flatArbs = (store) => Object.values(store || {}).flatMap((v) => v.items || []).sort((a, b) => b.pct - a.pct);
