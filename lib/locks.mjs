// Lock alerts: an open bet in the Pending tab plus a price on the other side, same number, at another book, that
// guarantees a profit. Found from the odds the scan already pulled (no extra credits), even when that price alone is
// below the EV threshold. Info only: never bets, never writes to the sheet.
import { BOOKS, dec, toAmerican } from "./scan.mjs";
import { hedgeFlags } from "./bets.mjs";
import { consensusProb } from "./consensus.mjs";

const nm = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const opposite = (ou) => (/^over$/i.test(ou) ? "Under" : /^under$/i.test(ou) ? "Over" : "");

/** The outcome on the other side of open bet `b` at the same number in a bookmaker's market, or null. */
export function oppositeOutcome(b, market) {
  const os = market?.outcomes || [];
  if (b.market === "h2h") return os.length === 2 ? os.find((o) => nm(o.name) !== nm(b.side)) || null : null;
  if (b.market === "spreads") return os.find((o) => nm(o.name) !== nm(b.side) && o.point === -b.point) || null;
  if (b.market.startsWith("player_")) return os.find((o) => nm(o.description) === nm(b.player) && o.name === opposite(b.ou) && o.point === b.point) || null;
  return os.find((o) => o.name === opposite(b.side) && o.point === b.point) || null; // totals
}

/**
 * Locks for open single bets in games pulled this run. gamesById: eventId -> game/event with bookmakers.
 * stakeOf(candidate) -> the alert's flat stake. Returns [{ key, lock, flag, hit, bet }], best book per open bet.
 */
export function findLocks(open, gamesById, { skipBooks = new Set(), stakeOf, minLock = 0.5, now = Date.now(), sportOf = () => "" } = {}) {
  const out = [];
  const byKey = new Map();
  for (const b of open || []) byKey.set(b.gameKey, [...(byKey.get(b.gameKey) || []), b]);
  // an open bet already on the other side of the same market (any book, any number) = already hedged or locked
  const hedged = (b) => (open || []).some((x) => x !== b && x.eventId === b.eventId && x.market === b.market &&
    nm(x.player) === nm(b.player) && (b.market === "h2h" || b.market === "spreads" ? nm(x.side) !== nm(b.side) : nm(x.ou || x.side) !== nm(b.ou || b.side)));
  for (const bets of byKey.values()) {
    const singles = bets.filter((b) => (b.legs || 1) <= 1);
    const b = singles[0];
    if (!b || hedged(b)) continue;
    const g = gamesById[b.eventId];
    if (!g || Date.parse(g.commence_time) <= now) continue;
    let best = null;
    for (const bk of g.bookmakers || []) {
      if (!BOOKS[bk.key] || skipBooks.has(bk.key) || singles.some((x) => x.bookKey === bk.key)) continue; // never the same book
      const o = oppositeOutcome(b, bk.markets?.find((m) => m.key === b.market));
      if (!o || !Number.isFinite(o.price)) continue;
      const c = consensusProb(g.bookmakers, b.market, o, bk.key);
      const hit = {
        eventId: g.id, sportKey: sportOf(g), market: b.market, side: o.name, player: o.description || "", point: o.point ?? null,
        bookKey: bk.key, book: BOOKS[bk.key], odds: o.price, game: `${g.away_team} @ ${g.home_team}`, start: g.commence_time,
        fair: c ? toAmerican(c.p) : o.price, ev: c ? c.p * dec(o.price) - 1 : 0, fairSource: c ? "consensus" : undefined,
        pick: b.market === "h2h" ? `${o.name} ML` : b.market === "spreads" ? `${o.name} ${o.point > 0 ? "+" : ""}${o.point}` : `${o.description ? o.description + " " : ""}${o.name} ${o.point}`,
      };
      const flag = hedgeFlags(hit, singles, stakeOf(hit)).find((f) => f.level === "lock");
      if (flag && flag.lock >= minLock && (!best || flag.lock > best.lock)) best = { key: `${b.gameKey}|${bk.key}`, lock: flag.lock, flag, hit, bet: b };
    }
    if (best) out.push(best);
  }
  return out.sort((a, b) => b.lock - a.lock);
}
