// Consensus fair price (paper test). For a book's price, the fair chance is the no-vig average of every OTHER
// bookmaker in the pull at the exact same number (Pinnacle counted twice). The book being priced is left out, so
// one stale book can't move its own fair price. Used only for the shadow log; it never alerts.
import { BOOKS, PROP_LABELS, SPORTS, bestPerSelection, dec, fairProb, linkFor, toAmerican, vaBlocked } from "./scan.mjs";

export const CONS_MIN_BOOKS = 3;  // other books needed at the exact number (Pinnacle counts once here)
export const PIN_WEIGHT = 2;
const MAIN = ["h2h", "spreads", "totals"];
const nm = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The opposite outcome of `o` in a book's market (same player/number rules as the monitor). */
function opposite(market, o, mk) {
  if (mk === "h2h") return market.outcomes.length === 2 ? market.outcomes.find((x) => x.name !== o.name) : null;
  if (mk === "spreads") return market.outcomes.find((x) => x.name !== o.name && x.point === -o.point);
  // totals and props: other half of the same line (same player for props)
  return market.outcomes.find((x) => x.name !== o.name && x.point === o.point && nm(x.description) === nm(o.description));
}
const sameSide = (a, b) => a.name === b.name && a.point === b.point && nm(a.description) === nm(b.description);

/**
 * Consensus no-vig chance for outcome `o` in market `mk`, from every bookmaker except `excludeKey`.
 * Returns { p, n, books } or null if fewer than CONS_MIN_BOOKS other books price that exact number.
 */
export function consensusProb(bookmakers, mk, o, excludeKey, minBooks = CONS_MIN_BOOKS, { power = false } = {}) {
  let sum = 0, w = 0;
  const books = [];
  for (const b of bookmakers || []) {
    if (b.key === excludeKey) continue;
    const m = b.markets?.find((x) => x.key === mk);
    const me = m?.outcomes?.find((x) => sameSide(x, o));
    const other = me && opposite(m, me, mk);
    if (!other) continue;
    const weight = b.key === "pinnacle" ? PIN_WEIGHT : 1;
    // power: the power no-vig method for every market (better for lopsided pairs like alt-line tails); default keeps
    // the monitor's rule (power for moneylines, multiplicative otherwise) so the paper test is unchanged
    sum += fairProb(me.price, other.price, power ? "h2h" : mk) * weight;
    w += weight;
    books.push(b.key);
  }
  return books.length >= minBooks ? { p: sum / w, n: books.length, books } : null;
}

/**
 * Every price at Jason's books that beats the consensus by minEv, for a list of games (main lines) or one event
 * (props: pass [event] and the prop market keys). Same odds window and book on/off rules as the monitor.
 */
export function consensusEdges(games, sportKey, { markets = MAIN, minEv = 0.03, minOdds = -300, maxOdds = 300, skipBooks = new Set(), now = Date.now() } = {}) {
  const out = [];
  for (const g of games || []) {
    if (Date.parse(g.commence_time) <= now) continue;
    for (const b of g.bookmakers || []) {
      if (!BOOKS[b.key] || skipBooks.has(b.key)) continue;
      for (const m of b.markets || []) {
        if (!markets.includes(m.key)) continue;
        for (const o of m.outcomes || []) {
          if (o.price < minOdds || o.price > maxOdds) continue;
          const c = consensusProb(g.bookmakers, m.key, o, b.key);
          if (!c) continue;
          const ev = c.p * dec(o.price) - 1;
          if (ev < minEv) continue;
          out.push({
            eventId: g.id, sportKey, game: `${g.away_team} @ ${g.home_team}`, start: g.commence_time,
            market: m.key, side: o.name, player: o.description || "", point: o.point ?? null,
            bookKey: b.key, book: BOOKS[b.key], odds: o.price,
            consProb: c.p, consFair: toAmerican(c.p), consBooks: c.n, consEv: ev,
          });
        }
      }
    }
  }
  return out;
}

/** Pinnacle's own no-vig chance for an outcome at its exact number, or null (shown next to consensus-priced alerts). */
function pinOwn(bookmakers, mk, o) {
  const pin = (bookmakers || []).find((b) => b.key === "pinnacle");
  const m = pin?.markets?.find((x) => x.key === mk);
  const me = m?.outcomes?.find((x) => sameSide(x, o));
  const other = me && opposite(m, me, mk);
  return other ? { p: fairProb(me.price, other.price, mk), price: me.price } : null;
}

const sgnPt = (n) => (n > 0 ? `+${n}` : `${n}`);

/**
 * Live alerts priced by the consensus (since 12/2, after the paper test): every price at Jason's books that beats the
 * leave-one-out consensus by its market's threshold, best book per selection, in the monitor's hit shape (key, sel,
 * pick, link, fair, ev, ...). fair/ev are the consensus; fairSource "consensus" makes alerts and pages say so.
 * thr(market) -> minimum EV. Pinnacle's own view rides along as pinEv/pinFair/pinPrice (information only).
 * Pass all: true to keep every book (closest-miss tracking, the check page).
 */
