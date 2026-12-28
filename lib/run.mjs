// One monitor run. `store` is a Netlify Blobs store (get/setJSON); `env` is a getter for env vars.
// Settings saved from the /settings page override env vars of the same name.
import { PIN_MOVE_MAX_AGE_MS, pinMove, BOOKMAKERS, bestPerSelection, checkUrl, findEdges, findPropEdges, formatHit, gradeFor, isFloor, openLink, propMarketsFor, resolveBooks, setFlatStakes, shortBook, SPORTS, stakeFor } from "./scan.mjs";
import { candidatesFrom, priceBetterNumbers } from "./alt.mjs";
import { loadSettings, minEvFor, withSettings } from "./settings.mjs";
import { betFlags, loadLeans, loadOpenBets } from "./bets.mjs";
import { findLocks } from "./locks.mjs";
import { loadPendingValues } from "./live.mjs";
import { updateArbs } from "./arbs.mjs";
import { loadNotes, noteLines } from "./notes.mjs";
import { ESPN_PATHS, injuryFlags, newsMinutes, updateInjuries } from "./injuries.mjs";
import { captureCloses } from "./closing.mjs";
import { annotateConsensus, consensusEdges, consensusHits, consLevel, consNote } from "./consensus.mjs";
import { closeShadow, logShadow, settleShadow } from "./shadow.mjs";

const API = "https://api.the-odds-api.com/v4/sports";