export function consensusHits(games, sportKey, { markets = MAIN, thr = () => 0.03, minOdds = -300, maxOdds = 300, skipBooks = new Set(), state = "va", now = Date.now(), all = false } = {}) {
  const hits = [];
  for (const g of games || []) {
    if (Date.parse(g.commence_time) <= now || vaBlocked(sportKey, g)) continue;
    for (const b of g.bookmakers || []) {
      if (!BOOKS[b.key] || skipBooks.has(b.key)) continue;
      for (const m of b.markets || []) {
        if (!markets.includes(m.key)) continue;
        for (const o of m.outcomes || []) {
          if (o.price < minOdds || o.price > maxOdds) continue;
          const c = consensusProb(g.bookmakers, m.key, o, b.key);
          if (!c) continue;
          const ev = c.p * dec(o.price) - 1;
          if (ev < thr(m.key)) continue;
          const isProp = m.key.startsWith("player_");
          const pin = pinOwn(g.bookmakers, m.key, o);
          const fair = toAmerican(c.p);
          hits.push({
            key: isProp ? [g.id, m.key, o.description, o.name, o.point, b.key].join("|") : [g.id, m.key, o.name, o.point ?? "", b.key].join("|"),
            sel: isProp ? [g.id, m.key, o.description, o.name].join("|") : [g.id, m.key, o.name].join("|"),
            sportKey, eventId: g.id, side: o.name, ...(isProp ? { player: o.description } : {}),
            sport: SPORTS[sportKey] || sportKey, game: `${g.away_team} @ ${g.home_team}`, start: g.commence_time, market: m.key,
            pick: isProp ? `${o.description} ${o.name} ${o.point} ${PROP_LABELS[m.key] || m.key}`
              : m.key === "totals" ? `${o.name} ${o.point}` : m.key === "spreads" ? `${o.name} ${sgnPt(o.point)}` : `${o.name} ML`,
            book: BOOKS[b.key], bookKey: b.key, link: linkFor(b, m, o, state),
            odds: o.price, point: o.point, pinPoint: o.point, betterLine: false,
            p: c.p, fair, ev, kellyQ: Math.max(0, ev / (dec(o.price) - 1) / 4),
            fairSource: "consensus", fairNote: `consensus of ${c.n} books`,
            cons: { ev, fair, n: c.n },
            pinPrice: pin ? pin.price : null,
            ...(pin ? { pinEv: pin.p * dec(o.price) - 1, pinFair: toAmerican(pin.p) } : {}),
          });
        }
      }
    }
  }
  return all ? hits.sort((a, b) => b.ev - a.ev) : bestPerSelection(hits);
}

/**
 * Check page for a consensus-priced alert: the book's current price for that side, re-priced by the consensus.
 * q = { market, side, player, bookKey, point }. { status: "ok", hit } | "started" | "nobook" | "nocons".
 */
export function recheckConsensus(event, sportKey, q, now = Date.now()) {
  if (!event?.bookmakers) return { status: "nobook" };
  if (Date.parse(event.commence_time) <= now) return { status: "started" };
  const book = event.bookmakers.find((b) => b.key === q.bookKey);
  const offered = book?.markets?.find((m) => m.key === q.market)?.outcomes?.some((o) => o.name === q.side && nm(o.description) === nm(q.player));
  if (!offered) return { status: "nobook" };
  const hits = consensusHits([event], sportKey, {
    markets: [q.market], thr: () => -Infinity, minOdds: -Infinity, maxOdds: Infinity, now, all: true,
    skipBooks: new Set(Object.keys(BOOKS).filter((k) => k !== q.bookKey)),
  }).filter((h) => h.side === q.side && nm(h.player) === nm(q.player));
  if (!hits.length) return { status: "nocons" };
  // several numbers for one side (props): the one closest to the alert's
  hits.sort((a, b) => Math.abs((a.point ?? 0) - (q.point ?? 0)) - Math.abs((b.point ?? 0) - (q.point ?? 0)));
  return { status: "ok", hit: hits[0] };
}

/**
 * Attach `cons` (consensus view of the same price) to monitor hits: { ev, fair, n } or { n: 0 } when too few other
 * books price that exact number. gamesById: eventId -> game/event with bookmakers. Information only.
 */
export function annotateConsensus(hits, gamesById) {
  for (const h of hits || []) {
    const g = gamesById?.[h.eventId];
    if (!g) continue;
    const c = consensusProb(g.bookmakers, h.market, { name: h.side, point: h.point ?? undefined, description: h.player || undefined }, h.bookKey);
    h.cons = c ? { ev: c.p * dec(h.odds) - 1, fair: toAmerican(c.p), n: c.n } : { n: 0 };
  }
  return hits;
}

/** One-line consensus verdict for alerts and pages, or "" when not computed. */
export function consNote(h) {
  const c = h?.cons;
  if (!c) return "";
  if (h.fairSource === "consensus") {
    // consensus-priced alert: the fair line already is the consensus, so show Pinnacle's own view instead
    if (h.pinEv == null) return "Pinnacle: no price at this number";
    return `Pinnacle alone: ${h.pinEv >= 0 ? "+" : ""}${(h.pinEv * 100).toFixed(1)}% (fair ${h.pinFair > 0 ? "+" : ""}${h.pinFair})`;
  }
  if (!c.n) return "Consensus: too few books at this number";
  const ev = `${c.ev >= 0 ? "+" : ""}${(c.ev * 100).toFixed(1)}%`;
  const fair = `fair ${c.fair > 0 ? "+" : ""}${c.fair}, ${c.n} books`;
  if (c.ev >= 0.03) return `✓ Consensus agrees: ${ev} (${fair})`;
  if (c.ev >= 0) return `~ Consensus: only ${ev} (${fair})`;
  return `✗ Consensus disagrees: ${ev} (${fair}) — Pinnacle may be off`;
}
export const consLevel = (h) => h?.fairSource === "consensus" ? (h.ev >= 0.03 ? "agree" : h.ev >= 0 ? "weak" : "disagree") : (!h?.cons?.n ? "none" : h.cons.ev >= 0.03 ? "agree" : h.cons.ev >= 0 ? "weak" : "disagree");