export async function runMonitor({ store, env: baseEnv, force = false, now = Date.now(), log = console.log }) {
  const env = withSettings(baseEnv, await loadSettings(store));
  const key = env("ODDS_API_KEY");
  const list = (v) => (/^(off|none)$/i.test(v.trim()) ? [] : v.split(",").map((s) => s.trim()).filter(Boolean));
  const sports = list(env("SPORTS") || "americanfootball_nfl,americanfootball_ncaaf,basketball_nba,basketball_ncaab,icehockey_nhl");
  const num = (k, def) => {
    const v = env(k);
    return v == null || v === "" || Number.isNaN(Number(v)) ? def : Number(v);
  };
  const minEv = num("MIN_EV", 0.03);
  // thresholds per market, plus any extra EV required for the sport
  const thr = (mk, sport) => minEvFor(env, mk, sport);
  setFlatStakes(env);
  const byMarket = (sport) => ({ h2h: thr("h2h", sport), spreads: thr("spreads", sport), totals: thr("totals", sport) });
  // Alert pricing: "consensus" (default since 12/2, after the paper test) or "pinnacle" (the original method).
  const consPricing = String(env("ALERT_PRICING") || "consensus").toLowerCase() !== "pinnacle";
  const minRemaining = num("MIN_REMAINING", 3000);
  const tipMin = num("TIP_INTERVAL_MIN", 5);    // game within 1h
  const nearMin = num("NEAR_INTERVAL_MIN", 15); // game within 4h
  const farMin = num("FAR_INTERVAL_MIN", 60);   // next game further out
  const activeStart = num("ACTIVE_START_HOUR_ET", 9);
  const activeEnd = num("ACTIVE_END_HOUR_ET", 22); // last run 9:55 PM ET
  const skipBooks = resolveBooks(env("BOOKS_OFF") || "");
  const scanOpts = { now, skipBooks, state: (env("BOOK_STATE") || "va").toLowerCase(), maxOdds: num("MAX_ODDS", 300) };
  // Shortest odds for main-line alerts (since 12/3): favourites shorter than this came out at about 0% CLV in the
  // paper test. Props keep the wider -300 window (their short prices still beat the close).
  const minOddsMain = Math.min(-100, num("MIN_ODDS_MAIN", -150));

  const state = (await store.get("state", { type: "json" })) || { lastPull: {}, alerted: {}, remaining: null, lowWarned: false };

  // The saved credit count only changes when a pull comes back, and a pause blocks every pull. So while it is below
  // the floor, ask the free /sports endpoint (0 credits) for the real number: this is what ends the pause after the
  // monthly reset. If the check fails, the pause stays on and the next wake-up tries again.
  if (state.remaining != null && state.remaining < minRemaining) {
    try {
      const rem = remainingOf(await getJSON(`${API}?apiKey=${key}`));
      if (rem != null) state.remaining = rem;
      if (rem != null && rem >= minRemaining) state.lowWarned = false;
      await store.setJSON("state", state);
    } catch (e) { log(`[credits] ${e.message}`); }
  }
  const summary = { at: new Date(now).toISOString(), sports: {}, newHits: [], remaining: state.remaining };

  // Daily credit cap (ET day, 0 = off), so one busy weekend can't use up the month. It counts everything spent on the
  // key since the day's first wake-up (Claude chats too). Closing lines keep running: they have their own small cap.
  const dailyCap = num("DAILY_CREDIT_CAP", 3000);
  const creditDay = new Date(now).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const spentToday = () => {
    if (state.remaining == null) return 0;
    const d = state.creditDay;
    // new day, first run, or the count went up (monthly reset): start counting from here
    if (!d || d.day !== creditDay) state.creditDay = { day: creditDay, from: state.remaining, spent: 0, warned: false };
    else if (state.remaining > d.from) { d.spent = Math.max(0, d.spent || 0); d.base = d.spent; d.from = state.remaining; }
    const c = state.creditDay;
    c.spent = (c.base || 0) + (c.from - state.remaining);
    return c.spent;
  };
  const overDailyCap = () => !force && dailyCap > 0 && spentToday() >= dailyCap;
  spentToday(); // sets the day's starting point

  // Closing lines for open bets (CLV): every wake-up, even outside scan hours, but never below the credit floor.
  // Read-only toward the sheet; results are served at /closing for the tracker to fetch.
  if (state.remaining == null || state.remaining >= minRemaining) {
    try {
      // also keeps the sheet copies the pages use fresh, so opening an alert never waits on Google
      const [bets, lean] = await Promise.all([loadOpenBets(store, env, now), loadLeans(store, env, now), loadNotes(store, env, now)]);
      await loadPendingValues(store, env, now).catch(() => null); // the Live tracker's copy too, from that same read
      if (lean.error) log(`[leans] ${lean.error}`);
      if (bets.open.length || lean.leans.length) {
        summary.closing = await captureCloses({
          store, open: bets.open, leans: lean.leans, now, log, cap: num("CLOSE_DAILY_CAP", 60),
          getEvents: async (sport) => (await getJSON(`${API}/${sport}/events?apiKey=${key}`)).json,
          // every book in one pull (same credits): Pinnacle for the close, the rest for the consensus fallback
          getPinnacle: ({ sport, eventId, markets }) => fetchEvent({ key, sport, eventId, markets }),
        });
      }
    } catch (e) { log(`[closing] ${e.message}`); }
  }

  // Paper test (Pinnacle vs consensus): closes ~10 min before start and main-line results, every wake-up, own cap.
  const shadowOn = String(env("SHADOW") ?? "1") !== "0";
  const shadow = shadowOn ? (await store.get("shadow", { type: "json" })) || {} : null;
  if (shadow && (state.remaining == null || state.remaining >= minRemaining) && !overDailyCap()) {
    try {
      const day = new Date(now).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
      const budget = (await store.get("shadowBudget", { type: "json" })) || {};
      if (budget.day !== day) { budget.day = day; budget.used = 0; }
      const cap = num("SHADOW_DAILY_CAP", 400);
      const closed = await closeShadow(shadow, { now, budget, cap, getEvent: ({ sport, eventId, markets }) => fetchEvent({ key, sport, eventId, markets }) });
      let settled = 0;
      if (now - (state.lastSettle || 0) >= 3 * 3600e3) {
        settled = await settleShadow(shadow, { now, budget, cap, getScores: (sport) => getJSON(`${API}/${sport}/scores?apiKey=${key}&daysFrom=3`) });
        state.lastSettle = now;
      }
      for (const [k, e] of Object.entries(shadow)) if (now - Date.parse(e.at) > 60 * 86400e3) delete shadow[k];
      await store.setJSON("shadow", shadow);
      await store.setJSON("shadowBudget", budget);
      if (closed || settled) summary.shadow = { closed, settled, creditsToday: budget.used };
    } catch (e) { log(`[shadow] ${e.message}`); }
  }

  // When the next scan will happen (shown on the edges page). The scheduler wakes on 5-minute marks; a sport is due
  // once (interval - 1) minutes have passed since its last pull; outside scan hours the next scan is the next start hour.
  const TICK = 5 * 60e3;
  const tickAfter = (t) => { const x = Math.ceil(t / TICK) * TICK; return x > now ? x : (Math.floor(now / TICK) + 1) * TICK; };
  const etHM = (t) => {
    const [h, m] = new Date(t).toLocaleString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "numeric", hourCycle: "h23" }).split(":").map(Number);
    return { h, m };
  };
  const nextActive = (t) => { // t if inside scan hours, else the next start hour (ET)
    const { h, m } = etHM(t);
    if (h >= activeStart && h < activeEnd) return t;
    const mins = (h < activeStart ? activeStart - h : 24 - h + activeStart) * 60 - m;
    return Math.floor(t / 60e3) * 60e3 + mins * 60e3;
  };
  const dues = [];

  // A wake-up that doesn't scan keeps the last real scan's summary and just records why it paused.
  const pause = async (reason) => {
    const prev = (await store.get("lastRun", { type: "json" })) || {};
    const kept = prev.at && !prev.skipped ? prev : prev.lastScan || null;
    summary.skipped = reason;
    const nextScan = /^outside scan hours/.test(reason) ? { at: new Date(nextActive(now)).toISOString(), why: "scan hours start" } : null;
    await store.setJSON("lastRun", { ...(kept || {}), lastScan: kept, paused: reason, pausedAt: summary.at, remaining: state.remaining ?? kept?.remaining, nextScan, ...(summary.closing ? { closing: summary.closing } : {}) });
    return summary;
  };
  const hourLabel = (h) => (h === 0 || h === 24 ? "12 AM" : h === 12 ? "12 PM" : h < 12 ? `${h} AM` : `${h - 12} PM`);

  // Quiet hours (ET)
  const hourET = Number(new Date(now).toLocaleString("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }));
  if (!force && (hourET < activeStart || hourET >= activeEnd)) {
    return pause(`outside scan hours (${hourLabel(activeStart)}–${hourLabel(activeEnd)} ET)`);
  }

  // Credit guard
  if (state.remaining != null && state.remaining < minRemaining) {
    if (!state.lowWarned && canPush(env)) {
      await push(env, "Line alerts paused", `Odds API credits at ${state.remaining}. Monitor paused below ${minRemaining} so your Claude tasks keep working.`);
      state.lowWarned = true;
      await store.setJSON("state", state);
    }
    return pause(`credits low (${state.remaining} < ${minRemaining})`);
  }
  if (overDailyCap()) {
    if (!state.creditDay.warned && canPush(env)) {
      await push(env, "Line alerts paused for today", `${state.creditDay.spent} Odds API credits used today (daily cap ${dailyCap}). Scans restart tomorrow. "Scan now" still works, and closing lines are still captured.`);
      state.creditDay.warned = true;
    }
    await store.setJSON("state", state);
    return pause(`daily credit cap reached (${state.creditDay.spent} of ${dailyCap})`);
  }

  let allHits = [];
  const gamesById = {}; // this run's pulled games, for the consensus check on each edge
  const propEventsById = {}; // this run's prop pulls (lock check on open prop bets)
  const sportOfEvent = {};
  const propMarketsOf = {};
  const mainHits = {};   // sport -> hits from this run's pulls (better numbers re-priced below)
  const altCands = [];   // better-number candidates across sports
  const edges = (await store.get("edges", { type: "json" })) || {};
  const eventsBySport = {};
  // Best EV seen per market in each pull, even below the thresholds ("closest misses").
  const closest = (await store.get("closest", { type: "json" })) || {};
  // enough of the hit to show the full bet and build a Check price link
  const lite = (h) => h && {
    ev: h.ev, pick: h.pick, book: h.book, sport: h.sport, betterLine: h.betterLine, start: h.start, odds: h.odds,
    game: h.game, fair: h.fair, pinPrice: h.pinPrice, point: h.point, sportKey: h.sportKey, eventId: h.eventId,
    market: h.market, side: h.side, player: h.player, bookKey: h.bookKey,
  };
  const bestOf = (hits) => hits.reduce((b, h) => (!b || h.ev > b.ev ? h : b), null);
  const nearOpts = { ...scanOpts, minEv: -Infinity, minEvByMarket: {} };
  const noteRemaining = (r) => {
    const rem = remainingOf(r);
    if (rem != null) {
      state.remaining = rem; summary.remaining = rem;
      if (rem >= minRemaining) state.lowWarned = false;
    }
  };
  for (const sport of sports) {
    try {
      // Free call (0 credits): upcoming events, to decide whether this sport is due.
      const ev = await getJSON(`${API}/${sport}/events?apiKey=${key}`).catch((e) => { throw new Error(`game list: ${e.message}`); });
      eventsBySport[sport] = ev.json;
      const upcoming = ev.json.map((e) => Date.parse(e.commence_time)).filter((t) => t > now && t < now + 36 * 3600e3);
      if (!upcoming.length) { summary.sports[sport] = "no games in 36h"; delete edges[sport]; continue; }
      const nextStart = Math.min(...upcoming);
      const interval = nextStart - now < 3600e3 ? tipMin : nextStart - now < 4 * 3600e3 ? nearMin : farMin;
      const last = state.lastPull[sport] || 0;
      if (!force && now - last < (interval - 1) * 60e3) {
        summary.sports[sport] = `not due (every ${interval}m)`;
        dues.push({ sport, at: tickAfter(last + (interval - 1) * 60e3) });
        continue;
      }

      const from = new Date(now).toISOString().replace(/\.\d+Z$/, "Z");
      const to = new Date(now + 36 * 3600e3).toISOString().replace(/\.\d+Z$/, "Z");
      const r = await getOddsLabeled(
        `${API}/${sport}/odds?apiKey=${key}&regions=us&markets=h2h,spreads,totals&oddsFormat=american` +
        `&bookmakers=${BOOKMAKERS}&commenceTimeFrom=${from}&commenceTimeTo=${to}`
      );
      state.lastPull[sport] = now;
      dues.push({ sport, at: tickAfter(now + (interval - 1) * 60e3) });
      noteRemaining(r);
      const hits = consPricing
        ? consensusHits(r.json, sport, { thr: (mk) => thr(mk, sport), minOdds: minOddsMain, maxOdds: scanOpts.maxOdds, skipBooks, state: scanOpts.state, now })
        : findEdges(r.json, sport, { ...scanOpts, minOdds: minOddsMain, minEv, minEvByMarket: byMarket(sport) });
      for (const g of r.json) { gamesById[g.id] = g; sportOfEvent[g.id] = sport; }
      if (shadow) logShadow(shadow, "consensus", consensusEdges(r.json, sport, { minEv: num("CONS_MIN_EV", 0.03), maxOdds: scanOpts.maxOdds, skipBooks, now }), now);
      summary.sports[sport] = `pulled ${r.json.length} games, ${hits.length} edges${r.noLinks ? " (no bet links this pull)" : ""}`;
      edges[sport] = { at: now, hits };
      const every = findEdges(r.json, sport, { ...nearOpts, all: true });
      // Paper test, Pinnacle side: same raw rules as the consensus side (flat bar, same odds window, every book,
      // no moneyline confirmation, no sport extras, better numbers at their floor).
      if (shadow) logShadow(shadow, "pinnacle", every.filter((h) => h.ev >= num("CONS_MIN_EV", 0.03)), now);
      const near = consPricing
        ? consensusHits(r.json, sport, { thr: () => -Infinity, minOdds: minOddsMain, maxOdds: scanOpts.maxOdds, skipBooks, state: scanOpts.state, now })
        : bestPerSelection([...every]);
      closest[sport] = { at: now, best: Object.fromEntries(["h2h", "spreads", "totals"].map((mk) => [mk, lite(bestOf(near.filter((h) => h.market === mk)))])) };
      mainHits[sport] = hits;
      // Remember Pinnacle's price per selection between pulls, to tell who moved when several books agree.
      state.pin ||= {};
      const prevPin = state.pin[sport] || {};
      const curPin = {};
      for (const h of every) curPin[h.sel] = { p: h.p, pt: h.pinPoint ?? null };
      // Only a recent previous pull says who moved: after an hourly gap Pinnacle has always changed.
      const prevFresh = last > 0 && now - last <= PIN_MOVE_MAX_AGE_MS;
      for (const h of hits) if (h.crowd?.length) h.pinMoved = prevFresh ? pinMove(prevPin[h.sel], curPin[h.sel], h) : null;
      state.pin[sport] = curPin;
      // better numbers are a Pinnacle-pricing feature (alt lines at Pinnacle); consensus pricing uses exact numbers
      if (!consPricing) altCands.push(...candidatesFrom(every, (mk) => thr(mk, sport), { now, windowH: num("ALT_WINDOW_HOURS", 4) }));
    } catch (e) {
      summary.sports[sport] = `error: ${e.message}`;
      dues.push({ sport, at: tickAfter(now) }); // retried on the next wake-up
      log(`[${sport}] ${e.message}`);
    }
  }

  if (dues.length) {
    const first = dues.reduce((a, b) => (b.at < a.at ? b : a));
    const at = nextActive(first.at);
    summary.nextScan = at === first.at
      ? { at: new Date(at).toISOString(), sport: SPORTS[first.sport] || first.sport }
      : { at: new Date(at).toISOString(), why: "scan hours start" };
  }

  // Better numbers: re-price from Pinnacle's alt lines (one call per game, cached 15 min, daily credit cap),
  // its ladder, or the NFL/NCAAF 3-and-7 model. Refined edges replace the conservative floor versions.
  const altCap = num("ALT_DAILY_CAP", 100);
  const { refined, stats: altStats } = await priceBetterNumbers(altCands, {
    store, now, cap: altCap, log,
    fetchAlt: ({ sport, eventId, markets }) => fetchAltLines({ key, sport, eventId, markets }),
  });
  if (altCands.length) summary.altPricing = altStats;
  for (const r of refined) {
    if (r.ev < thr(r.market, r.sportKey)) continue;
    const list = mainHits[r.sportKey] || [];
    const i = list.findIndex((h) => h.sel === r.sel);
    if (i < 0) list.push(r);
    else if (r.ev > list[i].ev || list[i].key === r.key) { r.crowd ??= list[i].crowd; r.pinMoved ??= list[i].pinMoved; list[i] = r; }
    mainHits[r.sportKey] = list;
  }
  // Moneyline confirmation: a moneyline edge alerts only once it has shown up in two pulls in a row for its sport,
  // at least 4 minutes apart (Pinnacle's price held; filters one-scan blips). Until then it's on the page, unalerted.
  const confirmMl = String(env("CONFIRM_ML") ?? "1") !== "0";
  state.confirm ||= {};
  for (const [sport, hits] of Object.entries(mainHits)) {
    if (confirmMl) {
      const present = new Set(hits.filter((h) => h.market === "h2h").map((h) => h.sel));
      for (const [sel, c] of Object.entries(state.confirm)) {
        if (c.sport === sport && !present.has(sel)) delete state.confirm[sel]; // edge vanished: start over
      }
      for (const h of hits) {
        if (h.market !== "h2h") continue;
        const c = state.confirm[h.sel];
        if (!c) { state.confirm[h.sel] = { at: now, sport, start: h.start }; h.unconfirmed = true; }
        else if (now - c.at < 4 * 60e3) h.unconfirmed = true;
      }
    }
    const sorted = annotateConsensus(hits, gamesById).sort((a, b) => b.ev - a.ev);
    edges[sport] = { at: now, hits: sorted };
    summary.sports[sport] = summary.sports[sport].replace(/, \d+ edges/, `, ${sorted.length} edges`);
    allHits.push(...sorted);
  }

  // Player props: one call per game (cost = prop markets returned), only for games starting soon.
  const propSports = list(env("PROP_SPORTS") ?? "basketball_nba");
  const propMarkets = list(env("PROP_MARKETS") || "player_points");
  const propMinEv = num("PROP_MIN_EV", 0.04);
  const propInterval = num("PROP_INTERVAL_MIN", 60);
  const propWindowH = num("PROP_WINDOW_HOURS", 6);
  state.lastProp ||= {};
  if (propSports.length) summary.props = {};
  for (const sport of propSports) {
    const markets = propMarketsFor(sport, propMarkets).join(",");
    if (!markets) { summary.props[sport] = "no prop markets for this sport"; continue; }
    try {
      const events = eventsBySport[sport] || (await getJSON(`${API}/${sport}/events?apiKey=${key}`)).json;
      let pulled = 0, found = 0, pinPriced = 0, nearProp = null;
      for (const e of events) {
        const t = Date.parse(e.commence_time);
        if (t <= now || t > now + propWindowH * 3600e3) continue;
        if (!force && now - (state.lastProp[e.id] || 0) < (propInterval - 1) * 60e3) continue;
        if (state.remaining != null && state.remaining < minRemaining) break;
        if (overDailyCap()) break;
        const r = await getOdds(
          `${API}/${sport}/events/${e.id}/odds?apiKey=${key}&regions=us&markets=${markets}` +
          `&oddsFormat=american&bookmakers=${BOOKMAKERS}`
        );
        state.lastProp[e.id] = now;
        noteRemaining(r);
        const hits = consPricing
          ? consensusHits([r.json], sport, { markets: markets.split(","), thr: (mk) => thr(mk, sport), maxOdds: scanOpts.maxOdds, skipBooks, state: scanOpts.state, now })
          : annotateConsensus(findPropEdges(r.json, sport, { ...scanOpts, minEv: thr("player_points", sport) }), { [r.json?.id]: r.json });
        if (shadow) {
          logShadow(shadow, "pinnacle", findPropEdges(r.json, sport, { ...scanOpts, minEv: num("CONS_MIN_EV", 0.03), all: true }), now);
          logShadow(shadow, "consensus", consensusEdges([r.json], sport, { markets: markets.split(","), minEv: num("CONS_MIN_EV", 0.03), maxOdds: scanOpts.maxOdds, skipBooks, now }), now);
        }
        edges[`props:${e.id}`] = { at: now, hits };
        if (r.json?.id) { propEventsById[r.json.id] = r.json; sportOfEvent[r.json.id] = sport; propMarketsOf[r.json.id] = markets.split(","); }
        allHits.push(...hits);
        pulled++; found += hits.length;
        nearProp = bestOf([nearProp, ...(consPricing
          ? consensusHits([r.json], sport, { markets: markets.split(","), thr: () => -Infinity, maxOdds: scanOpts.maxOdds, skipBooks, state: scanOpts.state, now })
          : findPropEdges(r.json, sport, nearOpts))].filter(Boolean));
        // Did Pinnacle actually price any of these prop markets? (0 edges means nothing without it.)
        if (r.json?.bookmakers?.some((b) => b.key === "pinnacle" && b.markets?.some((m) => m.outcomes?.length))) pinPriced++;
      }
      if (pulled) closest[`props:${sport}`] = { at: now, best: { props: lite(nearProp) } };
      summary.props[sport] = pulled ? `pulled props for ${pulled} games (Pinnacle priced ${pinPriced}), ${found} edges` : `no games due (within ${propWindowH}h, every ${propInterval}m)`;
    } catch (e) {
      summary.props[sport] = `error: ${e.message}`;
      log(`[props ${sport}] ${e.message}`);
    }
  }
  for (const [id, t] of Object.entries(state.lastProp)) if (now - t > 24 * 3600e3) delete state.lastProp[id];
  for (const [k, v] of Object.entries(edges)) if (k.startsWith("props:") && now - v.at > 12 * 3600e3) delete edges[k];

  // Dedupe: alert new edges, or ones whose price improved, or re-alert after 6h.
  for (const [k, a] of Object.entries(state.alerted)) if (Date.parse(a.start) < now) delete state.alerted[k];
  for (const [sel, c] of Object.entries(state.confirm)) if (Date.parse(c.start) < now) delete state.confirm[sel];
  const waiting = allHits.filter((h) => h.unconfirmed).length;
  if (waiting) summary.awaitingConfirm = waiting;
  // Only alert when the consensus of the other books agrees (+3% or better at the same number); others stay on the
  // edges page and aren't marked as alerted, so they alert later if the consensus comes round. CONS_REQUIRED=0 turns it off.
  const needCons = String(env("CONS_REQUIRED") ?? "1") !== "0";
  const held = (h) => needCons && consLevel(h) !== "agree";
  const heldCount = allHits.filter((h) => !h.check && !h.unconfirmed && held(h)).length;
  if (heldCount) summary.heldNoConsensus = heldCount;
  // Dedupe (since 12/21): one alert per selection (team/side/player, any book, any number); again only if its EV
  // improves by REALERT_EV_GAIN (2 points) or more. Selections already bet (same side open in the Pending tab, any book)
  // are not alerted at all; they stay on the edges page with the "✓ You have $X on this" flag.
  const realertGain = num("REALERT_EV_GAIN", 0.02);
  const ob = canPush(env) ? await loadOpenBets(store, env, now) : { open: [], off: true };
  if (!ob.off) summary.bets = ob.error ? { error: ob.error } : { open: ob.open.length };
  const openBets = ob.open || [];
  const alreadyBet = (h) => openBets.length > 0 && betFlags(h, openBets).some((f) => f.level === "same");
  const prevOf = (h) => state.alerted[`sel|${h.sel}`];
  let fresh = allHits.filter((h) => !h.check && !h.unconfirmed && !held(h)).filter((h) => {
    const prev = prevOf(h);
    return !prev || h.ev >= (prev.ev ?? Infinity) + realertGain;
  });
  const betAlready = fresh.filter(alreadyBet);
  if (betAlready.length) summary.skippedAlreadyBet = betAlready.map((h) => h.pick);
  fresh = fresh.filter((h) => !betAlready.includes(h));
  for (const h of allHits) {
    if (h.unconfirmed || h.check || held(h)) continue;
    if (!prevOf(h) || fresh.includes(h) || betAlready.includes(h)) state.alerted[`sel|${h.sel}`] = { ev: h.ev, odds: h.odds, book: h.bookKey, at: now, start: h.start };
  }

  if (skipBooks.size) summary.booksOff = [...skipBooks];
  summary.pricing = consPricing ? "consensus" : "pinnacle";
  summary.newHits = fresh.map((h) => ({ ...h, ev: +(h.ev * 100).toFixed(1) }));
  summary.openEdges = allHits.length;

  // Injury status changes (ESPN, free): pro leagues with a game in the next 6h, at most every 5 min. Info only.
  let injuries = null;
  if (String(env("INJURIES") ?? "1") !== "0") {
    const soon = Object.keys(eventsBySport).filter((sp) => ESPN_PATHS[sp] &&
      (eventsBySport[sp] || []).some((e) => { const t = Date.parse(e.commence_time); return t > now - 4 * 3600e3 && t < now + 6 * 3600e3; }));
    try {
      const r = await updateInjuries({ store, sports: soon, now, log, fetchJSON: async (u) => (await getJSON(u)).json });
      injuries = r.data;
      if (Object.keys(r.stats).length) summary.injuries = r.stats;
    } catch (e) { log(`[injuries] ${e.message}`); }
  }

  if (fresh.length && canPush(env)) {
    summary.alertsSent = fresh.length;
    // Tag (never suppress) alerts with what's already open in the Bet Tracker sheet (read-only).
    const bets = await loadOpenBets(store, env, now);
    if (!bets.off) summary.bets = bets.error ? { error: bets.error } : { open: bets.open.length };
    const { notes, error: notesError } = await loadNotes(store, env, now);
    if (notesError) summary.notes = { error: notesError };
    fresh = fresh.map((h) => ({ ...h, consNote: consNote(h), flags: [...betFlags(h, bets.open), ...noteLines(h, notes).map((text) => ({ level: "note", text })), ...injuryFlags(h, injuries, now)] }));
    const ttlMin = num("ALERT_TTL_MIN", 10);
    const maxEach = Math.max(1, Math.round(num("ALERT_MAX_INDIVIDUAL", 5)));
    const opts = { ttlSec: ttlMin > 0 ? Math.round(ttlMin * 60) : 0, at: now };
    const found = new Date(now).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
    const footer = `\n\nFound ${found} ET${ttlMin > 0 ? ` · expires in ${ttlMin} min` : ""}` +
      (summary.remaining != null ? ` · credits ${summary.remaining}` : "");
    const base = env("SITE_URL") || env("URL");
    const token = env("RUN_TOKEN");
    const shortcuts = resolveBooks(env("BOOK_SHORTCUTS") || "");
    const evTxt = (h) => `${isFloor(h) ? "≥" : ""}+${(h.ev * 100).toFixed(1)}%`;

    // One Pushover message per edge (best first), each with its own Check price link.
    for (const h of fresh.slice(0, maxEach)) {
      const check = base ? checkUrl(base, token, h, now) : null;
      const direct = openLink(h.bookKey, h.link, shortcuts);
      const link = check ? { url: check, title: `Check price, then open ${h.book}` } : direct && { url: direct, title: `Open ${h.book}` };
      const news = newsMinutes(h, injuries, now);
      const title = `${news != null ? `⚠️ news ${news}m · ` : ""}${evTxt(h)} ${gradeFor(h)} · ${h.pick} ${h.odds > 0 ? "+" : ""}${h.odds} @ ${shortBook(h)}`;
      await push(env, title, formatHit(h) + footer, h.ev >= 0.05, link, opts);
    }
    // Anything beyond that goes in one summary that opens the edges page.
    const rest = fresh.slice(maxEach);
    if (rest.length) {
      let body = "";
      for (const h of rest) {
        const line = `${h.sport} · ${h.pick} ${h.odds > 0 ? "+" : ""}${h.odds} @ ${shortBook(h)} · ${evTxt(h)} · $${stakeFor(h)}`;
        if ((body + line).length > 900) { body += "\n…"; break; }
        body += (body ? "\n" : "") + line;
      }
      const edgesLink = base && token ? { url: `${base.replace(/\/$/, "")}/edges?token=${encodeURIComponent(token)}`, title: "Open edges page" } : null;
      await push(env, `+${rest.length} more edge${rest.length > 1 ? "s" : ""}`, body + footer, false, edgesLink, opts);
    }

    // Recent alerts log for the edges page (so an alert can always be found and re-checked).
    const log = ((await store.get("alerts", { type: "json" })) || []).filter((a) => Date.parse(a.start) > now);
    for (const h of fresh) log.unshift({ ...h, alertedAt: now });
    const seenKey = new Set();
    await store.setJSON("alerts", log.filter((a) => !seenKey.has(a.key) && seenKey.add(a.key)).slice(0, 60));
  }

  // Arbs and middles between two books (since 12/15), from this run's odds: stored for the edges page, never pushed.
  if (String(env("ARBS") ?? "1") !== "0") {
    try {
      const pulled = [
        ...Object.values(gamesById).map((game) => ({ game, sportKey: sportOfEvent[game.id], markets: ["h2h", "spreads", "totals"] })),
        ...Object.values(propEventsById).map((game) => ({ game, sportKey: sportOfEvent[game.id], markets: propMarketsOf[game.id] || [] })),
      ];
      if (pulled.length) {
        const arbs = updateArbs((await store.get("arbs", { type: "json" })) || {}, pulled, {
          now, skipBooks, stake: num("STAKE_MAIN", 10) || 10, minArb: num("ARB_MIN", 0.01), minMiddle: num("MIDDLE_MIN_EV", 0.01),
        });
        await store.setJSON("arbs", arbs);
        const n = Object.values(arbs).reduce((s, v) => s + v.items.length, 0);
        if (n) summary.arbs = n;
      }
    } catch (e) { log(`[arbs] ${e.message}`); }
  }

  // Lock alerts (since 12/14): an open bet plus a price on the other side, same number, at another book, that guarantees
  // a profit, from the odds pulled this run (no extra credits), even when that price is below the EV threshold.
  // One push per open bet and book; again only if the lock grows by $0.50+. LOCK_ALERTS=0 turns it off; LOCK_MIN = smallest lock.
  if (String(env("LOCK_ALERTS") ?? "1") !== "0" && canPush(env) && (Object.keys(gamesById).length || Object.keys(propEventsById).length)) {
    try {
      const { open } = await loadOpenBets(store, env, now);
      state.lockAlerted ||= {};
      for (const [k, v] of Object.entries(state.lockAlerted)) if (Date.parse(v.start) < now) delete state.lockAlerted[k];
      const locks = open?.length ? findLocks(open, { ...gamesById, ...propEventsById }, {
        skipBooks, stakeOf: stakeFor, minLock: num("LOCK_MIN", 0.5), now, sportOf: (g) => sportOfEvent[g.id],
      }) : [];
      if (locks.length) summary.locks = locks.map((L) => ({ key: L.key, lock: L.lock }));
      const base = env("SITE_URL") || env("URL"), token = env("RUN_TOKEN");
      const ttlMin = num("ALERT_TTL_MIN", 10);
      const lockLog = [];
      for (const L of locks) {
        const prev = state.lockAlerted[L.key];
        if (prev && L.lock < prev.lock + 0.5) continue;
        state.lockAlerted[L.key] = { lock: L.lock, at: now, start: L.hit.start };
        // already said in this run's regular alert for the same price
        if (fresh.some((h) => h.eventId === L.hit.eventId && h.bookKey === L.hit.bookKey && h.market === L.hit.market && h.side === L.hit.side && (h.player || "") === (L.hit.player || ""))) continue;
        const h = { ...L.hit, sport: SPORTS[L.hit.sportKey] || L.hit.sportKey || "" };
        const t = new Date(h.start).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" });
        const check = base && token && h.sportKey ? checkUrl(base, token, h, now) : null;
        await push(env, `🔒 LOCK ${"+$" + L.lock.toFixed(2)} · ${h.pick} ${h.odds > 0 ? "+" : ""}${h.odds} @ ${shortBook(h)}`,
          `${L.flag.text}\n  ${h.sport} · ${h.game} · ${t} ET`, true, check ? { url: check, title: "Check price (lock re-checked)" } : null,
          { ttlSec: ttlMin > 0 ? Math.round(ttlMin * 60) : 0, at: now });
        lockLog.push({ ...h, key: `lock|${L.key}`, ev: h.ev, alertedAt: now, lock: L.lock });
        summary.lockAlertsSent = (summary.lockAlertsSent || 0) + 1;
      }
      if (lockLog.length) {
        const log = ((await store.get("alerts", { type: "json" })) || []).filter((a) => Date.parse(a.start) > now);
        await store.setJSON("alerts", [...lockLog, ...log].slice(0, 60));
      }
    } catch (e) { log(`[locks] ${e.message}`); }
  }

  // Daily tally (ET day): scans, pulls, distinct edges found, alerts sent, and the best EV seen per market even below
  // the thresholds. Answers "was today quiet, or are the filters too tight?". Kept 14 days.
  const day = new Date(now).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const daily = (await store.get("daily", { type: "json" })) || {};
  const t = (daily[day] ||= { scans: 0, pulls: 0, edgeKeys: [], alerts: 0, best: {} });
  t.scans++;
  t.pulls += Object.values(summary.sports).filter((v) => /^pulled/.test(v)).length;
  for (const h of allHits) if (!t.edgeKeys.includes(h.key) && t.edgeKeys.length < 500) t.edgeKeys.push(h.key);
  t.alerts += summary.alertsSent || 0;
  for (const c of Object.values(closest)) {
    if (c.at !== now) continue;
    for (const [mk, b] of Object.entries(c.best || {})) {
      if (b && (!t.best[mk] || b.ev > t.best[mk].ev)) t.best[mk] = { ev: b.ev, pick: b.pick, book: b.book, sport: b.sport, odds: b.odds, at: new Date(now).toISOString() };
    }
  }
  for (const d of Object.keys(daily).sort().slice(0, -14)) delete daily[d];
  summary.today = { day, scans: t.scans, pulls: t.pulls, edges: t.edgeKeys.length, alerts: t.alerts };
  await store.setJSON("daily", daily);
  if (shadow) await store.setJSON("shadow", shadow);

  await store.setJSON("edges", edges);
  await store.setJSON("closest", closest);
  summary.creditsToday = spentToday();
  await store.setJSON("state", state);
  await store.setJSON("lastRun", summary);
  return summary;
}

/** Pinnacle's alternate spreads/totals for one game (bookmakers=pinnacle keeps it to ~1 credit per market). */
export async function fetchAltLines({ key, sport, eventId, markets }) {
  return getJSON(
    `${API}/${sport}/events/${encodeURIComponent(eventId)}/odds?apiKey=${key}&regions=us&markets=${markets}` +
    `&oddsFormat=american&bookmakers=pinnacle`
  );
}

/** One game, the given markets, fresh. Costs (markets returned) credits. */
export async function fetchEvent({ key, sport, eventId, markets }) {
  return getOdds(
    `${API}/${sport}/events/${encodeURIComponent(eventId)}/odds?apiKey=${key}&regions=us&markets=${markets}` +
    `&oddsFormat=american&bookmakers=${BOOKMAKERS}`
  );
}

// Odds pull with bookmaker deep links; if the API ever rejects includeLinks, retry without it.
// Big slates (e.g. Saturday NCAAF) have made the API return 5xx with links on; links are a nice-to-have,
// so any rejection or server error falls back to a plain pull (which itself retries once on 5xx).
async function getOdds(url) {
  try {
    return await getJSON(`${url}&includeLinks=true`, { retries: 0 });
  } catch (e) {
    if (/HTTP (400|422|5\d\d)/.test(e.message)) return { ...(await getJSON(url)), noLinks: true };
    throw e;
  }
}

const getOddsLabeled = (url) => getOdds(url).catch((e) => { throw new Error(`odds pull: ${e.message}`); });

/** Credits left, from a response's headers (null when the header is missing). */
const remainingOf = (r) => {
  const h = r.headers.get("x-requests-remaining");
  return h == null || h === "" || Number.isNaN(Number(h)) ? null : Number(h);
};

export const RETRY_DELAY = { ms: 1500 };
async function getJSON(url, { retries = 1 } = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url);
    if (res.ok) return { json: await res.json(), headers: res.headers };
    const err = new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 120)}`.trim());
    if (res.status < 500 || attempt >= retries) throw err;
    await new Promise((r) => setTimeout(r, RETRY_DELAY.ms));
  }
}

export const canPush = (env) => !!((env("PUSHOVER_TOKEN") && env("PUSHOVER_USER")) || env("NTFY_TOPIC"));

// Sends to Pushover when PUSHOVER_TOKEN + PUSHOVER_USER are set, and to ntfy when NTFY_TOPIC is set.
// high = true sends Pushover priority 1 (bypasses your Pushover quiet hours) / ntfy priority 4.
// link = { url, title } adds a tap-to-open link. ttlSec > 0 makes Pushover delete the alert after that long;
// at = when the edge was found (shown as the alert's time).
export async function push(env, title, body, high = false, link = null, { ttlSec = 0, at = null } = {}) {
  const sent = [];
  const token = env("PUSHOVER_TOKEN");
  const user = env("PUSHOVER_USER");
  if (token && user) {
    const res = await fetch("https://api.pushover.net/1/messages.json", {
      method: "POST",
      body: new URLSearchParams({
        token,
        user,
        title: title.slice(0, 250),
        message: body.slice(0, 1024),
        priority: high ? "1" : "0",
        ...(link?.url ? { url: link.url.slice(0, 512), url_title: (link.title || "Open").slice(0, 100) } : {}),
        ...(env("PUSHOVER_SOUND") ? { sound: env("PUSHOVER_SOUND") } : {}),
        ...(ttlSec > 0 ? { ttl: String(ttlSec) } : {}),
        ...(at ? { timestamp: String(Math.floor(at / 1000)) } : {}),
      }),
    });
    if (!res.ok) {
      const hint = (v) => `${v[0]}…${v.at(-1)} (${v.length} chars${/^[A-Za-z0-9]{30}$/.test(v) ? "" : ", expected 30 letters/digits"})`;
      throw new Error(
        `Pushover HTTP ${res.status} ${(await res.text()).slice(0, 200)} | PUSHOVER_TOKEN=${hint(token)} PUSHOVER_USER=${hint(user)}` +
        (token === user ? " | token and user key are the same value" : "")
      );
    }
    sent.push("pushover");
  }
  const topic = env("NTFY_TOPIC");
  if (topic) {
    const res = await fetch(`https://ntfy.sh/${topic}`, {
      method: "POST",
      body,
      headers: { Title: title, Priority: high ? "4" : "3", Tags: "moneybag", ...(link?.url ? { Click: link.url } : {}) },
    });
    if (!res.ok) throw new Error(`ntfy HTTP ${res.status}`);
    sent.push("ntfy");
  }
  if (!sent.length) throw new Error("no push channel configured (set PUSHOVER_TOKEN + PUSHOVER_USER)");
  return sent;
}
