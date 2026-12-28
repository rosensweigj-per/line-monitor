import { test } from "node:test";
import assert from "node:assert/strict";
import { dec, fairProb, toAmerican, crowdNote, findEdges, findPropEdges, lineOk, formatHit, resolveBooks, pinMove, shortBook, BOOKMAKERS } from "../lib/scan.mjs";
import { runMonitor } from "../lib/run.mjs";
import { renderEdges } from "../lib/page.mjs";

const NOW = Date.parse("2026-11-04T20:00:00Z"); // 3 PM ET
const START = new Date(NOW + 2 * 3600e3).toISOString();
const fresh = new Date(NOW - 5 * 60e3).toISOString();

const game = (markets, extra = {}) => ({
  id: "g1",
  commence_time: START,
  home_team: "Celtics",
  away_team: "Knicks",
  bookmakers: [
    { key: "pinnacle", last_update: fresh, markets: markets.pin },
    ...Object.entries(markets.books || {}).map(([key, m]) => ({ key, markets: m })),
  ],
  ...extra,
});
const h2h = (home, away) => ({ key: "h2h", outcomes: [{ name: "Celtics", price: home }, { name: "Knicks", price: away }] });
const spread = (pt, home, away) => ({
  key: "spreads",
  outcomes: [{ name: "Celtics", price: home, point: -pt }, { name: "Knicks", price: away, point: pt }],
});
const total = (pt, over, under) => ({
  key: "totals",
  outcomes: [{ name: "Over", price: over, point: pt }, { name: "Under", price: under, point: pt }],
});

test("odds conversions", () => {
  assert.equal(dec(-110).toFixed(4), "1.9091");
  assert.equal(dec(150), 2.5);
  assert.equal(toAmerican(0.5), -100);
  assert.equal(toAmerican(0.6), -150);
  assert.equal(toAmerican(0.4), 150);
});

test("devig + EV on a moneyline", () => {
  // Pin -110/-110 -> fair 50%. FD +110 -> EV = 0.5 * 2.1 - 1 = 5%.
  const hits = findEdges([game({ pin: [h2h(-110, -110)], books: { fanduel: [h2h(110, -130)] } })], "basketball_nba", { now: NOW });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].pick, "Celtics ML");
  assert.equal(hits[0].book, "FD");
  assert.ok(Math.abs(hits[0].ev - 0.05) < 1e-9);
  assert.equal(hits[0].betterLine, false);
});

test("below threshold, out of odds range, started games, stale Pin are skipped; BetMGM is a scanned book", () => {
  const g = (books, extra) => game({ pin: [h2h(-110, -110)], books }, extra);
  assert.equal(findEdges([g({ fanduel: [h2h(102, -130)] })], "basketball_nba", { now: NOW }).length, 0); // EV 1%
  const mgm = findEdges([g({ betmgm: [h2h(120, -140)] })], "basketball_nba", { now: NOW });
  assert.equal(mgm.length, 1);
  assert.equal(mgm[0].book, "BetMGM");
  assert.equal(shortBook(mgm[0]), "MGM");
  assert.equal(findEdges([g({ fanduel: [h2h(120, -140)] }, { commence_time: new Date(NOW - 1).toISOString() })], "basketball_nba", { now: NOW }).length, 0);
  const stale = g({ fanduel: [h2h(120, -140)] });
  stale.bookmakers[0].last_update = new Date(NOW - 60 * 60e3).toISOString();
  assert.equal(findEdges([stale], "basketball_nba", { now: NOW }).length, 0);
  const longshot = game({ pin: [h2h(-500, 400)], books: { fanduel: [h2h(-450, 500)] } });
  assert.equal(findEdges([longshot], "basketball_nba", { now: NOW }).length, 0);
});

test("Virginia schools are skipped in college only", () => {
  const va = game({ pin: [h2h(-110, -110)], books: { fanduel: [h2h(110, -130)] } }, { home_team: "Virginia Tech Hokies" });
  assert.equal(findEdges([va], "basketball_ncaab", { now: NOW }).length, 0);
  assert.equal(findEdges([va], "basketball_nba", { now: NOW }).length, 1);
});

test("keeps only the best book per selection", () => {
  const hits = findEdges(
    [game({ pin: [h2h(-110, -110)], books: { fanduel: [h2h(106, -130)], draftkings: [h2h(112, -135)] } })],
    "basketball_nba",
    { now: NOW }
  );
  assert.equal(hits.length, 1);
  assert.equal(hits[0].book, "DK");
});

test("lineOk: only equal or strictly better numbers", () => {
  const pinDog = { name: "Knicks", point: 3 };
  assert.ok(lineOk("spreads", pinDog, { point: 3 }));
  assert.ok(lineOk("spreads", pinDog, { point: 3.5 }));
  assert.ok(!lineOk("spreads", pinDog, { point: 2.5 }));
  const pinFav = { name: "Celtics", point: -3 };
  assert.ok(lineOk("spreads", pinFav, { point: -2.5 }));
  assert.ok(!lineOk("spreads", pinFav, { point: -3.5 }));
  assert.ok(lineOk("totals", { name: "Over", point: 220.5 }, { point: 219.5 }));
  assert.ok(!lineOk("totals", { name: "Over", point: 220.5 }, { point: 221.5 }));
  assert.ok(lineOk("totals", { name: "Under", point: 220.5 }, { point: 221.5 }));
  assert.ok(!lineOk("totals", { name: "Under", point: 220.5 }, { point: 219.5 }));
});

test("better spread number at a book is flagged with conservative EV", () => {
  // Pin Knicks +3 -110/-110 (fair 50%). DK has Knicks +3.5 +105 -> EV >= 2.5%; FD Knicks +2.5 +120 must be ignored.
  const hits = findEdges(
    [game({
      pin: [spread(3, -110, -110)],
      books: { draftkings: [spread(3.5, -125, 105)], fanduel: [spread(2.5, -140, 120)] },
    })],
    "basketball_nba",
    { now: NOW, minEv: 0.02 }
  );
  assert.equal(hits.length, 1);
  assert.equal(hits[0].book, "DK");
  assert.equal(hits[0].pick, "Knicks +3.5");
  assert.equal(hits[0].betterLine, true);
  assert.equal(hits[0].pinPoint, 3);
  assert.match(formatHit(hits[0]), /EV ≥ \+2\.5%/);
  assert.match(formatHit(hits[0]), /at Pin's \+3/);
});

test("better total number works for Over and Under", () => {
  const hits = findEdges(
    [game({ pin: [total(220.5, -110, -110)], books: { fanduel: [total(219.5, 106, -130)], draftkings: [total(221.5, -130, 106)] } })],
    "basketball_nba",
    { now: NOW }
  );
  assert.deepEqual(hits.map((h) => `${h.pick} ${h.book}`).sort(), ["Over 219.5 FD", "Under 221.5 DK"]);
});

// --- runMonitor ---

function harness(envs, games, propEvent = null) {
  const mem = {};
  const pushes = [];
  const calls = [];
  const store = { get: async (k) => mem[k] ?? null, setJSON: async (k, v) => { mem[k] = structuredClone(v); } };
  globalThis.fetch = async (url, opts) => {
    url = String(url);
    calls.push(url);
    if (url.includes("site.api.espn.com")) return new Response(JSON.stringify({ injuries: [] }));
    if (/\/events\/[^/]+\/odds/.test(url)) return new Response(JSON.stringify(propEvent || {}), { headers: { "x-requests-remaining": "8999" } });
    if (url.includes("/events")) return new Response(JSON.stringify([{ id: "g1", commence_time: START }]));
    if (url.includes("/odds")) return new Response(JSON.stringify(games), { headers: { "x-requests-remaining": "9000" } });
    pushes.push({ url, body: Object.fromEntries(new URLSearchParams(opts.body)) });
    return new Response("{}");
  };
  // CONS_REQUIRED off here: these fixtures have one book besides Pinnacle, so the consensus can't be checked
  const env = (k) => ({ ODDS_API_KEY: "x", PUSHOVER_TOKEN: "t", PUSHOVER_USER: "u", SPORTS: "basketball_nba", PROP_SPORTS: "off", CONFIRM_ML: "0", CONS_REQUIRED: "0", ALERT_PRICING: "pinnacle", STAKE_MAIN: "0", STAKE_PROP: "0", ...envs })[k];
  return { mem, pushes, calls, run: (now = NOW, force = false) => runMonitor({ store, env, now, force, log() {} }) };
}
const edgeGame = () => game({ pin: [h2h(-110, -110)], books: { fanduel: [h2h(110, -130)] } });

test("quiet hours: stops at 10 PM ET by default, overridable, and 0 is respected", async () => {
  const at = (h) => Date.parse("2026-11-04T05:00:00Z") + h * 3600e3; // midnight EST + h hours
  assert.match((await harness({}, []).run(at(22))).skipped, /outside scan hours/);
  assert.equal((await harness({}, []).run(at(21) + 45 * 60e3)).skipped, undefined);
  assert.match((await harness({}, []).run(at(8))).skipped, /outside scan hours/);
  assert.equal((await harness({ ACTIVE_END_HOUR_ET: "24" }, []).run(at(22))).skipped, undefined);
  assert.equal((await harness({ ACTIVE_START_HOUR_ET: "0" }, []).run(at(8))).skipped, undefined);
});

test("pushes once, dedupes, re-alerts on a better price, and saves open edges", async () => {
  const games = [edgeGame()];
  const h = harness({}, games);
  await h.run();
  assert.equal(h.pushes.length, 1);
  assert.match(h.pushes[0].body.message, /Celtics ML \+110 @ FD/);
  assert.equal(h.pushes[0].body.priority, "1"); // 5% EV -> high
  assert.equal(h.mem.edges.basketball_nba.hits.length, 1);

  await h.run(NOW + 15 * 60e3, true);
  assert.equal(h.pushes.length, 1, "same price should not re-alert");

  games[0].bookmakers[1].markets = [h2h(115, -135)];
  await h.run(NOW + 30 * 60e3, true);
  assert.equal(h.pushes.length, 2, "better price re-alerts");
});

test("MIN_EV=0 is honored instead of falling back to 3%", async () => {
  const g = game({ pin: [h2h(-110, -110)], books: { fanduel: [h2h(102, -130)] } }); // EV 1%
  assert.equal((await harness({}, [g]).run()).newHits.length, 0);
  assert.equal((await harness({ MIN_EV: "0" }, [g]).run()).newHits.length, 1);
});

test("one alert per edge (top 5, each with its own check link), then one summary for the rest", async () => {
  const many = Array.from({ length: 20 }, (_, i) => ({
    ...game({ pin: [h2h(-110, -110)], books: { fanduel: [h2h(110 + i, -130)] } }),
    id: `g${i}`,
    home_team: `Home Team Number ${i}`,
    away_team: `Away Team Number ${i}`,
  }));
  many.forEach((g, i) => g.bookmakers.forEach((b) => b.markets.forEach((m) => (m.outcomes[0].name = `Home Team Number ${i}`))));
  const h = harness({ URL: "https://jason-line-alerts.netlify.app", RUN_TOKEN: "tok" }, many);
  await h.run();
  assert.equal(h.pushes.length, 6, "5 individual + 1 summary");
  const singles = h.pushes.slice(0, 5).map((p) => p.body);
  // best first, each its own pick and its own /check link for that game
  assert.match(singles[0].title, /^\+14\.5% A\+ · Home Team Number 19 ML \+129 @ FD$/);
  assert.deepEqual(singles.map((b) => new URL(b.url).searchParams.get("e")), ["g19", "g18", "g17", "g16", "g15"]);
  assert.ok(singles.every((b) => b.message.length <= 1024 && /Check price, then open FD/.test(b.url_title)));
  assert.ok(singles.every((b) => (b.message.match(/ @ FD\n/g) || []).length === 1), "one edge per message");
  const summary = h.pushes[5].body;
  assert.equal(summary.title, "+15 more edges");
  assert.equal(summary.url, "https://jason-line-alerts.netlify.app/edges?token=tok");
  assert.ok(summary.message.length <= 1024);
  // setting changes the count
  const h2 = harness({ ALERT_MAX_INDIVIDUAL: "2" }, many);
  await h2.run();
  assert.equal(h2.pushes.length, 3);
  // recent alerts log keeps every alerted edge for the edges page
  assert.equal(h.mem.alerts.length, 20);
  assert.equal(h.mem.alerts[0].alertedAt, NOW);
});

test("edges page lists recent alerts, marks ones the latest scan no longer has, and drops started games", () => {
  const [a, b] = findEdges([edgeGame(), { ...game({ pin: [h2h(-110, -110)], books: { draftkings: [h2h(112, -135)] } }), id: "g2" }], "basketball_nba", { now: NOW });
  const old = { ...a, key: "old", start: new Date(NOW - 1).toISOString(), pick: "Started ML" };
  const html = renderEdges({
    edges: { nba: { at: NOW, hits: [a] } },
    alerts: [{ ...b, alertedAt: NOW - 12 * 60e3 }, { ...a, alertedAt: NOW - 20 * 60e3 }, { ...old, alertedAt: NOW }],
    token: "t", now: NOW,
  });
  assert.match(html, /<h2>Recent alerts<\/h2>/);
  const recent = html.slice(html.indexOf("Recent alerts"));
  assert.match(recent, /alerted 12m ago · <b>not in latest scan<\/b>/);
  assert.match(recent, /alerted 20m ago · still in latest scan/);
  assert.doesNotMatch(recent, /Started ML/);
  assert.match(recent, /href="\/check\?token=t&#38;s=basketball_nba&#38;e=g2/);
  assert.doesNotMatch(renderEdges({ edges: {}, now: NOW }), /Recent alerts/);
});

test("edges page lists future edges, best first, and escapes text", () => {
  const hits = findEdges([edgeGame()], "basketball_nba", { now: NOW });
  const old = { ...hits[0], start: new Date(NOW - 1).toISOString(), pick: "Old ML" };
  const html = renderEdges({
    edges: { basketball_nba: { at: NOW - 10 * 60e3, hits: [old, { ...hits[0], game: "<script>x</script>" }] } },
    state: { remaining: 8123 },
    lastRun: { at: new Date(NOW - 5 * 60e3).toISOString() },
    now: NOW,
  });
  assert.match(html, /Celtics ML <b>\+110<\/b>/);
  assert.doesNotMatch(html, /Old ML/);
  assert.doesNotMatch(html, /<script>x/);
  assert.match(html, /8123 Odds API credits/);
  assert.match(renderEdges({ edges: null, now: NOW }), /No open edges/);
});

// --- props ---

const prop = (player, pt, over, under) => [
  { name: "Over", description: player, point: pt, price: over },
  { name: "Under", description: player, point: pt, price: under },
];
const propEvent = () => ({
  id: "g1",
  commence_time: START,
  home_team: "Celtics",
  away_team: "Knicks",
  bookmakers: [
    { key: "pinnacle", last_update: fresh, markets: [{ key: "player_points", outcomes: [...prop("Jayson Tatum", 27.5, -110, -110), ...prop("Jalen Brunson", 26.5, -110, -110)] }] },
    // FD: Tatum Over 27.5 +110 (EV 5%); Brunson Under 27.5 -105 at a better number than Pin's 26.5 (EV >= 2.4%, below 4%)
    { key: "fanduel", markets: [{ key: "player_points", outcomes: [...prop("Jayson Tatum", 27.5, 110, -140), ...prop("Jalen Brunson", 27.5, -125, -105)] }] },
    // DK: Brunson Under 27.5 +112 -> EV >= 6%; Tatum Over 28.5 +150 is a worse number, must be ignored
    { key: "draftkings", markets: [{ key: "player_points", outcomes: [...prop("Jayson Tatum", 28.5, 150, -190), ...prop("Jalen Brunson", 27.5, -150, 112)] }] },
  ],
});

test("prop edges: devig per player, better numbers count, worse numbers ignored", () => {
  const hits = findPropEdges(propEvent(), "basketball_nba", { now: NOW });
  assert.deepEqual(hits.map((h) => `${h.pick} ${h.book}`), ["Jalen Brunson Under 27.5 pts DK", "Jayson Tatum Over 27.5 pts FD"]);
  assert.equal(hits[0].betterLine, true);
  assert.match(formatHit(hits[0]), /at Pin's 26\.5 .*EV ≥ \+6\.0%/);
  assert.equal(findPropEdges({ ...propEvent(), commence_time: new Date(NOW - 1).toISOString() }, "basketball_nba", { now: NOW }).length, 0);
});

test("props: pulled for games within the window, hourly, and alerted with main lines", async () => {
  const h = harness({ PROP_SPORTS: "basketball_nba" }, [], propEvent());
  const s = await h.run();
  assert.equal(h.calls.filter((u) => u.includes("/events/g1/odds")).length, 1);
  assert.match(h.calls.find((u) => u.includes("/events/g1/odds")), /markets=player_points/);
  assert.match(s.props.basketball_nba, /pulled props for 1 games \(Pinnacle priced 1\), 2 edges/);
  assert.ok(h.pushes.some((p) => /Jayson Tatum Over 27\.5 pts \+110 @ FD/.test(p.body.message)));
  assert.equal(h.pushes.length, 2, "one alert per prop edge");
  assert.equal(h.mem.edges["props:g1"].hits.length, 2);
  assert.equal(s.remaining, 8999);

  await h.run(NOW + 15 * 60e3);
  assert.equal(h.calls.filter((u) => u.includes("/events/g1/odds")).length, 1, "not due again for an hour");
  await h.run(NOW + 60 * 60e3);
  assert.equal(h.calls.filter((u) => u.includes("/events/g1/odds")).length, 2);
});

test("props: games beyond the window are not pulled", async () => {
  const h = harness({ PROP_SPORTS: "basketball_nba", PROP_WINDOW_HOURS: "1" }, [], propEvent());
  const s = await h.run();
  assert.equal(h.calls.filter((u) => u.includes("/events/g1/odds")).length, 0);
  assert.match(s.props.basketball_nba, /no games due/);
});

// --- books on/off, links, cadence ---

test("resolveBooks matches keys and labels in any case", () => {
  assert.deepEqual([...resolveBooks("fanatics, Hard Rock, dk, nope")].sort(), ["draftkings", "fanatics", "hardrockbet"]);
  assert.deepEqual([...resolveBooks("thescore,caesars")].sort(), ["espnbet", "williamhill_us"]);
  assert.equal(resolveBooks("").size, 0);
});

test("BOOKS_OFF drops a book and the next-best book wins", async () => {
  const g = game({ pin: [h2h(-110, -110)], books: { fanduel: [h2h(106, -130)], draftkings: [h2h(112, -135)] } });
  const s = await harness({ BOOKS_OFF: "DK" }, [g]).run();
  assert.deepEqual(s.newHits.map((h) => h.book), ["FD"]);
  assert.deepEqual(s.booksOff, ["draftkings"]);
  assert.equal((await harness({ BOOKS_OFF: "dk,fd" }, [g]).run()).newHits.length, 0);
});

test("alert links to the best book: API deep link with {state}, else book homepage", async () => {
  const g = game({ pin: [h2h(-110, -110)], books: { fanduel: [h2h(110, -130)] } });
  g.bookmakers[1].markets[0].outcomes[0].link = "https://{state}.sportsbook.fanduel.com/addToBetslip?x=1";
  const h = harness({}, [g]);
  await h.run();
  assert.equal(h.pushes[0].body.url, "https://va.sportsbook.fanduel.com/addToBetslip?x=1");
  assert.equal(h.pushes[0].body.url_title, "Open FD");
  assert.ok(h.calls.some((u) => u.includes("/odds") && u.includes("includeLinks=true")));

  const h2 = harness({}, [game({ pin: [h2h(-110, -110)], books: { draftkings: [h2h(110, -130)] } })]);
  await h2.run();
  assert.equal(h2.pushes[0].body.url, "https://sportsbook.draftkings.com");
});

test("checks every 5 min within 1h of a game, every 15 within 4h", async () => {
  const pulls = (h) => h.calls.filter((u) => /\/odds\?/.test(u)).length;
  // START is 2h out: 15-minute cadence
  const h = harness({}, [edgeGame()]);
  await h.run(); await h.run(NOW + 5 * 60e3); await h.run(NOW + 15 * 60e3);
  assert.equal(pulls(h), 2);
  // 50 minutes before START: 5-minute cadence
  const t = NOW + 70 * 60e3;
  const h2 = harness({}, [edgeGame()]);
  await h2.run(t); await h2.run(t + 5 * 60e3); await h2.run(t + 10 * 60e3);
  assert.equal(pulls(h2), 3);
});

test("edges page has a Scan now button and shows scan results and errors", () => {
  const html = renderEdges({
    edges: {},
    lastRun: { at: new Date(NOW).toISOString(), newHits: [{}, {}], sports: { icehockey_nhl: "error: HTTP 500 boom", basketball_nba: "pulled 3 games, 0 edges" } },
    now: NOW,
    token: "a b&c",
    scanned: true,
  });
  assert.match(html, /<form method="post" action="\/edges\?token=a%20b%26c"/);
  assert.match(html, /Scan now/);
  assert.match(html, /Scan done · 2 new alerts sent/);
  assert.match(html, /NHL: HTTP 500 boom · Odds API problem, retries next scan/);
  assert.doesNotMatch(html, /basketball_nba: pulled/);
  assert.doesNotMatch(renderEdges({ edges: {}, now: NOW, token: "t" }), /Scan done/);
});

// --- settings page ---
import { currentSettings, parseSettingsForm, withSettings } from "../lib/settings.mjs";
import { renderSettings } from "../lib/page.mjs";

test("settings form round-trips and overrides env vars in a run", async () => {
  const form = new URLSearchParams();
  for (const k of ["draftkings", "fanduel", "espnbet", "betrivers", "williamhill_us", "hardrockbet", "betmgm"]) form.set(`book_${k}`, "on");
  form.set("sport_basketball_nba", "on");
  form.set("sport_icehockey_nhl", "on");
  form.set("props_basketball_nba", "on");
  form.set("prop_player_points", "on");
  form.set("prop_player_rebounds", "on");
  form.set("min_ev_ml", "2.5");
  form.set("min_ev_spread", "1.5");
  form.set("min_ev_total", "2");
  form.set("prop_min_ev", "5");
  form.set("start", "10");
  form.set("end", "23");
  const saved = parseSettingsForm(form);
  assert.deepEqual(saved, {
    BOOKS_OFF: "fanatics",
    BOOK_SHORTCUTS: "",
    SPORTS: "basketball_nba,icehockey_nhl",
    PROP_SPORTS: "basketball_nba",
    PROP_MARKETS: "player_points,player_rebounds",
    MIN_EV_ML: "0.025",
    MIN_EV_SPREAD: "0.015",
    MIN_EV_TOTAL: "0.02",
    PROP_MIN_EV: "0.05",
    ACTIVE_START_HOUR_ET: "10",
    ACTIVE_END_HOUR_ET: "23",
    ALERT_TTL_MIN: "10",
    ALERT_MAX_INDIVIDUAL: "5",
    CONFIRM_ML: "0",
    LOCK_ALERTS: "0",
    LOCK_MIN: "0.5",
    CONS_REQUIRED: "0",
    ALERT_PRICING: "pinnacle",
    TIP_INTERVAL_MIN: "5",
    NEAR_INTERVAL_MIN: "15",
    FAR_INTERVAL_MIN: "60",
    PROP_INTERVAL_MIN: "60",
    PROP_WINDOW_HOURS: "6",
    ALT_DAILY_CAP: "100",
    DAILY_CREDIT_CAP: "3000",
    STAKE_MAIN: "10",
    STAKE_PROP: "5",
    STAKE_PROP_A: "10",
    MAX_ODDS: "300",
    MIN_ODDS_MAIN: "-150",
    EV_BUMP_americanfootball_nfl: "0", EV_BUMP_americanfootball_ncaaf: "0", EV_BUMP_basketball_nba: "0",
    EV_BUMP_basketball_ncaab: "0", EV_BUMP_icehockey_nhl: "0", EV_BUMP_baseball_mlb: "0",
    LIVE_ALERT_HIT: "0", LIVE_ALERT_UNDER_ONE: "0", LIVE_ALERT_NEED_ONE: "0", LIVE_ALERT_FINAL: "0",
  });

  const cur = currentSettings(withSettings((k) => ({ MIN_EV: "0.03", BOOKS_OFF: "dk" })[k], saved));
  assert.equal(cur.minEvMl, 0.025);
  assert.equal(cur.minEvSpread, 0.015);
  assert.deepEqual([...cur.booksOff], ["fanatics"]);
  const html = renderSettings({ cur, token: "t", custom: true });
  assert.match(html, /name="book_fanatics">/);
  assert.match(html, /name="book_draftkings" checked/);
  assert.match(html, /name="min_ev_ml"[^>]*value="2.5"/);
  assert.match(html, /name="min_ev_spread"[^>]*value="1.5"/);
  assert.match(html, /<option value="23" selected>11 PM/);
  assert.match(html, /Reset to Netlify values/);

  // saved settings beat env vars inside runMonitor
  const g = game({ pin: [h2h(-110, -110)], books: { fanatics: [h2h(115, -135)], fanduel: [h2h(110, -130)] } });
  const h = harness({}, [g]);
  h.mem.settings = { BOOKS_OFF: "fanatics" };
  const s = await h.run();
  assert.deepEqual(s.newHits.map((x) => x.book), ["FD"]);
});

test("settings form guards bad input", () => {
  const s = parseSettingsForm(new URLSearchParams({ min_ev_ml: "abc", prop_min_ev: "-4", start: "20", end: "8" }));
  assert.equal(s.MIN_EV_ML, "0.03");
  assert.equal(s.PROP_MIN_EV, "0");
  assert.equal(s.ACTIVE_END_HOUR_ET, "21");
  assert.equal(s.SPORTS, "off");
  assert.equal(s.PROP_SPORTS, "off");
  assert.equal(s.BOOKS_OFF, "draftkings,fanduel,espnbet,betrivers,williamhill_us,fanatics,hardrockbet,betmgm");
});

test("NFL props: own markets per sport, defaults when none picked", async () => {
  const { propMarketsFor } = await import("../lib/scan.mjs");
  const chosen = ["player_points", "player_pass_yds", "player_receptions"];
  assert.deepEqual(propMarketsFor("basketball_nba", chosen), ["player_points"]);
  assert.deepEqual(propMarketsFor("americanfootball_nfl", chosen), ["player_pass_yds", "player_receptions"]);
  assert.deepEqual(propMarketsFor("americanfootball_nfl", ["player_points"]), ["player_pass_yds", "player_rush_yds", "player_receptions", "player_reception_yds"]);

  const form = new URLSearchParams({ props_americanfootball_nfl: "on", props_basketball_nba: "on", prop_player_rebounds: "on" });
  const saved = parseSettingsForm(form);
  assert.equal(saved.PROP_SPORTS, "basketball_nba,americanfootball_nfl");
  assert.equal(saved.PROP_MARKETS, "player_rebounds,player_pass_yds,player_rush_yds,player_receptions,player_reception_yds");
  const html = renderSettings({ cur: currentSettings(withSettings(() => undefined, saved)), token: "t" });
  assert.match(html, /NFL player props/);
  assert.match(html, /name="props_americanfootball_nfl" checked/);
  assert.match(html, /name="prop_player_receptions" checked> Receptions/);
  assert.match(html, /name="prop_player_points"> Points/);
});

test("NFL props run: requests only NFL markets and formats the pick", async () => {
  const ev = {
    id: "g1", commence_time: START, home_team: "Chiefs", away_team: "Bills",
    bookmakers: [
      { key: "pinnacle", last_update: fresh, markets: [{ key: "player_reception_yds", outcomes: prop("Travis Kelce", 54.5, -110, -110) }] },
      { key: "fanduel", markets: [{ key: "player_reception_yds", outcomes: prop("Travis Kelce", 54.5, 110, -140) }] },
    ],
  };
  const h = harness({ PROP_SPORTS: "americanfootball_nfl", PROP_MARKETS: "player_points,player_reception_yds", SPORTS: "americanfootball_nfl" }, [], ev);
  const s = await h.run();
  const url = h.calls.find((u) => u.includes("/events/g1/odds"));
  assert.match(url, /\/americanfootball_nfl\/events\/g1\/odds/);
  assert.match(url, /markets=player_reception_yds&/);
  assert.match(s.props.americanfootball_nfl, /pulled props for 1 games \(Pinnacle priced 1\), 1 edges/);
  assert.match(h.pushes[0].body.message, /Travis Kelce Over 54\.5 rec yds \+110 @ FD\n[\s\S]*?\n  NFL · Bills @ Chiefs/);
});

test("edges page: each card has an Open <book> link (deep link, else book site, never non-https)", () => {
  const base = findEdges([edgeGame()], "basketball_nba", { now: NOW })[0];
  const html = renderEdges({
    edges: { nba: { at: NOW, hits: [
      { ...base, link: "https://sportsbook.fanduel.com/addToBetslip?a=1&b=2" },
      { ...base, sel: "x", pick: "Old ML", book: "DK", bookKey: "draftkings", link: undefined },
      { ...base, sel: "y", pick: "Bad ML", book: "Weird", bookKey: "nope", link: "javascript:alert(1)" },
    ] } },
    now: NOW,
  });
  assert.match(html, /<a class="open" href="https:\/\/sportsbook\.fanduel\.com\/addToBetslip\?a=1&#38;b=2"[^>]*>Open FD<\/a>/);
  assert.match(html, /href="https:\/\/sportsbook\.draftkings\.com"[^>]*>Open DK/);
  assert.doesNotMatch(html, /javascript:/);
  assert.doesNotMatch(html, /Open Weird/);
});

// --- alert expiry + re-check ---
import { recheck, checkUrl } from "../lib/scan.mjs";
import { renderCheck } from "../lib/page.mjs";

test("alerts expire, show when found, and link to the check page", async () => {
  const h = harness({ URL: "https://jason-line-alerts.netlify.app", RUN_TOKEN: "tok" }, [edgeGame()]);
  await h.run();
  const b = h.pushes[0].body;
  assert.equal(b.ttl, "600");
  assert.equal(b.timestamp, String(Math.floor(NOW / 1000)));
  assert.match(b.message, /Found 3:00 PM ET · expires in 10 min/);
  const u = new URL(b.url);
  assert.equal(u.origin + u.pathname, "https://jason-line-alerts.netlify.app/check");
  assert.equal(u.searchParams.get("token"), "tok");
  assert.equal(u.searchParams.get("s"), "basketball_nba");
  assert.equal(u.searchParams.get("e"), "g1");
  assert.equal(u.searchParams.get("m"), "h2h");
  assert.equal(u.searchParams.get("n"), "Celtics");
  assert.equal(u.searchParams.get("b"), "fanduel");
  assert.equal(u.searchParams.get("o"), "110");
  assert.match(b.url_title, /Check price, then open FD/);

  const h2 = harness({ ALERT_TTL_MIN: "0" }, [edgeGame()]); // no URL -> falls back to book link, no ttl
  await h2.run();
  assert.equal(h2.pushes[0].body.ttl, undefined);
  assert.equal(h2.pushes[0].body.url, "https://sportsbook.fanduel.com");
});

test("recheck: still +EV, Pinnacle moved against, book line gone, started", () => {
  const ev = edgeGame();
  const q = { market: "h2h", side: "Celtics", bookKey: "fanduel" };
  let r = recheck(ev, "basketball_nba", q, NOW);
  assert.equal(r.status, "ok");
  assert.ok(Math.abs(r.hit.ev - 0.05) < 1e-9);
  // Pinnacle moves to Celtics +105 / Knicks -125: Celtics fair drops, same FD +110 is now -EV-ish
  ev.bookmakers[0].markets = [h2h(115, -135)];
  r = recheck(ev, "basketball_nba", q, NOW);
  assert.ok(r.hit.ev < 0.01);
  // other books ignored even if better
  ev.bookmakers.push({ key: "draftkings", markets: [h2h(150, -170)] });
  assert.equal(recheck(ev, "basketball_nba", q, NOW).hit.book, "FD");
  assert.equal(recheck(ev, "basketball_nba", { ...q, bookKey: "betrivers" }, NOW).status, "nobook");
  assert.equal(recheck({ ...ev, commence_time: new Date(NOW - 1).toISOString() }, "basketball_nba", q, NOW).status, "started");
  // props
  const pr = recheck(propEvent(), "basketball_nba", { market: "player_points", side: "Under", player: "Jalen Brunson", bookKey: "draftkings" }, NOW);
  assert.equal(pr.hit.pick, "Jalen Brunson Under 27.5 pts");
});

test("check page: verdicts and what changed", () => {
  const base = findEdges([edgeGame()], "basketball_nba", { now: NOW })[0];
  const then = { odds: 110, fair: -100, pinPrice: -110, ev: 0.05, at: NOW - 10 * 60e3, bookKey: "fanduel", point: null };
  let html = renderCheck({ then, result: { status: "ok", hit: base }, token: "t", now: NOW, book: "FD" });
  assert.match(html, /Still \+EV · \+5\.0%/);
  assert.match(html, /Nothing meaningful moved/);
  assert.match(html, /Alert \(10m ago\)/);
  const moved = { ...base, fair: 120, pinPrice: 115, ev: -0.045 };
  html = renderCheck({ then, result: { status: "ok", hit: moved }, token: "t", now: NOW, book: "FD" });
  assert.match(html, /Gone · -4\.5% EV/);
  assert.match(html, /Pinnacle moved against this side: fair -100 → \+120/);
  assert.match(renderCheck({ then, result: { status: "nobook" }, now: NOW, book: "FD" }), /FD no longer offers this line/);
  assert.match(renderCheck({ then, result: { status: "started" }, now: NOW, book: "FD" }), /Game has started/);
  assert.match(renderCheck({ then, error: "HTTP 500", now: NOW, book: "FD" }), /Couldn't re-check: HTTP 500/);
  // edges cards link to /check
  const edges = renderEdges({ edges: { nba: { at: NOW, hits: [base] } }, token: "t", now: NOW });
  assert.match(edges, /href="\/check\?token=t&#38;s=basketball_nba[^"]*">Check price/);
  assert.equal(checkUrl("", "", base), null);
});

test("check links round-trip for moneyline, spread, total, and props (h2h has a digit)", async () => {
  const { parseCheckParams } = await import("../lib/scan.mjs");
  const ml = findEdges([edgeGame()], "americanfootball_ncaaf", { now: NOW })[0];
  const sp = findEdges([game({ pin: [spread(3, -110, -110)], books: { hardrockbet: [spread(3.5, -125, 105)] } })], "basketball_nba", { now: NOW, minEv: 0.02 })[0];
  const tot = findEdges([game({ pin: [total(220.5, -110, -110)], books: { fanduel: [total(219.5, 106, -130)] } })], "basketball_nba", { now: NOW })[0];
  const pr = findPropEdges(propEvent(), "basketball_nba", { now: NOW })[0];
  for (const h of [ml, sp, tot, pr]) {
    const url = new URL(checkUrl("https://x.netlify.app", "tok", h, NOW));
    const c = parseCheckParams(url.searchParams);
    assert.ok(c.ok, `${h.market} link should parse`);
    assert.equal(c.market, h.market);
    assert.equal(c.side, h.side);
    assert.equal(c.player, h.player || "");
    assert.equal(c.eventId, h.eventId);
    assert.equal(c.then.bookKey, h.bookKey);
    assert.equal(c.then.odds, h.odds);
    assert.equal(c.then.point, h.point ?? null);
  }
  assert.equal(parseCheckParams(new URLSearchParams("m=h2h&s=x")).ok, false);
});

test("Shortcut books: buttons run the iPhone Shortcut; others use https links; Caesars VA path matches the app", async () => {
  const { openLink, BOOK_URLS } = await import("../lib/scan.mjs");
  const sc = new Set(["betrivers"]);
  assert.equal(openLink("betrivers", "https://va.betrivers.com/x", sc), "shortcuts://run-shortcut?name=Open%20BetRivers");
  assert.equal(openLink("fanduel", "https://sportsbook.fanduel.com/x", sc), "https://sportsbook.fanduel.com/x");
  assert.equal(openLink("draftkings", "javascript:x", sc), "https://sportsbook.draftkings.com");
  assert.match(BOOK_URLS.williamhill_us, /\/us\/va\/bet\/$/);

  const base = { ...findEdges([edgeGame()], "basketball_nba", { now: NOW })[0], book: "BetRivers", bookKey: "betrivers" };
  const html = renderEdges({ edges: { nba: { at: NOW, hits: [base] } }, now: NOW, shortcutBooks: sc });
  assert.match(html, /href="shortcuts:\/\/run-shortcut\?name=Open%20BetRivers"[^>]*>Open BetRivers/);
  const chk = renderCheck({ then: { bookKey: "betrivers", odds: 110 }, result: { status: "ok", hit: base }, now: NOW, book: "BetRivers", shortcutBooks: sc });
  assert.match(chk, /shortcuts:\/\/run-shortcut\?name=Open%20BetRivers/);

  const saved = parseSettingsForm(new URLSearchParams({ sc_betrivers: "on", book_betrivers: "on" }));
  assert.equal(saved.BOOK_SHORTCUTS, "betrivers");
  assert.match(renderSettings({ cur: currentSettings(withSettings(() => undefined, saved)), token: "t" }), /name="sc_betrivers" checked/);

  // Pushover fallback (no site URL) honors shortcuts too
  const g = game({ pin: [h2h(-110, -110)], books: { betrivers: [h2h(110, -130)] } });
  const h = harness({ BOOK_SHORTCUTS: "betrivers" }, [g]);
  await h.run();
  assert.equal(h.pushes[0].body.url, "shortcuts://run-shortcut?name=Open%20BetRivers");
});

test("separate EV thresholds for moneyline, spreads, totals (fall back to MIN_EV)", async () => {
  const { minEvFor } = await import("../lib/settings.mjs");
  const env = (m) => (k) => m[k];
  assert.equal(minEvFor(env({}), "h2h"), 0.03);
  assert.equal(minEvFor(env({ MIN_EV: "0.025" }), "spreads"), 0.025);
  assert.equal(minEvFor(env({ MIN_EV: "0.025", MIN_EV_SPREAD: "0.015" }), "spreads"), 0.015);
  assert.equal(minEvFor(env({ MIN_EV_TOTAL: "0" }), "totals"), 0);
  assert.equal(minEvFor(env({}), "player_points"), 0.04);

  // Same 2% edge on a ML and a spread: only the spread clears when spreads are at 1.5% and ML at 3%.
  const g = game({
    pin: [h2h(-110, -110), spread(3, -110, -110)],
    books: { fanduel: [h2h(104, -130), spread(3, -130, 104)] },
  });
  const s = await harness({ MIN_EV_SPREAD: "0.015" }, [g]).run();
  assert.deepEqual(s.newHits.map((h) => h.market), ["spreads"]);
  const s2 = await harness({}, [g]).run();
  assert.equal(s2.newHits.length, 0);
});

test("scan intervals are editable in settings, clamped to the 5-minute scheduler, and drive the cadence", async () => {
  const saved = parseSettingsForm(new URLSearchParams({ tip_min: "2", near_min: "10", far_min: "120", prop_min: "30", prop_window: "3" }));
  assert.equal(saved.TIP_INTERVAL_MIN, "5");
  assert.equal(saved.NEAR_INTERVAL_MIN, "10");
  assert.equal(saved.FAR_INTERVAL_MIN, "120");
  assert.equal(saved.PROP_INTERVAL_MIN, "30");
  assert.equal(saved.PROP_WINDOW_HOURS, "3");
  const html = renderSettings({ cur: currentSettings(withSettings(() => undefined, saved)), token: "t" });
  assert.match(html, /name="near_min"[^>]*value="10"/);
  assert.match(html, /name="prop_window"[^>]*value="3"/);

  // START is 2h out -> "within 4 hours" cadence, now 10 min from saved settings
  const pulls = (h) => h.calls.filter((u) => /\/odds\?/.test(u)).length;
  const h = harness({}, [edgeGame()]);
  h.mem.settings = { NEAR_INTERVAL_MIN: "10" };
  await h.run(); await h.run(NOW + 5 * 60e3); await h.run(NOW + 10 * 60e3);
  assert.equal(pulls(h), 2);
});

// --- stake + grade rules ---
import { stakeFor, gradeFor } from "../lib/scan.mjs";

test("stake and grade rules", () => {
  const h = (ev, odds = -110, extra = {}) => ({ ev, odds, market: "h2h", sport: "NBA", sportKey: "basketball_nba", ...extra });
  // base tiers
  assert.equal(stakeFor(h(0.030)), 10);
  assert.equal(stakeFor(h(0.049)), 10);
  assert.equal(stakeFor(h(0.050)), 15);
  assert.equal(stakeFor(h(0.0795)), 25, "7.95% shows as 8.0% -> 8% tier");
  assert.equal(stakeFor(h(0.079)), 15);
  assert.equal(stakeFor(h(0.080)), 25);
  assert.equal(stakeFor(h(0.119)), 25);
  assert.equal(stakeFor(h(0.12)), 30);
  assert.equal(stakeFor(h(0.25)), 30);
  assert.equal(stakeFor(h(0.02)), 5, "below 3% (lowered threshold) -> $5");
  // longshot halving, then rounding to nearest $5 (min $5)
  assert.equal(stakeFor(h(0.046, 200)), 5);   // the example: Kentucky ML +200, EV 4.6% -> $5
  assert.equal(stakeFor(h(0.046, 199)), 10);
  assert.equal(stakeFor(h(0.06, 250)), 10);   // 15/2 = 7.5 -> 10
  assert.equal(stakeFor(h(0.09, 300)), 15);   // 25/2 = 12.5 -> 15
  assert.equal(stakeFor(h(0.13, 210)), 15);   // 30/2
  // NCAAF spreads cap $10 (after longshot halving)
  assert.equal(stakeFor(h(0.09, -110, { market: "spreads", sportKey: "americanfootball_ncaaf", sport: "NCAAF" })), 10);
  assert.equal(stakeFor(h(0.09, -110, { market: "h2h", sportKey: "americanfootball_ncaaf", sport: "NCAAF" })), 25);
  assert.equal(stakeFor(h(0.09, -110, { market: "spreads" })), 25);
  // grades
  assert.deepEqual([0.08, 0.079, 0.06, 0.059, 0.04, 0.039, 0.03, 0.02].map((e) => gradeFor(h(e))), ["A+", "A", "A", "B", "B", "C", "C", "D"]);
});

test("alert line format with grade, stake and VERIFY label", () => {
  const base = {
    pick: "Kentucky ML", odds: 200, book: "BetRivers", bookKey: "betrivers", fair: 187, pinPrice: 178, ev: 0.046, market: "h2h",
    sport: "NCAAB", sportKey: "basketball_ncaab", game: "Tennessee @ Kentucky", start: START, betterLine: false,
  };
  const lines = formatHit(base).split("\n");
  assert.equal(lines[0], "Kentucky ML +200 @ BR");
  assert.equal(lines[1], "  fair +187 (Pin +178) · EV +4.6% · Grade B · stake $5");
  assert.match(lines[2], /^  NCAAB · Tennessee @ Kentucky · /);
  const hot = formatHit({ ...base, odds: 150, ev: 0.135 });
  assert.match(hot, /EV \+13\.5% · Grade A\+ · stake \$30\n  VERIFY: stale Pinnacle \/ injury\?\n/);
  // better number sizes off the floor
  const bn = formatHit({ ...base, pick: "Kentucky +3.5", odds: -110, market: "spreads", betterLine: true, pinPoint: 3, ev: 0.051 });
  assert.match(bn, /EV ≥ \+5\.1% · Grade B · stake \$15/);
});

test("check page shows grade and stake (now and at alert), skip when not +EV", () => {
  const hit = { ...findEdges([edgeGame()], "basketball_nba", { now: NOW })[0] }; // EV 5% at +110 -> B, $15
  const then = { odds: 110, fair: -100, pinPrice: -110, ev: 0.05, at: NOW - 60e3, bookKey: "fanduel", market: "h2h", sportKey: "basketball_nba" };
  let html = renderCheck({ then, result: { status: "ok", hit }, now: NOW, book: "FD" });
  assert.match(html, /Still \+EV · \+5\.0%<div class="stake">Grade B · stake \$15<\/div>/);
  assert.match(html, /Grade · stake<\/span><span class="cmp"><span class="then">B · \$15<\/span><span class="now">B · \$15/);
  html = renderCheck({ then, result: { status: "ok", hit: { ...hit, ev: 0.01 } }, now: NOW, book: "FD" });
  assert.match(html, /Skip, or at most \$5/);
  assert.match(html, /<span class="now">skip<\/span>/);
  html = renderCheck({ then, result: { status: "ok", hit: { ...hit, ev: 0.14 } }, now: NOW, book: "FD" });
  assert.match(html, /VERIFY: stale Pinnacle/);
});

test("settings page is grouped into collapsible sections with summaries; field names unchanged", () => {
  const cur = currentSettings(withSettings((k) => ({ BOOKS_OFF: "fanatics", BOOK_SHORTCUTS: "betrivers" })[k], {}));
  const html = renderSettings({ cur, token: "t" });
  assert.equal((html.match(/<details[ >]/g) || []).length, 6); // Stakes section added 12/25
  assert.match(html, /<details id="live">/); // closed unless opened from /live
  const opened = renderSettings({ cur, token: "t", open: "live" });
  assert.match(opened, /<details id="live" open>/);
  assert.match(opened, /action="\/settings\?token=t&open=live"/); // stays open after Save
  assert.match(html, /<span class="st">Live tracker alerts<\/span><span class="sum">Under is one away from losing · Bet won or lost at final/);
  assert.match(html, /name="live_underOne" checked/);
  assert.match(html, /name="live_hit">/);
  assert.match(html, /<span class="st">Books<\/span><span class="sum">7 of 8 on · 1 via Shortcut/);
  assert.match(html, /<span class="sum">ML 3% · Spr 3% · Tot 3% · Props 4%/);
  assert.match(html, /9 AM–10 PM ET · 5\/15\/60 min · props 60 min/);
  for (const name of ["book_fanatics", "sc_betrivers", "sport_basketball_nba", "props_americanfootball_nfl", "prop_player_points",
    "min_ev_ml", "min_ev_spread", "min_ev_total", "prop_min_ev", "ttl", "start", "end", "tip_min", "near_min", "far_min", "prop_min", "prop_window"]) {
    assert.match(html, new RegExp(`name="${name}"`), name);
  }
  assert.match(html, /name="book_fanatics">/);
  assert.match(html, /name="sc_betrivers" checked/);
});

test("check page header names the sport", () => {
  const then = { odds: 270, ev: 0.046, bookKey: "espnbet", market: "h2h", sportKey: "basketball_ncaab" };
  assert.match(renderCheck({ then, result: { status: "nobook" }, now: NOW, book: "theScore", pick: "UConn Huskies ML" }),
    /class="status"><b>NCAAB<\/b> · UConn Huskies ML @ theScore/);
});

// --- "already bet" flags (Bet Tracker sheet, read-only) ---
import { gameKeyFor, parseOpenBets, betFlags, bookKeyFromName, isMiddle, loadOpenBets, READONLY_SCOPE } from "../lib/bets.mjs";
import { generateKeyPairSync } from "node:crypto";

// The Pending tab's header row (A:T), per the spec and the live sheet.
const HEADER = ["sheetRow", "id", "book", "sport", "betType", "pick", "odds", "stake", "potentialPayout", "legs", "status", "loggedAt",
  "fairOdds", "evPct", "closeFair", "clvPct", "funding", "bonusEarned", "gameDate", "gameKey"];
const betRow = (o) => HEADER.map((h) => (o[h] ?? ""));

test("gameKey matches the sheet's format for ML, spread, total and props", () => {
  const ml = findEdges([edgeGame()], "basketball_nba", { now: NOW })[0];
  assert.equal(gameKeyFor(ml), "g1|h2h|Celtics|");
  const sp = findEdges([game({ pin: [spread(3, -110, -110)], books: { fanduel: [spread(3.5, -125, 105)] } })], "basketball_nba", { now: NOW, minEv: 0.02 })[0];
  assert.equal(gameKeyFor(sp), "g1|spreads|Knicks|3.5");
  const tot = findEdges([game({ pin: [total(220.5, -110, -110)], books: { fanduel: [total(219.5, 106, -130)] } })], "basketball_nba", { now: NOW })[0];
  assert.equal(gameKeyFor(tot), "g1|totals|Over|219.5");
  const pr = findPropEdges(propEvent(), "basketball_nba", { now: NOW }).find((h) => h.player === "Jayson Tatum");
  assert.equal(gameKeyFor(pr), "g1|player_points|Jayson Tatum Over|27.5");
});

test("parseOpenBets: Pending tab — blank status counts, 'none' placeholder, bonus rows, date serials ignored", () => {
  assert.deepEqual(parseOpenBets([HEADER, ["none"]]), []);
  const open = parseOpenBets([
    HEADER,
    betRow({ sheetRow: "445", id: "x", book: "FanDuel", odds: "800", stake: "50", status: "", funding: "bonus", gameDate: "46332", gameKey: "g1|h2h|Celtics|" }),
    betRow({ sheetRow: "446", id: "y", book: "DraftKings", odds: "-850", stake: "358", status: "pending", funding: "cash", gameDate: "46332", gameKey: "g1|h2h|Knicks|" }),
  ]);
  assert.deepEqual(open.map((b) => [b.id, b.bonus, b.sheetRow]), [["x", true, "445"], ["y", false, "446"]]);
  const f = betFlags({ eventId: "g1", market: "h2h", side: "Celtics", bookKey: "draftkings", book: "DK" }, open);
  assert.deepEqual(f.map((x) => x.level), ["conflict", "same"]);
  assert.match(f[0].text, /Knicks ML -850 \$358/);
  assert.match(f[1].text, /^✓ You have \$50 bonus on this \(FanDuel \+800\)$/);
});

test("parseOpenBets: header-driven columns, pending only, gameKey required, book names mapped", () => {
  const open = parseOpenBets([
    HEADER,
    betRow({ id: "a", book: "theScore Bet", odds: "108", stake: "10", status: "pending", gameKey: "g1|spreads|Knicks|3.5" }),
    betRow({ id: "b", book: "DraftKings", odds: "-110", stake: "$12.50", status: "win", gameKey: "g1|h2h|Celtics|" }),
    betRow({ id: "c", book: "FanDuel", odds: "-110", stake: "10", status: "pending", gameKey: "" }),
    betRow({ id: "d", book: "Hard Rock Bet", odds: "120", stake: "5", status: "Pending", gameKey: "g1|player_points|Jayson Tatum Under|27.5" }),
  ]);
  assert.deepEqual(open.map((b) => b.id), ["a", "d"]);
  assert.equal(open[0].bookKey, "espnbet");
  assert.equal(open[0].point, 3.5);
  assert.equal(open[1].bookKey, "hardrockbet");
  assert.equal(open[1].player, "Jayson Tatum");
  assert.equal(open[1].ou, "Under");
  assert.equal(bookKeyFromName("BetRivers"), "betrivers");
  assert.equal(bookKeyFromName("Caesars"), "williamhill_us");
  assert.equal(bookKeyFromName("bet365"), "");
  // reordered columns still work
  const swapped = [["gameKey", "status", "stake", "book", "odds"], ["g1|h2h|Celtics|", "pending", "7", "FanDuel", "+110"]];
  assert.equal(parseOpenBets(swapped)[0].stake, 7);
});

test("betFlags: same side, other side, same-book conflict, same game other market", () => {
  const hit = { eventId: "g1", market: "spreads", side: "Knicks", point: 3.5, bookKey: "fanduel", book: "FD" };
  const open = (rows) => parseOpenBets([HEADER, ...rows.map(betRow)]);

  let f = betFlags(hit, open([{ book: "DraftKings", odds: "-110", stake: "10", status: "pending", gameKey: "g1|spreads|Knicks|3" }]));
  assert.deepEqual(f.map((x) => x.level), ["same"]);
  assert.match(f[0].text, /^✓ You have \$10 on this \(DraftKings -110 at \+3\)$/);

  f = betFlags(hit, open([{ book: "BetRivers", odds: "-105", stake: "20", status: "pending", gameKey: "g1|spreads|Celtics|-2.5" }]));
  assert.deepEqual(f.map((x) => x.level), ["opposite"]);
  assert.match(f[0].text, /⚠ You have the other side \(BetRivers Celtics -2\.5 -105 \$20\) — possible middle\/hedge/);

  f = betFlags(hit, open([{ book: "FanDuel", odds: "-110", stake: "10", status: "pending", gameKey: "g1|spreads|Celtics|-3.5" }]));
  assert.deepEqual(f.map((x) => x.level), ["conflict"]);
  assert.match(f[0].text, /⛔ Other side already at FD: Celtics -3\.5 -110 \$10 — never opposite sides at one book/);

  f = betFlags(hit, open([{ book: "Caesars", odds: "105", stake: "10", status: "pending", gameKey: "g1|totals|Over|220.5" }]));
  assert.deepEqual(f.map((x) => x.level), ["event"]);
  assert.match(f[0].text, /ℹ Also on this game: Over 220\.5 \+105 \(Caesars\)/);

  // props: other player = same game info; same player other half = opposite
  const ph = { eventId: "g1", market: "player_points", side: "Over", player: "Jayson Tatum", point: 27.5, bookKey: "fanduel", book: "FD" };
  f = betFlags(ph, open([
    { book: "DraftKings", odds: "-115", stake: "10", status: "pending", gameKey: "g1|player_points|Jayson Tatum Under|28.5" },
    { book: "DraftKings", odds: "-110", stake: "5", status: "pending", gameKey: "g1|player_points|Jalen Brunson Over|26.5" },
  ]));
  assert.deepEqual(f.map((x) => x.level), ["opposite", "event"]);
  assert.match(f[0].text, /middle\/hedge/); // Over 27.5 + Under 28.5 -> 28 wins both

  assert.deepEqual(betFlags({ ...hit, eventId: "zzz" }, open([{ book: "FanDuel", status: "pending", gameKey: "g1|h2h|Celtics|" }])), []);
  assert.equal(isMiddle({ market: "spreads", point: 3.5 }, { point: -3.5 }), false);
  assert.equal(isMiddle({ market: "totals", side: "Under", point: 221 }, { point: 221 }), false);
});

test("sheet is only read: readonly scope, values GET, flags land in the alert, failures never block alerts", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const games = [edgeGame()];
  const h = harness({ GOOGLE_SA_EMAIL: "monitor@proj.iam.gserviceaccount.com", GOOGLE_SA_KEY: pem.replace(/\n/g, "\\n") }, games);
  const inner = globalThis.fetch;
  const google = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.startsWith("https://oauth2.googleapis.com/token")) {
      const jwt = new URLSearchParams(opts.body).get("assertion");
      google.push({ u, method: opts.method, claim: JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString()) });
      return new Response(JSON.stringify({ access_token: "tok" }));
    }
    if (u.startsWith("https://sheets.googleapis.com/")) {
      google.push({ u, method: opts.method || "GET" });
      return new Response(JSON.stringify({ values: [HEADER, betRow({ book: "BetRivers", odds: "105", stake: "10", status: "pending", gameKey: "g1|h2h|Celtics|" })] }));
    }
    return inner(url, opts);
  };
  const s = await h.run();
  assert.equal(google[0].claim.scope, READONLY_SCOPE);
  assert.ok(google.every((c) => c.u.startsWith("https://oauth2.googleapis.com/token") || c.method === "GET"), "only GETs to Sheets");
  assert.ok(google.some((c) => /\/spreadsheets\/1-B7rhvOf9bto3u-P_cgtyBJ2I87n13i9bbtxvANyWrY\/values\/Pending!A%3AT\?/.test(c.u)));
  assert.ok(!google.some((c) => /:batchUpdate|:append|:clear|values\/[^?]*\?.*valueInputOption/.test(c.u)));
  // since 12/21 an edge you already hold isn't alerted at all (it stays on the edges page with its ✓ flag)
  assert.ok(!h.pushes.some((p) => /Celtics ML/.test(p.body.message || "")), "already bet: no alert");
  assert.deepEqual(s.skippedAlreadyBet, ["Celtics ML"]);
  assert.deepEqual(s.bets, { open: 1 });

  // sheet down -> alert still goes out, error reported
  globalThis.fetch = async (url, opts) => (String(url).includes("googleapis") ? new Response("nope", { status: 500 }) : inner(url, opts));
  const h2 = harness({ GOOGLE_SA_EMAIL: "x@y", GOOGLE_SA_KEY: pem }, [edgeGame()]);
  const inner2 = globalThis.fetch; // harness replaced fetch; wrap again
  globalThis.fetch = async (url, opts) => (String(url).includes("googleapis") ? new Response("nope", { status: 500 }) : inner2(url, opts));
  const s2 = await h2.run();
  assert.equal(h2.pushes.length, 1);
  assert.match(s2.bets.error, /Google auth HTTP 500/);

  // no credentials -> feature off, no Google calls
  const off = await loadOpenBets({ get: async () => null, setJSON: async () => {} }, () => undefined);
  assert.equal(off.off, true);
});

test("edges and check pages show the flags", () => {
  const base = findEdges([edgeGame()], "basketball_nba", { now: NOW })[0];
  const flags = [{ level: "opposite", text: "⚠ You have the other side (DK Knicks ML +105 $10) — possible hedge" }];
  assert.match(renderEdges({ edges: { nba: { at: NOW, hits: [base] } }, now: NOW, flagsFor: () => flags }), /<div class="flag opposite">⚠ You have the other side/);
  assert.match(renderCheck({ then: { bookKey: "fanduel", odds: 110, sportKey: "basketball_nba" }, result: { status: "ok", hit: base }, now: NOW, book: "FD", flags }), /class="flags"><div class="flag opposite">/);
});

test("real Pending rows (11/6): UConn/Michigan boost lock and Nicholls St bonus bet flag correctly", () => {
  const open = parseOpenBets([HEADER,
    betRow({ sheetRow: "432", book: "FanDuel", odds: "119", stake: "10", status: "pending", funding: "cash", gameDate: "46332", gameKey: "a110856b340f750ba0e73fffce01d22c|spreads|Michigan Wolverines|7.5" }),
    betRow({ sheetRow: "433", book: "DraftKings", odds: "121", stake: "10", status: "pending", funding: "cash", gameDate: "46332", gameKey: "a110856b340f750ba0e73fffce01d22c|spreads|UConn Huskies|-7.5" }),
    betRow({ sheetRow: "434", book: "FanDuel", odds: "800", stake: "50", status: "pending", funding: "bonus", gameDate: "46332", gameKey: "c2d8d477513a55a0aa53f905d6b932cb|h2h|Nicholls St Colonels|" }),
  ]);
  // An alert for UConn -7.5 at FanDuel: same side at DK, and the other side (Michigan) at the SAME book (FD).
  const f = betFlags({ eventId: "a110856b340f750ba0e73fffce01d22c", market: "spreads", side: "UConn Huskies", point: -7.5, bookKey: "fanduel", book: "FD" }, open);
  assert.deepEqual(f.map((x) => x.level), ["conflict", "same"]);
  assert.match(f[0].text, /⛔ Other side already at FD: Michigan Wolverines \+7\.5 \+119 \$10/);
  assert.match(f[1].text, /✓ You have \$10 on this \(DraftKings \+121\)/);
  // An alert for UAB ML at Caesars: other side is the Nicholls St bonus bet.
  const g = betFlags({ eventId: "c2d8d477513a55a0aa53f905d6b932cb", market: "h2h", side: "UAB Blazers", bookKey: "williamhill_us", book: "Caesars" }, open);
  assert.match(g[0].text, /⚠ You have the other side \(FanDuel Nicholls St Colonels ML \+800 \$50 bonus\) — possible hedge/);
});

test("published CSV: parsed (quotes, commas, newlines), only GET, flags in alert, preferred over service account", async () => {
  const { parseCsv } = await import("../lib/bets.mjs");
  assert.deepEqual(parseCsv('a,b,c\n1,"x, ""y""\nz",3\r\n'), [["a", "b", "c"], ["1", 'x, "y"\nz', "3"]]);
  const csv = [HEADER.join(","),
    ['433', 'bet_1', 'DraftKings', 'NCAAB', 'spread', '"UConn -7.5 (UConn @ Michigan) — DK 30% boost, max $10"', '121', '10', '22.1', '1', 'pending', '2026-11-06T13:47:04.000Z', '', '', '', '', 'cash', '', '46332', 'g1|h2h|Celtics|'].join(","),
  ].join("\n");
  const url = "https://docs.google.com/spreadsheets/d/e/2PACX-abc/pub?gid=123&single=true&output=csv";
  const h = harness({ BET_TRACKER_CSV_URL: url, GOOGLE_SA_EMAIL: "x@y", GOOGLE_SA_KEY: "k" }, [edgeGame()]);
  const inner = globalThis.fetch;
  const csvCalls = [];
  globalThis.fetch = async (u, opts = {}) => {
    if (String(u).startsWith("https://docs.google.com/")) { csvCalls.push(opts.method); return new Response("﻿" + csv); }
    if (String(u).includes("googleapis")) throw new Error("service account should not be used when a CSV link is set");
    return inner(u, opts);
  };
  const s = await h.run();
  assert.deepEqual(csvCalls, ["GET"]);
  assert.deepEqual(s.bets, { open: 1 });
  assert.deepEqual(s.skippedAlreadyBet, ["Celtics ML"], "already bet at DraftKings: no alert");

  // a non-CSV page (link not published as CSV) reports a clear error and still alerts
  const h2 = harness({ BET_TRACKER_CSV_URL: url }, [edgeGame()]);
  const inner2 = globalThis.fetch;
  globalThis.fetch = async (u, opts = {}) => (String(u).startsWith("https://docs.google.com/") ? new Response("<!DOCTYPE html><html>") : inner2(u, opts));
  const s2 = await h2.run();
  assert.equal(h2.pushes.length, 1);
  assert.match(s2.bets.error, /publish the Pending tab as CSV/);
  const h3 = harness({ BET_TRACKER_CSV_URL: "https://evil.example/x.csv" }, [edgeGame()]);
  assert.match((await h3.run()).bets.error, /must be a docs\.google\.com/);
});

test("odds pull: 5xx with links falls back to a plain pull (retried once); errors say which request failed", async () => {
  const { RETRY_DELAY } = await import("../lib/run.mjs");
  RETRY_DELAY.ms = 1;
  const h = harness({}, [edgeGame()]);
  const inner = globalThis.fetch;
  let plainFails = 1;
  const seen = [];
  globalThis.fetch = async (u, o) => {
    const url = String(u);
    if (/\/odds\?/.test(url)) {
      seen.push(url.includes("includeLinks=true") ? "links" : "plain");
      if (url.includes("includeLinks=true")) return new Response("Internal Server Error", { status: 502 });
      if (plainFails-- > 0) return new Response("Bad Gateway", { status: 502 });
    }
    return inner(u, o);
  };
  const s = await h.run();
  assert.deepEqual(seen, ["links", "plain", "plain"]);
  assert.match(s.sports.basketball_nba, /pulled 1 games, 1 edges \(no bet links this pull\)/);
  assert.equal(h.pushes.length, 1);

  // persistent failure is labeled
  const h2 = harness({}, [edgeGame()]);
  const inner2 = globalThis.fetch;
  globalThis.fetch = async (u, o) => (/\/odds\?/.test(String(u)) ? new Response("down", { status: 503 }) : inner2(u, o));
  assert.match((await h2.run()).sports.basketball_nba, /^error: odds pull: HTTP 503 down$/);
  const h3 = harness({}, [edgeGame()]);
  const inner3 = globalThis.fetch;
  globalThis.fetch = async (u, o) => (/\/events\?/.test(String(u)) ? new Response("nope", { status: 401 }) : inner3(u, o));
  assert.match((await h3.run()).sports.basketball_nba, /^error: game list: HTTP 401 nope$/);
  RETRY_DELAY.ms = 1500;
});

// --- best price lookup ---
import { teamMatches, findGames, compareBooks, renderBest } from "../lib/best.mjs";

test("best price: team search, book comparison with EV vs Pinnacle, render", () => {
  assert.ok(teamMatches("Michigan State Spartans", "mich st"));
  assert.ok(teamMatches("Michigan State Spartans", "Michigan State"));
  assert.ok(!teamMatches("Michigan Wolverines", "mich st"));
  assert.ok(!teamMatches("Michigan State Spartans", ""));
  const events = { basketball_ncaab: [
    { id: "e2", commence_time: new Date(NOW + 30 * 3600e3).toISOString(), home_team: "Duke Blue Devils", away_team: "Michigan State Spartans" },
    { id: "e1", commence_time: new Date(NOW + 2 * 3600e3).toISOString(), home_team: "Michigan State Spartans", away_team: "Oakland Golden Grizzlies" },
    { id: "e0", commence_time: new Date(NOW - 6 * 3600e3).toISOString(), home_team: "Michigan State Spartans", away_team: "Old Game" },
    { id: "x", commence_time: new Date(NOW + 3600e3).toISOString(), home_team: "Michigan Wolverines", away_team: "Ohio State Buckeyes" },
  ], americanfootball_ncaaf: [{ id: "f1", commence_time: new Date(NOW + 5 * 3600e3).toISOString(), home_team: "Indiana Hoosiers", away_team: "Michigan State Spartans" }] };
  const found = findGames(events, "mich st", NOW);
  assert.deepEqual(found.map((g) => g.event.id), ["e1", "f1", "e2"]);
  assert.equal(found[1].team, "Michigan State Spartans");

  const ev = {
    id: "e1", home_team: "Michigan State Spartans", away_team: "Oakland Golden Grizzlies",
    bookmakers: [
      { key: "pinnacle", markets: [
        { key: "h2h", outcomes: [{ name: "Michigan State Spartans", price: -110 }, { name: "Oakland Golden Grizzlies", price: -110 }] },
        { key: "spreads", outcomes: [{ name: "Michigan State Spartans", price: -110, point: -3 }, { name: "Oakland Golden Grizzlies", price: -110, point: 3 }] },
      ] },
      { key: "fanduel", markets: [{ key: "h2h", outcomes: [{ name: "Michigan State Spartans", price: 105 }] }, { key: "spreads", outcomes: [{ name: "Michigan State Spartans", price: -110, point: -3.5 }] }] },
      { key: "draftkings", markets: [{ key: "h2h", outcomes: [{ name: "Michigan State Spartans", price: -105 }] }, { key: "spreads", outcomes: [{ name: "Michigan State Spartans", price: -115, point: -2.5 }] }] },
      { key: "fanatics", markets: [{ key: "h2h", outcomes: [{ name: "Michigan State Spartans", price: 120 }] }] },
      { key: "betmgm", markets: [{ key: "h2h", outcomes: [{ name: "Michigan State Spartans", price: 150 }] }] },
    ],
  };
  const cmp = compareBooks(ev, "Michigan State Spartans", { skipBooks: new Set(["fanatics"]) });
  const ml = cmp.h2h[0];
  assert.deepEqual(ml.rows.map((r) => r.book), ["BetMGM", "FD", "DK"], "best first; off books excluded");
  assert.ok(Math.abs(ml.rows[1].ev - 0.025) < 1e-9);
  assert.equal(ml.fair.american, -100);
  const sp = cmp.spreads[0];
  assert.deepEqual(sp.rows.map((r) => [r.book, r.point, r.ev == null ? null : +r.ev.toFixed(4), r.floor]), [["DK", -2.5, -0.0652, true], ["FD", -3.5, null, false]]);
  const html = renderBest({ q: "mich st", games: [{ sport: "basketball_ncaab", event: ev, team: "Michigan State Spartans", cmp }], token: "t", now: NOW });
  assert.match(html, /NCAAB · Oakland Golden Grizzlies @ Michigan State Spartans/);
  assert.match(html, /<div class="brow best" data-price="150"[^>]*><span><a href="https:\/\/sports\.va\.betmgm\.com[^"]*"[^>]*>BetMGM<\/a><\/span><span><b>\+150<\/b>/);
  assert.match(html, /<div class="brow" data-price="105" data-p="0\.5"[^>]*><span><a href="https:\/\/sportsbook\.fanduel\.com"[^>]*>FD<\/a><\/span><span><b>\+105<\/b><small class="bx"><\/small><\/span><span class="evc pos">2\.5%<\/span>/);
  assert.match(html, /fair -100 \(Pin -110\)/);
  assert.match(renderBest({ q: "zzz", games: [], token: "t" }), /No upcoming game found/);
});

test("quiet-hours wake-ups keep the last real scan and show a paused note", async () => {
  const h = harness({}, [edgeGame()]);
  await h.run(); // real scan at 3 PM ET
  const night = Date.parse("2026-11-04T05:00:00Z") + 23 * 3600e3; // 11 PM ET same day
  const s = await h.run(night);
  assert.match(s.skipped, /outside scan hours \(9 AM–10 PM ET\)/);
  assert.equal(h.mem.lastRun.at, new Date(NOW).toISOString(), "last real scan time kept");
  assert.equal(h.mem.lastRun.sports.basketball_nba, "pulled 1 games, 1 edges");
  await h.run(night + 5 * 60e3); // repeated wake-ups don't lose it
  assert.equal(h.mem.lastRun.at, new Date(NOW).toISOString());
  const html = renderEdges({ edges: {}, lastRun: h.mem.lastRun, now: night + 6 * 60e3 });
  assert.match(html, /Last scan 8h 6m ago · Next scan 9:00 AM ET · <b>Paused: outside scan hours \(9 AM–10 PM ET\)<\/b>/);
  assert.doesNotMatch(renderEdges({ edges: {}, lastRun: h.mem.lastRun, now: night + 60 * 60e3 }), /Paused/, "stale pause note hidden");
  // first ever wake-up during quiet hours
  const h2 = harness({}, []);
  await h2.run(night);
  assert.match(renderEdges({ edges: {}, lastRun: h2.mem.lastRun, now: night }), /No scans yet · Next scan 9:00 AM ET · <b>Paused/);
});

test("already-bet match ignores punctuation and case in names (Jr vs Jr.)", () => {
  const open = parseOpenBets([HEADER, betRow({ book: "DraftKings", odds: "-130", stake: "10", status: "pending", gameKey: "g1|player_rebounds|Wendell Carter Jr. Under|9.5" })]);
  const f = betFlags({ eventId: "g1", market: "player_rebounds", side: "Under", player: "Wendell Carter Jr", point: 9.5, bookKey: "draftkings", book: "DK" }, open);
  assert.deepEqual(f.map((x) => x.level), ["same"]);
  assert.match(f[0].text, /✓ You have \$10 on this \(DraftKings -130\)/);
  const t = parseOpenBets([HEADER, betRow({ book: "FanDuel", odds: "150", stake: "5", status: "pending", gameKey: "g1|h2h|ST. JOHN'S RED STORM|" })]);
  assert.equal(betFlags({ eventId: "g1", market: "h2h", side: "St. John's Red Storm", bookKey: "fanduel", book: "FD" }, t)[0].level, "same");
});

test("props status says how many games Pinnacle priced", async () => {
  const noPin = { ...propEvent(), bookmakers: propEvent().bookmakers.filter((b) => b.key !== "pinnacle") };
  const s = await harness({ PROP_SPORTS: "basketball_nba" }, [], noPin).run();
  assert.match(s.props.basketball_nba, /pulled props for 1 games \(Pinnacle priced 0\), 0 edges/);
});

test("short book names in alerts; pages keep full names", async () => {
  const { shortBook } = await import("../lib/scan.mjs");
  assert.deepEqual(["draftkings", "fanduel", "espnbet", "betrivers", "williamhill_us", "fanatics", "hardrockbet"].map((k) => shortBook({ bookKey: k })),
    ["DK", "FD", "TS", "BR", "CZR", "FAN", "HR"]);
  const g = game({ pin: [h2h(-110, -110)], books: { betrivers: [h2h(110, -130)] } });
  const h = harness({}, [g]);
  await h.run();
  assert.match(h.pushes[0].body.title, / @ BR$/);
  assert.match(h.pushes[0].body.message, /^Celtics ML \+110 @ BR\n/);
  const html = renderEdges({ edges: { nba: { at: NOW, hits: findEdges([g], "basketball_nba", { now: NOW }) } }, now: NOW });
  assert.match(html, /BetRivers · fair/);
});

test("edges older than 15 min are greyed; older than an hour fold away", () => {
  const base = findEdges([edgeGame()], "basketball_nba", { now: NOW })[0];
  const html = renderEdges({ edges: {
    a: { at: NOW - 5 * 60e3, hits: [{ ...base, key: "a", pick: "Fresh ML" }] },
    b: { at: NOW - 25 * 60e3, hits: [{ ...base, key: "b", pick: "Stale ML" }] },
    c: { at: NOW - 90 * 60e3, hits: [{ ...base, key: "c", pick: "Old ML" }] },
  }, now: NOW });
  const main = html.slice(0, html.indexOf('<details class="older">'));
  assert.match(main, /<li class="hot">\s*<div class="top"><span class="pick">Fresh ML/);
  assert.match(main, /<li class="hot stale">\s*<div class="top"><span class="pick">Stale ML/);
  assert.match(main, /seen 25m ago · <b>may be stale, check price<\/b>/);
  assert.doesNotMatch(main, /Old ML/);
  assert.match(html, /<summary>Older than 1 hour \(1\) · prices have likely moved<\/summary><ul><li class="hot stale">\s*<div class="top"><span class="pick">Old ML/);
  // only old edges -> main list says none, old ones still reachable
  const onlyOld = renderEdges({ edges: { c: { at: NOW - 90 * 60e3, hits: [base] } }, now: NOW });
  assert.match(onlyOld, /No open edges right now\.[\s\S]*Older than 1 hour \(1\)/);
});

test("closest misses: best EV per market below the thresholds, shown on the edges page", async () => {
  // ML at +1% EV (below 3%), spread at -4.5%, no totals; props best +2.4%
  const g = game({ pin: [h2h(-110, -110), spread(3, -110, -110)], books: { fanduel: [h2h(102, -130), spread(3, -110, -110)] } });
  const h = harness({ PROP_SPORTS: "basketball_nba", PROP_MIN_EV: "0.5" }, [g], propEvent());
  const s = await h.run();
  assert.equal(s.newHits.length, 0, "nothing clears the thresholds");
  const c = h.mem.closest.basketball_nba.best;
  assert.ok(Math.abs(c.h2h.ev - 0.01) < 1e-9);
  assert.equal(c.h2h.pick, "Celtics ML");
  assert.ok(c.spreads.ev < 0);
  assert.equal(c.totals, null);
  assert.ok(h.mem.closest["props:basketball_nba"].best.props.ev > 0.05);
  const html = renderEdges({ edges: h.mem.edges, closest: h.mem.closest, now: NOW, token: "t" });
  assert.match(html, /<div class="closest"><span class="cl">Closest this hour <span class="more">· tap for details<\/span><\/span><span><b>ML<\/b> <span class="pos">\+1\.0%<\/span> <small>Celtics ML \(FD\)<\/small><\/span><span><b>Spread<\/b> <span class="neg">-4\.5%<\/span>/);
  // expanded: one full line per market with the whole pick, fair price, game and a Check price link
  const list = html.slice(html.indexOf('<ul class="closelist">'), html.indexOf("</details>"));
  assert.match(list, /<small>ML<\/small> Celtics ML <b>\+102<\/b> <small>@ FD<\/small><\/span><span class="pos">\+1\.0%/);
  assert.match(list, /fair -100 \(Pin -110\) · NBA · Knicks @ Celtics · /);
  assert.match(list, /<small>Props<\/small> Jalen Brunson Under 27\.5 pts <b>\+112<\/b> <small>@ DK<\/small>/);
  assert.equal((list.match(/href="\/check\?/g) || []).length, 3);
  assert.match(list, /href="\/check\?[^"]*m=player_points[^"]*d=Jalen\+Brunson/);
  assert.match(html, /<b>Props<\/b> <span class="pos">≥\+6\.0%<\/span>/);
  assert.doesNotMatch(html, /<b>Total<\/b>/);
  // stale (>2h) closest data is hidden
  assert.doesNotMatch(renderEdges({ edges: {}, closest: h.mem.closest, now: NOW + 3 * 3600e3 }), /Closest this hour/);
});

// --- better numbers: Pinnacle alt lines / ladder / model ---
import { probsAtBetterNumber, evOf, modelQ, candidatesFrom, refine, priceBetterNumbers, modelFallbackAllowed, crossed } from "../lib/alt.mjs";

const NFL = "americanfootball_nfl";
const bn = (extra = {}) => ({ // Knicks +3.5 -110 at FD vs Pin Knicks +3 -110/-110 (NFL)
  key: "g1|spreads|Knicks|3.5|fanduel", sel: "g1|spreads|Knicks", eventId: "g1", sportKey: NFL, sport: "NFL", market: "spreads",
  side: "Knicks", opp: "Celtics", point: 3.5, pinPoint: 3, p: 0.5, odds: -110, ev: 0.5 * dec(-110) - 1, betterLine: true,
  book: "FD", bookKey: "fanduel", pick: "Knicks +3.5", game: "Knicks @ Celtics", start: START, fair: -100, pinPrice: -110, ...extra,
});
const altMk = (outcomes, ageMin = 5) => ({ key: "alternate_spreads", last_update: new Date(NOW - ageMin * 60e3).toISOString(), outcomes });

test("better-number math: +3 -> +3.5 in the NFL buys the 3", () => {
  const pr = probsAtBetterNumber({ market: "spreads", side: "Knicks", pinPoint: 3, point: 3.5, p: 0.5, q: (k) => modelQ(NFL, "spreads", k) });
  assert.ok(Math.abs(pr.win - 0.54) < 1e-9 && pr.push === 0);
  assert.ok(Math.abs(evOf(pr, -110) - (0.54 * dec(-110) - 1)) < 1e-12); // about +3.1% vs the -4.5% floor
  // Over 41 -> 40.5 buys the 41; Under 44.5 -> 45 makes 45 a push
  const o = probsAtBetterNumber({ market: "totals", side: "Over", pinPoint: 41, point: 40.5, p: 0.5, q: (k) => modelQ(NFL, "totals", k) });
  assert.ok(Math.abs(o.win - (0.5 * (1 - 0.035) + 0.035)) < 1e-9);
  const u = probsAtBetterNumber({ market: "totals", side: "Under", pinPoint: 44.5, point: 45, p: 0.5, q: (k) => modelQ(NFL, "totals", k) });
  assert.ok(Math.abs(u.push - 0.02) < 1e-9 && Math.abs(u.win - 0.5) < 1e-9);
  assert.deepEqual(crossed("spreads", "Celtics", -3.5, -2.5), [-3]);
  assert.ok(modelFallbackAllowed(bn()));
  assert.ok(!modelFallbackAllowed(bn({ sportKey: "basketball_nba" })));
  assert.ok(!modelFallbackAllowed(bn({ point: 4.5, pinPoint: 4 })));
});

test("candidates: any better number within 1 pt with floor EV > -7% (or a model EV near the bar)", () => {
  const thr = () => 0.03;
  assert.equal(candidatesFrom([bn()], thr).length, 1, "the -4.5% floor example now qualifies");
  assert.equal(candidatesFrom([bn({ point: 4.5 })], thr).length, 0, "more than 1 pt away");
  assert.equal(candidatesFrom([bn({ odds: -125, ev: 0.5 * dec(-125) - 1 })], thr).length, 0, "floor -10% and model well short");
  assert.equal(candidatesFrom([bn({ betterLine: false })], thr).length, 0);
  assert.equal(candidatesFrom([bn({ market: "h2h" })], thr).length, 0);
});

test("refine: Pin alt at the exact number, ladder for missing numbers, CHECK on disagreement, stale alts ignored", () => {
  // exact: Pin Knicks +3.5 -125 / Celtics -3.5 +105
  const exact = altMk([{ name: "Knicks", point: 3.5, price: -125 }, { name: "Celtics", point: -3.5, price: 105 }]);
  let r = refine(bn(), { altMarket: exact, altFresh: true, opp: "Celtics" });
  const pAlt = (1 / dec(-125)) / (1 / dec(-125) + 1 / dec(105));
  assert.equal(r.fairSource, "Pin alt");
  assert.ok(Math.abs(r.ev - (pAlt * dec(-110) - 1)) < 1e-9);
  assert.equal(r.check, undefined, "alt within 3 pts of the model");
  assert.match(r.fairNote, /^Pin alt \+3\.5 -125$/);
  assert.match(formatHit(r), /fair -\d+ \(Pin alt \+3\.5 -125\) · EV \+\d/);
  assert.doesNotMatch(formatHit(r), /EV ≥/);
  // CHECK: Pin alt says +3.5 is a 62% shot, model ~54%
  const wild = altMk([{ name: "Knicks", point: 3.5, price: -175 }, { name: "Celtics", point: -3.5, price: 150 }]);
  r = refine(bn(), { altMarket: wild, altFresh: true, opp: "Celtics" });
  assert.equal(r.check, true);
  assert.match(r.fairNote, /CHECK: model says/);
  // ladder: book Knicks +4 vs Pin +3; no +4 alt, but 2.5/3.5/4.5 give landing chances on 3 and 4
  const ladder = altMk([
    { name: "Knicks", point: 2.5, price: 108 }, { name: "Celtics", point: -2.5, price: -118 },
    { name: "Knicks", point: 3.5, price: -128 }, { name: "Celtics", point: -3.5, price: 118 },
    { name: "Knicks", point: 4.5, price: -140 }, { name: "Celtics", point: -4.5, price: 128 },
  ]);
  r = refine(bn({ point: 4, pick: "Knicks +4" }), { altMarket: ladder, altFresh: true, opp: "Celtics" });
  assert.equal(r.fairSource, "Pin ladder");
  assert.match(r.fairNote, /lands on 3$/); // +4 wins on 3, pushes on 4
  assert.ok(r.ev > bn({ point: 4 }).ev, "better than the floor");
  // stale alt -> model fallback (NFL around 3) ; NBA -> floor kept (null)
  r = refine(bn(), { altMarket: exact, altFresh: false, opp: "Celtics" });
  assert.equal(r.fairSource, "model");
  assert.match(r.fairNote, /model: 3 lands ~8%/);
  assert.equal(refine(bn({ sportKey: "basketball_nba" }), { altMarket: null, altFresh: false, opp: "Celtics" }), null);
  // alts more than 1.5 pts from the main line are not trusted
  const far = altMk([{ name: "Knicks", point: 5, price: -150 }, { name: "Celtics", point: -5, price: 130 }]);
  assert.equal(refine(bn({ point: 5, pinPoint: 3, sportKey: "basketball_nba" }), { altMarket: far, altFresh: true, opp: "Celtics" }), null);
});

test("priceBetterNumbers: one alt call per game (all books share it), 15-min cache, daily credit cap", async () => {
  const mem = {};
  const store = { get: async (k) => mem[k] ?? null, setJSON: async (k, v) => { mem[k] = structuredClone(v); } };
  const calls = [];
  const fetchAlt = async (q) => {
    calls.push(q);
    return { json: { bookmakers: [{ key: "pinnacle", markets: [altMk([{ name: "Knicks", point: 3.5, price: -125 }, { name: "Celtics", point: -3.5, price: 105 }])] }] }, headers: new Headers({ "x-requests-last": "1" }) };
  };
  const two = [bn(), bn({ key: "g1|spreads|Knicks|3.5|draftkings", bookKey: "draftkings", book: "DK", odds: -105, ev: 0.5 * dec(-105) - 1 })];
  let out = await priceBetterNumbers(two, { store, fetchAlt, now: NOW });
  assert.equal(calls.length, 1, "one call for the game");
  assert.deepEqual(calls[0], { sport: NFL, eventId: "g1", markets: "alternate_spreads" });
  assert.equal(out.refined.length, 2);
  assert.equal(out.stats.alt, 2);
  assert.equal(out.stats.creditsToday, 1);
  out = await priceBetterNumbers(two, { store, fetchAlt, now: NOW + 10 * 60e3 });
  assert.equal(calls.length, 1, "cached within 15 min");
  assert.equal(out.stats.cached, 1);
  out = await priceBetterNumbers(two, { store, fetchAlt, now: NOW + 16 * 60e3 });
  assert.equal(calls.length, 1, "game 2h out: cached 30 min");
  out = await priceBetterNumbers(two, { store, fetchAlt, now: NOW + 31 * 60e3 });
  assert.equal(calls.length, 2, "refetched after 30 min");
  // cap reached -> no fetch; NFL +3 -> +3.5 falls back to the model
  mem.altBudget.used = 100;
  out = await priceBetterNumbers([bn({ eventId: "g9", key: "g9|x", sel: "g9|x" })], { store, fetchAlt, now: NOW + 32 * 60e3, cap: 100 });
  assert.equal(calls.length, 2);
  assert.equal(out.stats.capped, 1);
  assert.equal(out.refined[0].fairSource, "model");
});

test("scan: better-number edge priced from Pin alt is alerted; a CHECK edge is shown but not alerted", async () => {
  // Pin Knicks +3 -110/-110 (floor for FD Knicks +3.5 -105 is -2.4%: no alert before this feature)
  const mk = () => ({ ...game({ pin: [spread(3, -110, -110)], books: { fanduel: [spread(3.5, -125, -105)] } }), sport_key: NFL });
  const run = async (altOutcomes) => {
    const h = harness({ SPORTS: NFL }, [mk()]);
    const inner = globalThis.fetch;
    globalThis.fetch = async (u, o) => {
      if (/bookmakers=pinnacle/.test(String(u)) && /alternate_spreads/.test(String(u))) {
        return new Response(JSON.stringify({ bookmakers: [{ key: "pinnacle", markets: [altMk(altOutcomes)] }] }), { headers: { "x-requests-last": "1" } });
      }
      return inner(u, o);
    };
    return { h, s: await h.run() };
  };
  let { h, s } = await run([{ name: "Knicks", point: 3.5, price: -135 }, { name: "Celtics", point: -3.5, price: 115 }]);
  assert.equal(s.altPricing.alt, 1);
  assert.equal(s.altPricing.creditsToday, 1);
  assert.equal(h.pushes.length, 1);
  assert.match(h.pushes[0].body.message, /Knicks \+3\.5 -105 @ FD\n  fair -\d+ \(Pin alt \+3\.5 -135\) · EV \+7\.\d% · Grade A/);
  assert.match(s.sports[NFL], /1 edges/);
  // Pin alt wildly off the model -> CHECK: on the edges page, not pushed
  ({ h, s } = await run([{ name: "Knicks", point: 3.5, price: -250 }, { name: "Celtics", point: -3.5, price: 200 }]));
  assert.equal(s.altPricing.check, 1);
  assert.equal(h.pushes.length, 0);
  assert.match(renderEdges({ edges: h.mem.edges, now: NOW }), /CHECK: Pin alt and model disagree/);
});

test("alt pricing details: only the needed market, failed/empty fetches spent + cached, ET-day counter, push base, CHECK shows both fairs", async () => {
  // push base: Pin +3 at 50% with a 9% chance of landing on 3 -> +3.5 wins 50% x 91% + 9% = 54.5% (not 59%)
  const pr = probsAtBetterNumber({ market: "spreads", side: "Knicks", pinPoint: 3, point: 3.5, p: 0.5, q: () => 0.09 });
  assert.ok(Math.abs(pr.win - 0.545) < 1e-12);
  // the cross-check uses that same number: Pin alt at 54.5% agrees with a 9% model, alt at 60% does not
  const at = (pct) => { const o = Math.round(-100 * pct / (1 - pct)); return altMk([{ name: "Knicks", point: 3.5, price: o }, { name: "Celtics", point: -3.5, price: -o }]); };
  const nfl9 = bn({ sportKey: NFL });
  const ok = refine(nfl9, { altMarket: at(0.54), altFresh: true, opp: "Celtics" });
  assert.equal(ok.check, undefined);
  assert.ok(Math.abs(ok.modelWin - 0.54) < 1e-9, "model (8% on 3) = 50% x 92% + 8%");

  const mem = {};
  const store = { get: async (k) => mem[k] ?? null, setJSON: async (k, v) => { mem[k] = structuredClone(v); } };
  const calls = [];
  // totals-only candidate -> only alternate_totals requested
  const tot = bn({ key: "g2|t", sel: "g2|t", eventId: "g2", market: "totals", side: "Over", point: 40.5, pinPoint: 41, pick: "Over 40.5" });
  await priceBetterNumbers([tot], { store, now: NOW, fetchAlt: async (q) => { calls.push(q.markets); return { json: { bookmakers: [] }, headers: new Headers() }; } });
  assert.deepEqual(calls, ["alternate_totals"]);
  assert.equal(mem.altBudget.used, 1, "empty fetch counted as 1 credit");
  assert.equal(mem.altCache["g2|alternate_totals"].market, null, "'no alt lines' cached");
  // failed fetch: counted, cached, not retried next cycle
  const fail = bn({ key: "g3|x", sel: "g3|x", eventId: "g3" });
  const out = await priceBetterNumbers([fail], { store, now: NOW + 60e3, fetchAlt: async () => { calls.push("boom"); throw new Error("HTTP 500"); } });
  assert.equal(out.stats.failed, 1);
  assert.equal(mem.altBudget.used, 2);
  await priceBetterNumbers([fail], { store, now: NOW + 6 * 60e3, fetchAlt: async () => { calls.push("again"); throw new Error("x"); } });
  assert.ok(!calls.includes("again"), "not retried within 15 min");
  // counter resets at midnight ET (NOW is 3 PM ET; +10h = 1 AM ET next day)
  await priceBetterNumbers([bn({ key: "g4|x", sel: "g4|x", eventId: "g4" })], { store, now: NOW + 10 * 3600e3, fetchAlt: async () => ({ json: { bookmakers: [] }, headers: new Headers({ "x-requests-last": "1" }) }) });
  assert.equal(mem.altBudget.used, 1);
  assert.notEqual(mem.altBudget.day, "2026-11-04");

  // CHECK items show alt and model side by side, on the edges card and the check page
  const chk = refine(nfl9, { altMarket: at(0.62), altFresh: true, opp: "Celtics" });
  assert.equal(chk.check, true);
  const card = renderEdges({ edges: { a: { at: NOW, hits: [chk] } }, now: NOW });
  assert.match(card, /<div class="fairs"><span><b>Pin alt<\/b> fair -\d+ · EV \+\d+\.\d% · win 62\.0%<\/span><span><b>Model<\/b> fair -\d+ · EV \+\d\.\d% · win 54\.0%<\/span><\/div>/);
  const page = renderCheck({ then: { bookKey: "fanduel", odds: -110, sportKey: NFL, market: "spreads" }, result: { status: "ok", hit: chk }, now: NOW, book: "FD" });
  assert.match(page, /CHECK: Pin alt and model disagree\.<\/b><div class="fairs">/);
});

test("alt spending: only games within 4h, basketball floor trigger -5%, cache 60 min for far games", async () => {
  const thr = () => 0.03;
  const near = bn(); // START is 2h out
  assert.equal(candidatesFrom([near], thr, { now: NOW }).length, 1);
  assert.equal(candidatesFrom([bn({ start: new Date(NOW + 6 * 3600e3).toISOString() })], thr, { now: NOW }).length, 0, "6h out: skipped");
  assert.equal(candidatesFrom([bn({ start: new Date(NOW + 6 * 3600e3).toISOString() })], thr, { now: NOW, windowH: 8 }).length, 1);
  // basketball: floor -6% no longer qualifies (football still does at -6%)
  const floor6 = { odds: -125, ev: -0.06 };
  assert.equal(candidatesFrom([bn({ ...floor6, sportKey: "basketball_ncaab" })], thr, { now: NOW }).length, 0);
  assert.equal(candidatesFrom([bn({ ...floor6 })], thr, { now: NOW }).length, 1);
  assert.equal(candidatesFrom([bn({ odds: -110, ev: -0.045, sportKey: "basketball_nba" })], thr, { now: NOW }).length, 1, "-4.5% still qualifies");
  // far game (only reachable with a wider window) caches 60 min
  const mem = {};
  const store = { get: async (k) => mem[k] ?? null, setJSON: async (k, v) => { mem[k] = structuredClone(v); } };
  const far = bn({ eventId: "gf", key: "gf|x", sel: "gf|x", start: new Date(NOW + 6 * 3600e3).toISOString() });
  let n = 0;
  const fetchAlt = async () => { n++; return { json: { bookmakers: [] }, headers: new Headers() }; };
  await priceBetterNumbers([far], { store, fetchAlt, now: NOW });
  await priceBetterNumbers([far], { store, fetchAlt, now: NOW + 30 * 60e3 });
  assert.equal(n, 1, "still cached at 30 min");
  await priceBetterNumbers([far], { store, fetchAlt, now: NOW + 61 * 60e3 });
  assert.equal(n, 2);
});

test("alt cache lifetime by time to tip: 15 min last hour, 30 min within 4h, 60 min beyond", async () => {
  const { altTtl } = await import("../lib/alt.mjs");
  assert.equal(altTtl(NOW + 45 * 60e3, NOW), 15 * 60e3);
  assert.equal(altTtl(NOW + 2 * 3600e3, NOW), 30 * 60e3);
  assert.equal(altTtl(NOW + 5 * 3600e3, NOW), 60 * 60e3);
  assert.equal(altTtl(NaN, NOW), 15 * 60e3);
});

test("check page: a priced better number never also says 'floor (no alt price)'; an unpriced one does", () => {
  const then = { bookKey: "fanduel", odds: -110, sportKey: NFL, market: "totals" };
  const priced = { ...bn({ market: "totals", side: "Under", point: 43.5, pinPoint: 43, pick: "Under 43.5" }), fairSource: "Pin alt", fairNote: "Pin alt 43.5 -128", ev: 0.037 };
  const a = renderCheck({ then, result: { status: "ok", hit: priced }, now: NOW, book: "FD" });
  assert.match(a, /Fair at this number: Pin alt 43\.5 -128/);
  assert.doesNotMatch(a, /no alt price available/);
  const floor = bn({ market: "totals", side: "Under", point: 43.5, pinPoint: 43, pick: "Under 43.5" });
  const b = renderCheck({ then, result: { status: "ok", hit: floor }, now: NOW, book: "FD" });
  assert.match(b, /EV shown is a floor \(no alt price available\)/);
  assert.doesNotMatch(b, /Fair at this number/);
});

// --- closing lines for CLV (read-only; served at /closing) ---
import { closeFor, captureCloses, clvPct, sportKeyOf } from "../lib/closing.mjs";

test("closeFor: Pinnacle no-vig at the bet's exact number (main, alt, prop), missing otherwise", () => {
  const pin = { key: "pinnacle", markets: [
    { key: "h2h", outcomes: [{ name: "Minnesota Golden Gophers", price: 263 }, { name: "Cincinnati Bearcats", price: -330 }] },
    { key: "spreads", outcomes: [{ name: "Knicks", price: -110, point: 3 }, { name: "Celtics", price: -110, point: -3 }] },
    { key: "alternate_spreads", outcomes: [{ name: "Knicks", price: -128, point: 3.5 }, { name: "Celtics", price: 108, point: -3.5 }] },
    { key: "totals", outcomes: [{ name: "Over", price: -105, point: 43 }, { name: "Under", price: -115, point: 43 }] },
    { key: "player_points", outcomes: [{ name: "Over", description: "Jayson Tatum", price: -120, point: 27.5 }, { name: "Under", description: "Jayson Tatum", price: 100, point: 27.5 }] },
  ] };
  const ml = closeFor({ market: "h2h", side: "Minnesota Golden Gophers" }, pin);
  const p = fairProb(263, -330, "h2h"); // moneylines: power no-vig, same as the scan
  assert.ok(Math.abs(ml.closeProb - p) < 1e-12);
  assert.ok(p < (1 / dec(263)) / (1 / dec(263) + 1 / dec(-330)), "the dog's fair chance is below the multiplicative one");
  assert.equal(ml.source, "main");
  assert.equal(ml.pinPrice, 263);
  assert.equal(closeFor({ market: "spreads", side: "Knicks", point: 3 }, pin).source, "main");
  const alt = closeFor({ market: "spreads", side: "Knicks", point: 3.5 }, pin);
  assert.equal(alt.source, "alt");
  assert.equal(alt.pinPrice, -128);
  assert.match(closeFor({ market: "spreads", side: "Knicks", point: 4.5 }, pin).missing, /no price at your number/);
  assert.equal(closeFor({ market: "totals", side: "Under", point: 43 }, pin).pinPrice, -115);
  const pr = closeFor({ market: "player_points", side: "Jayson Tatum Over", player: "Jayson Tatum.", ou: "Over", point: 27.5 }, pin);
  assert.equal(pr.source, "prop");
  assert.match(closeFor({ market: "player_points", player: "Jayson Tatum", ou: "Over", point: 28.5 }, pin).missing, /no price/);
  assert.match(closeFor({ market: "h2h", side: "X" }, null).missing, /no Pinnacle/);
  assert.equal(clvPct(280, p), +((p * dec(280) - 1) * 100).toFixed(2));
  assert.equal(sportKeyOf("NCAAB"), "basketball_ncaab");
  assert.equal(sportKeyOf("nfl"), "americanfootball_nfl");
});

test("captureCloses: once per game in the last 10 min, alt market for spreads, CLV per bet, daily cap", async () => {
  const mem = {};
  const store = { get: async (k) => mem[k] ?? null, setJSON: async (k, v) => { mem[k] = structuredClone(v); } };
  const start = NOW + 8 * 60e3;
  const open = parseOpenBets([HEADER,
    betRow({ id: "b1", sheetRow: "500", book: "theScore Bet", sport: "NCAAB", odds: "280", stake: "10", status: "pending", gameKey: "e1|h2h|Minnesota Golden Gophers|" }),
    betRow({ id: "b2", sheetRow: "501", book: "FanDuel", sport: "NCAAB", odds: "-110", stake: "10", status: "pending", gameKey: "e1|spreads|Minnesota Golden Gophers|7.5" }),
    betRow({ id: "b3", sheetRow: "502", book: "DraftKings", sport: "NBA", odds: "-110", stake: "10", status: "pending", gameKey: "e9|totals|Over|220.5" }), // starts in 3h
    betRow({ id: "b4", sheetRow: "503", book: "FanDuel", sport: "NCAAB", odds: "150", stake: "5", status: "pending", gameKey: "" }), // no key
  ]);
  const calls = [];
  const getEvents = async (sport) => sport === "basketball_ncaab"
    ? [{ id: "e1", commence_time: new Date(start).toISOString() }]
    : [{ id: "e9", commence_time: new Date(NOW + 3 * 3600e3).toISOString() }];
  const getPinnacle = async (q) => {
    calls.push(q);
    return { json: { bookmakers: [{ key: "pinnacle", markets: [
      { key: "h2h", outcomes: [{ name: "Minnesota Golden Gophers", price: 263 }, { name: "Cincinnati Bearcats", price: -330 }] },
      { key: "spreads", outcomes: [{ name: "Minnesota Golden Gophers", price: -110, point: 7 }, { name: "Cincinnati Bearcats", price: -110, point: -7 }] },
      { key: "alternate_spreads", outcomes: [{ name: "Minnesota Golden Gophers", price: -125, point: 7.5 }, { name: "Cincinnati Bearcats", price: 105, point: -7.5 }] },
    ] }] }, headers: new Headers({ "x-requests-last": "3" }) };
  };
  // 20 min before: nothing due
  let s = await captureCloses({ store, open, getEvents, getPinnacle, now: start - 20 * 60e3 });
  assert.equal(calls.length, 0);
  assert.equal(s.pendingWithKey, 3);
  // 8 min before: one call for the game, both bets recorded
  s = await captureCloses({ store, open, getEvents, getPinnacle, now: NOW });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { sport: "basketball_ncaab", eventId: "e1", markets: "h2h,spreads,alternate_spreads" });
  assert.equal(s.captured, 2);
  assert.equal(s.credits, 3);
  const ml = mem.closing["e1|h2h|Minnesota Golden Gophers|"];
  assert.equal(ml.closeFair, toAmerican(ml.closeProb));
  assert.equal(ml.minutesBeforeStart, 8);
  assert.equal(ml.bets[0].sheetRow, "500");
  assert.equal(ml.closeFair, 302); // power no-vig of +263 / -330 (multiplicative would say +276)
  assert.ok(ml.bets[0].clvPct < 0, "+280 vs a +302 close is negative CLV");
  const sp = mem.closing["e1|spreads|Minnesota Golden Gophers|7.5"];
  assert.equal(sp.source, "alt");
  assert.equal(sp.pinPrice, -125);
  // not captured twice
  await captureCloses({ store, open, getEvents, getPinnacle, now: NOW + 4 * 60e3 });
  assert.equal(calls.length, 1);
  // cap: a fresh store with cap 2 can't afford a 3-market game
  const mem2 = {};
  const store2 = { get: async (k) => mem2[k] ?? null, setJSON: async (k, v) => { mem2[k] = structuredClone(v); } };
  await captureCloses({ store: store2, open, getEvents, getPinnacle, now: NOW, cap: 2 });
  assert.equal(calls.length, 1);
});

test("closing capture runs on every wake-up, even outside scan hours, reading the sheet only", async () => {
  const night = Date.parse("2026-11-04T05:00:00Z") + 23 * 3600e3; // 11 PM ET
  const url = "https://docs.google.com/spreadsheets/d/e/2PACX-abc/pub?gid=1&single=true&output=csv";
  const csv = [HEADER.join(","), betRow({ id: "b1", sheetRow: "500", book: "FanDuel", sport: "NBA", odds: "120", stake: "10", status: "pending", gameKey: "n1|h2h|Lakers|" }).join(",")].join("\n");
  const h = harness({ BET_TRACKER_CSV_URL: url }, []);
  const inner = globalThis.fetch;
  const sheetMethods = [];
  globalThis.fetch = async (u, o = {}) => {
    const s = String(u);
    if (s.startsWith("https://docs.google.com/")) { sheetMethods.push(o.method || "GET"); return new Response(csv); }
    if (/\/events\?/.test(s)) return new Response(JSON.stringify([{ id: "n1", commence_time: new Date(night + 6 * 60e3).toISOString() }]));
    if (/events\/n1\/odds/.test(s) && /bookmakers=[^&]*pinnacle/.test(s)) { // one pull with every book (pinnacle included)
      return new Response(JSON.stringify({ bookmakers: [{ key: "pinnacle", markets: [{ key: "h2h", outcomes: [{ name: "Lakers", price: 110 }, { name: "Suns", price: -130 }] }] }] }), { headers: { "x-requests-last": "1" } });
    }
    return inner(u, o);
  };
  const s = await h.run(night);
  assert.match(s.skipped, /outside scan hours/);
  assert.equal(h.mem.closing["n1|h2h|Lakers|"].pinPrice, 110);
  assert.equal(h.mem.lastRun.closing.captured, 1);
  assert.deepEqual([...new Set(sheetMethods)], ["GET"], "sheet only read");
});

test("closing CSV: one row per bet, header, missing rows blank closeFair/source, quoted cells; never pruned", async () => {
  const { closesToCsv } = await import("../lib/closing.mjs");
  const closes = [
    { gameKey: "e2|spreads|Team, Inc|7.5", capturedAt: "2026-11-10T23:52:00.000Z", missing: "Pinnacle has no price at your number", bets: [{ id: "b9", sheetRow: "510", clvPct: null }] },
    { gameKey: "e1|h2h|Minnesota Golden Gophers|", capturedAt: "2026-11-10T23:50:00.000Z", closeFair: 269, source: "main",
      bets: [{ id: "b1", sheetRow: "500", clvPct: 3.01 }, { id: "b2", sheetRow: "501", clvPct: -1.5 }] },
  ];
  assert.equal(closesToCsv(closes),
    "id,sheetRow,gameKey,closeFair,clvPct,source,missing,capturedAt\n" +
    "b1,500,e1|h2h|Minnesota Golden Gophers|,269,3.01,main,,2026-11-10T23:50:00.000Z\n" +
    "b2,501,e1|h2h|Minnesota Golden Gophers|,269,-1.5,main,,2026-11-10T23:50:00.000Z\n" +
    'b9,510,"e2|spreads|Team, Inc|7.5",,,,Pinnacle has no price at your number,2026-11-10T23:52:00.000Z\n');
  assert.equal(closesToCsv([]), "id,sheetRow,gameKey,closeFair,clvPct,source,missing,capturedAt\n");
  // a capture from months ago survives a new pass
  const mem = { closing: { old: { gameKey: "old", start: "2026-09-01T00:00:00.000Z", capturedAt: "2026-09-01T00:00:00.000Z", captured: true, bets: [] } } };
  const store = { get: async (k) => mem[k] ?? null, setJSON: async (k, v) => { mem[k] = structuredClone(v); } };
  await captureCloses({ store, open: [], getEvents: async () => [], getPinnacle: async () => ({}), now: NOW });
  assert.ok(mem.closing.old, "kept for the season");
});

test("moneyline confirmation: alert only when the edge holds across two pulls; spreads/props alert at once", async () => {
  const g = game({ pin: [h2h(-110, -110), spread(3, -110, -110)], books: { fanduel: [h2h(110, -130), spread(3, -130, 108)] } });
  const games = [g];
  const h = harness({ CONFIRM_ML: "1" }, games);
  let s = await h.run();
  assert.deepEqual(s.newHits.map((x) => x.market), ["spreads"], "spread alerts immediately, ML waits");
  assert.equal(s.awaitingConfirm, 1);
  assert.match(renderEdges({ edges: h.mem.edges, now: NOW }), /Waiting for the next scan to confirm/);
  // a second pull seconds later (Scan now twice) doesn't count
  s = await h.run(NOW + 60e3, true);
  assert.equal(s.newHits.length, 0);
  // next scheduled pull, edge still there -> ML alerts
  s = await h.run(NOW + 15 * 60e3);
  assert.deepEqual(s.newHits.map((x) => x.pick), ["Celtics ML"]);
  assert.equal(s.awaitingConfirm, undefined);
  assert.equal(h.pushes.length, 2);

  // an edge that vanishes for a pull starts over
  const h2 = harness({ CONFIRM_ML: "1", NEAR_INTERVAL_MIN: "5" }, games);
  await h2.run();
  const saved = g.bookmakers[1].markets;
  g.bookmakers[1].markets = [h2h(-105, -115)];
  await h2.run(NOW + 6 * 60e3);
  g.bookmakers[1].markets = saved;
  s = await h2.run(NOW + 12 * 60e3);
  assert.ok(!s.newHits.some((x) => x.market === "h2h"), "seen again after a gap: waits once more");
  s = await h2.run(NOW + 18 * 60e3);
  assert.ok(s.newHits.some((x) => x.market === "h2h"));

  // default is ON; settings toggle round-trips
  assert.equal(currentSettings(() => undefined).confirmMl, true);
  assert.equal(parseSettingsForm(new URLSearchParams({ confirm_ml: "on" })).CONFIRM_ML, "1");
  assert.match(renderSettings({ cur: currentSettings(() => undefined), token: "t" }), /name="confirm_ml" checked/);
});

test("fairProb: power no-vig for moneylines, multiplicative for everything else", () => {
  const mult = (a, b) => (1 / dec(a)) / (1 / dec(a) + 1 / dec(b));
  // even money: both methods agree exactly
  assert.equal(fairProb(-110, -110, "h2h"), 0.5);
  // both sides always sum to 1
  for (const [a, b] of [[225, -265], [-150, 130], [400, -500], [105, -125]]) {
    assert.ok(Math.abs(fairProb(a, b, "h2h") + fairProb(b, a, "h2h") - 1) < 1e-9);
  }
  // longshot dog: fair chance drops (Temple +225 / -265: mult fair +236, power fair about +248)
  assert.equal(toAmerican(mult(225, -265)), 236);
  const temple = toAmerican(fairProb(225, -265, "h2h"));
  assert.ok(temple >= 246 && temple <= 250, `got ${temple}`);
  // near even money the two methods are within half a point
  assert.ok(Math.abs(fairProb(105, -125, "h2h") - mult(105, -125)) < 0.005);
  // spreads, totals and props are unchanged
  for (const mk of ["spreads", "totals", "player_points"]) assert.equal(fairProb(-128, 108, mk), mult(-128, 108));
  // a +250 dog vs Pinnacle +225 / -265 no longer clears a 3% threshold
  const g = game({ pin: [h2h(-265, 225)], books: { fanduel: [h2h(-300, 250)] } });
  assert.equal(findEdges([g], "basketball_ncaab", { now: NOW, minEv: 0.03 }).length, 0);
  assert.ok(mult(225, -265) * dec(250) - 1 > 0.03, "the old method called this +4%");
});

test("crowd: two or more books +EV on the same side of a game get a VERIFY note (main lines only)", () => {
  // one book out of line: a normal edge, no note
  const solo = findEdges([game({ pin: [h2h(-110, -110)], books: { fanduel: [h2h(110, -130)], draftkings: [h2h(-108, -112)] } })], "basketball_nba", { now: NOW });
  assert.equal(solo.length, 1);
  assert.equal(solo[0].crowd, undefined);
  assert.equal(crowdNote(solo[0]), "");
  assert.doesNotMatch(formatHit(solo[0]), /VERIFY/);

  // two books long on the same side: best book kept, tagged with the other one
  const two = findEdges([game({ pin: [h2h(-110, -110)], books: { fanduel: [h2h(110, -130)], hardrockbet: [h2h(108, -128)] } })], "basketball_nba", { now: NOW });
  assert.equal(two.length, 1);
  assert.equal(two[0].bookKey, "fanduel");
  assert.deepEqual(two[0].crowd, ["HR"]);
  assert.match(formatHit(two[0]), /VERIFY: also \+EV at HR/);

  // moneyline at one book + spread at another, same team: one side, both tagged
  const cross = findEdges([game({
    pin: [h2h(-110, -110), spread(3, -110, -110)],
    books: { betrivers: [h2h(110, -130)], hardrockbet: [spread(3, 106, -126)] },
  })], "basketball_nba", { now: NOW });
  assert.equal(cross.length, 2);
  assert.deepEqual(cross.find((h) => h.market === "h2h").crowd, ["HR"]);
  assert.deepEqual(cross.find((h) => h.market === "spreads").crowd, ["BR"]);

  // one book off on both markets is still one book: no note
  const same = findEdges([game({ pin: [h2h(-110, -110), spread(3, -110, -110)], books: { fanduel: [h2h(110, -130), spread(3, 106, -126)] } })], "basketball_nba", { now: NOW });
  assert.equal(same.length, 2);
  assert.ok(same.every((h) => h.crowd === undefined));

  // opposite sides at two books are not a crowd
  const opp = findEdges([game({ pin: [h2h(-110, -110)], books: { fanduel: [h2h(110, -130)], draftkings: [h2h(-130, 110)] } })], "basketball_nba", { now: NOW });
  assert.equal(opp.length, 2);
  assert.ok(opp.every((h) => h.crowd === undefined));
});

test("crowd note wording follows who moved: Pinnacle unchanged -> VERIFY, Pinnacle moved -> books lagging", async () => {
  const mk = (pinHome, pinAway) => game({ pin: [h2h(pinHome, pinAway)], books: { fanduel: [h2h(108, -130)], hardrockbet: [h2h(106, -128)] } });
  const games = [mk(-110, -110)];
  const h = harness({ NEAR_INTERVAL_MIN: "5", MIN_EV: "0.03" }, games);
  let s = await h.run();
  assert.equal(h.mem.edges.basketball_nba.hits[0].pinMoved, null, "first sight: unknown");
  assert.match(h.pushes[0].body.message, /VERIFY: also \+EV at HR — books may be moving on news/);
  // same Pinnacle price next pull, the books improve -> books moved, Pinnacle sat still
  games[0].bookmakers[1].markets = [h2h(110, -132)];
  s = await h.run(NOW + 6 * 60e3);
  assert.equal(h.mem.edges.basketball_nba.hits[0].pinMoved, false);
  assert.match(h.pushes.at(-1).body.message, /VERIFY: also \+EV at HR/);
  // Pinnacle moves toward this side, books still stale -> softer note, no VERIFY
  games[0].bookmakers[0].markets = [h2h(-114, -106)];
  games[0].bookmakers[1].markets = [h2h(112, -134)];
  s = await h.run(NOW + 12 * 60e3);
  const hit = h.mem.edges.basketball_nba.hits[0];
  assert.equal(hit.pinMoved, true);
  assert.match(h.pushes.at(-1).body.message, /Also \+EV at HR — Pinnacle moved since the last scan, books may be lagging/);
  assert.doesNotMatch(h.pushes.at(-1).body.message, /VERIFY/);
  // edges card: muted style for the lagging note; recent alerts show the note too
  const html = renderEdges({ edges: h.mem.edges, alerts: h.mem.alerts, now: NOW + 12 * 60e3 });
  assert.match(html, /<div class="flag event">Also \+EV at HR — Pinnacle moved/);
  assert.match(html.slice(html.indexOf("Recent alerts")), /Also \+EV at HR|VERIFY: also \+EV at HR/);
});

test("pinMove: direction, size and number changes decide who moved", () => {
  const ml = { market: "h2h", side: "Celtics" };
  assert.equal(pinMove(undefined, { p: 0.5, pt: null }, ml), null, "first sight");
  assert.equal(pinMove("-110|", { p: 0.5, pt: null }, ml), null, "old saved format");
  assert.equal(pinMove({ p: 0.5, pt: null }, { p: 0.502, pt: null }, ml), false, "a one-cent tick is not a move");
  assert.equal(pinMove({ p: 0.5, pt: null }, { p: 0.509, pt: null }, ml), true, "toward this side");
  assert.equal(pinMove({ p: 0.5, pt: null }, { p: 0.48, pt: null }, ml), "against", "toward the books' longer price");
  // FAMU 11/11: Pinnacle went +7.5 -> +8.5 on the dog the books were long on = against, whatever the prices
  const dog = { market: "spreads", side: "Florida A&M Rattlers" };
  assert.equal(pinMove({ p: 0.5, pt: 7.5 }, { p: 0.52, pt: 8.5 }, dog), "against");
  assert.equal(pinMove({ p: 0.5, pt: 7.5 }, { p: 0.48, pt: 6.5 }, dog), true);
  assert.equal(pinMove({ p: 0.5, pt: -3 }, { p: 0.5, pt: -4 }, { market: "spreads", side: "Celtics" }), true);
  assert.equal(pinMove({ p: 0.5, pt: 216 }, { p: 0.5, pt: 217 }, { market: "totals", side: "Over" }), true);
  assert.equal(pinMove({ p: 0.5, pt: 216 }, { p: 0.5, pt: 217 }, { market: "totals", side: "Under" }), "against");
});

test("crowd note: Pinnacle catching up to the books is VERIFY; an old previous pull is unknown", async () => {
  const mk = (pinHome, pinAway) => game({ pin: [h2h(pinHome, pinAway)], books: { fanduel: [h2h(125, -150)], hardrockbet: [h2h(122, -146)] } });
  const games = [mk(-110, -110)];
  const h = harness({ NEAR_INTERVAL_MIN: "5", MIN_EV: "0.03" }, games);
  await h.run();
  // Pinnacle drifts toward the books' long price on this side; the edge is still there but closing
  games[0].bookmakers[0].markets = [h2h(102, -122)];
  games[0].bookmakers[1].markets = [h2h(127, -152)];
  await h.run(NOW + 6 * 60e3);
  assert.equal(h.mem.edges.basketball_nba.hits[0].pinMoved, "against");
  // (no re-alert for a 2-cent improvement since 12/21; the note is on the edge itself)
  assert.match(formatHit(h.mem.edges.basketball_nba.hits[0]), /VERIFY: also \+EV at HR — Pinnacle is moving toward the books' price/);
  // an hour later Pinnacle has moved back toward this side, but the previous pull is too old to say who moved
  games[0].bookmakers[0].markets = [h2h(-110, -110)];
  games[0].bookmakers[0].last_update = new Date(NOW + 68 * 60e3).toISOString();
  games[0].bookmakers[1].markets = [h2h(129, -154)];
  await h.run(NOW + 70 * 60e3);
  assert.equal(h.mem.edges.basketball_nba.hits[0].pinMoved, null);
  assert.match(formatHit(h.mem.edges.basketball_nba.hits[0]), /VERIFY: also \+EV at HR — books may be moving on news/);
});

test("next scan: earliest sport due on a 5-minute mark; after hours it is the next start hour", async () => {
  const { nextScanText } = await import("../lib/page.mjs");
  // NOW = 3:00:00 PM ET, game 2h out -> 15-minute cadence -> next pull at the 3:15 mark
  const h = harness({}, [edgeGame()]);
  let s = await h.run(NOW + 15e3); // woke 15s after the mark, like the real scheduler
  assert.equal(s.nextScan.at, new Date(NOW + 15 * 60e3).toISOString());
  assert.equal(s.nextScan.sport, "NBA");
  // a wake-up where nothing is due keeps pointing at the same mark
  s = await h.run(NOW + 5 * 60e3 + 12e3);
  assert.match(s.sports.basketball_nba, /not due/);
  assert.equal(s.nextScan.at, new Date(NOW + 15 * 60e3).toISOString());
  assert.equal(nextScanText(s.nextScan, NOW + 5 * 60e3 + 12e3), "Next scan in 10m (NBA)");
  assert.match(renderEdges({ edges: {}, lastRun: h.mem.lastRun, now: NOW + 6 * 60e3 }), /Last scan 1m ago · Next scan in 9m \(NBA\)/);
  // an error is retried on the next 5-minute mark
  const h2 = harness({}, [edgeGame()]);
  const inner = globalThis.fetch;
  globalThis.fetch = async (u, o) => (/\/odds\?/.test(String(u)) ? new Response("down", { status: 401 }) : inner(u, o));
  s = await h2.run(NOW + 15e3);
  assert.equal(s.nextScan.at, new Date(NOW + 5 * 60e3).toISOString());
  // last pull of the day: the next 15-minute mark is past 10 PM ET -> tomorrow 9 AM ET
  const day = Date.parse("2026-11-04T05:00:00Z"); // midnight ET
  const h3 = harness({}, [{ ...edgeGame(), commence_time: new Date(day + 24.5 * 3600e3).toISOString() }]);
  globalThis.fetch = (() => { const f = globalThis.fetch; return async (u, o) => (/\/events\?/.test(String(u)) ? new Response(JSON.stringify([{ id: "g1", commence_time: new Date(day + 24.5 * 3600e3).toISOString() }])) : f(u, o)); })();
  s = await h3.run(day + 21.9 * 3600e3); // 9:54 PM ET, game 2.6h out
  assert.equal(s.nextScan.at, new Date(day + 33 * 3600e3).toISOString(), "9 AM ET next day");
  assert.equal(s.nextScan.why, "scan hours start");
  // paused overnight: page shows the start time
  await h3.run(day + 23 * 3600e3);
  assert.equal(h3.mem.lastRun.nextScan.at, new Date(day + 33 * 3600e3).toISOString());
  assert.match(renderEdges({ edges: {}, lastRun: h3.mem.lastRun, now: day + 23 * 3600e3 + 60e3 }), /Next scan 9:00 AM ET · <b>Paused: outside scan hours/);
  // stale / missing info shows nothing
  assert.equal(nextScanText({ at: new Date(NOW - 10 * 60e3).toISOString() }, NOW), "");
  assert.equal(nextScanText(undefined, NOW), "");
});

test("longest-odds cap and per-sport extra EV (settings + scan + check threshold)", async () => {
  const { minEvFor } = await import("../lib/settings.mjs");
  // +250 dog with a real edge: alerts at the default +300 cap, not with the cap at +200; +200 itself is allowed
  const dog = (price) => game({ pin: [h2h(-250, 215)], books: { fanduel: [h2h(-300, price)] } });
  assert.equal((await harness({}, [dog(250)]).run()).newHits.length, 1);
  assert.equal((await harness({ MAX_ODDS: "200" }, [dog(250)]).run()).newHits.length, 0);
  const pFair = fairProb(215, -250, "h2h");
  assert.ok(pFair * dec(200) - 1 < 0.03, "sanity: +200 here is not an edge");
  const even = game({ pin: [h2h(-200, 170)], books: { fanduel: [h2h(-300, 200)] } });
  assert.equal((await harness({ MAX_ODDS: "200" }, [even]).run()).newHits.length, 1, "+200 exactly is allowed");
  // props respect the cap too
  const pe = propEvent();
  pe.bookmakers[1].markets[0].outcomes[0].price = 210; pe.bookmakers[0].markets[0].outcomes = [...prop("Jayson Tatum", 27.5, 180, -220), ...prop("Jalen Brunson", 26.5, -110, -110)];
  assert.ok(findPropEdges(pe, "basketball_nba", { now: NOW, maxOdds: 300 }).some((h) => h.player === "Jayson Tatum" && h.side === "Over" && h.odds === 210));
  assert.ok(!findPropEdges(pe, "basketball_nba", { now: NOW, maxOdds: 200 }).some((h) => h.player === "Jayson Tatum" && h.side === "Over"));

  // per-sport bump: a 5% NCAAB moneyline edge needs 3% + 3% = 6% -> no alert; the same edge in the NBA alerts
  const g = edgeGame(); // EV exactly 5%
  const env = (m) => (k) => m[k];
  assert.equal(minEvFor(env({ EV_BUMP_basketball_ncaab: "0.03" }), "h2h", "basketball_ncaab"), 0.06);
  assert.equal(minEvFor(env({ EV_BUMP_basketball_ncaab: "0.03" }), "h2h", "basketball_nba"), 0.03);
  assert.equal(minEvFor(env({ EV_BUMP_basketball_ncaab: "0.03" }), "player_points", "basketball_ncaab"), 0.07);
  assert.equal((await harness({ SPORTS: "basketball_ncaab", EV_BUMP_basketball_ncaab: "0.03" }, [g]).run()).newHits.length, 0);
  assert.equal((await harness({ SPORTS: "basketball_ncaab", EV_BUMP_basketball_ncaab: "0.01" }, [g]).run()).newHits.length, 1);
  assert.equal((await harness({ EV_BUMP_basketball_ncaab: "0.03" }, [g]).run()).newHits.length, 1, "NBA unaffected");

  // settings round-trip and summary line
  const saved = parseSettingsForm(new URLSearchParams({ max_odds: "200", bump_basketball_ncaab: "2", bump_americanfootball_ncaaf: "3", max_each: "5" }));
  assert.equal(saved.MAX_ODDS, "200");
  assert.equal(saved.EV_BUMP_basketball_ncaab, "0.02");
  assert.equal(saved.EV_BUMP_americanfootball_ncaaf, "0.03");
  assert.equal(saved.EV_BUMP_basketball_nba, "0");
  assert.equal(parseSettingsForm(new URLSearchParams({ max_odds: "50" })).MAX_ODDS, "100");
  const html = renderSettings({ cur: currentSettings(withSettings(() => undefined, saved)), token: "t" });
  assert.match(html, /name="max_odds"[^>]*value="200"/);
  assert.match(html, /name="bump_basketball_ncaab"[^>]*value="2"/);
  assert.match(html, /· odds -150 to \+200 · NCAAF \+3%, NCAAB \+2%/);
});

test("daily tally: scans, pulls, distinct edges, alerts and best EV per market for the ET day", async () => {
  const { todayText } = await import("../lib/page.mjs");
  const quiet = game({ pin: [h2h(-110, -110), spread(3, -110, -110)], books: { fanduel: [h2h(102, -130), spread(3, -110, -110)] } });
  const h = harness({ NEAR_INTERVAL_MIN: "5" }, [quiet]);
  await h.run();
  let t = h.mem.daily["2026-11-04"];
  assert.equal(t.scans, 1);
  assert.equal(t.pulls, 1);
  assert.equal(t.edgeKeys.length, 0);
  assert.equal(t.alerts, 0);
  assert.ok(Math.abs(t.best.h2h.ev - 0.01) < 1e-9, "best ML +1.0% even though nothing alerted");
  // an edge appears on the next pull: counted once, alert counted, best ML raised
  h.mem.edges = {}; // irrelevant to the tally
  const games2 = [edgeGame()];
  const h2 = harness({ NEAR_INTERVAL_MIN: "5" }, games2);
  h2.mem.daily = h.mem.daily;
  await h2.run(NOW + 6 * 60e3);
  await h2.run(NOW + 12 * 60e3); // same edge again, no re-alert
  t = h2.mem.daily["2026-11-04"];
  assert.equal(t.scans, 3);
  assert.equal(t.edgeKeys.length, 1);
  assert.equal(t.alerts, 1);
  assert.ok(Math.abs(t.best.h2h.ev - 0.05) < 1e-9);
  assert.match(todayText(t), /^Today: 3 scans · 1 edge · 1 alert · best <span[^>]*>ML \+5\.0%<\/span> · <span[^>]*>Spread -4\.5%<\/span>$/);
  assert.match(renderEdges({ edges: {}, today: t, now: NOW }), /<div class="status today">Today: 3 scans/);
  // a new ET day starts fresh; only 14 days kept
  for (let i = 1; i <= 20; i++) h2.mem.daily[`2026-10-${String(i).padStart(2, "0")}`] = { scans: 1, pulls: 0, edgeKeys: [], alerts: 0, best: {} };
  await h2.run(NOW + 24 * 3600e3);
  assert.equal(h2.mem.daily["2026-11-05"].scans, 1);
  assert.equal(Object.keys(h2.mem.daily).length, 14);
  // paused wake-ups don't count as scans
  const night = Date.parse("2026-11-04T05:00:00Z") + 23 * 3600e3;
  await h2.run(night);
  assert.equal(h2.mem.daily["2026-11-04"].scans, 3);
});

test("BetMGM: in the bookmaker list once (still one cost region), matched from the tracker, can be turned off", async () => {
  const { bookKeyFromName } = await import("../lib/bets.mjs");
  const list = BOOKMAKERS.split(",");
  assert.equal(list.filter((b) => b === "betmgm").length, 1);
  assert.ok(list.length <= 10, "<= 10 bookmakers costs the same as one region");
  assert.equal(bookKeyFromName("BetMGM"), "betmgm");
  assert.deepEqual([...resolveBooks("mgm, BetMGM")], ["betmgm"]);
  const g = game({ pin: [h2h(-110, -110)], books: { betmgm: [h2h(112, -135)], fanduel: [h2h(106, -128)] } });
  assert.equal((await harness({}, [g]).run()).newHits[0].book, "BetMGM");
  assert.equal((await harness({ BOOKS_OFF: "betmgm" }, [g]).run()).newHits[0].book, "FD");
});

test("phone bottom bars: Edges (Best $, SGP, Settings, Refresh, Scan now), Best $ and SGP link to each other", async () => {
  const { renderBest } = await import("../lib/best.mjs");
  const { renderSgp } = await import("../lib/sgp.mjs");
  const barOf = (h) => h.slice(h.indexOf('<nav class="bottombar"'), h.indexOf("</nav>", h.indexOf('<nav class="bottombar"')));
  assert.match(barOf(renderBest({ token: "t" })), /href="\/edges\?token=t">Edges<\/a><a class="btn2" href="\/sgp\?token=t">SGP/);
  assert.match(barOf(renderSgp({ token: "t" })), /href="\/edges\?token=t">Edges<\/a><a class="btn2" href="\/best\?token=t">Best \$/);
  const html = renderEdges({ edges: {}, now: NOW, token: "t" });
  const bar = barOf(html);
  assert.match(bar, /href="\/best\?token=t">Best \$/);
  assert.match(bar, /href="\/sgp\?token=t">SGP/);
  assert.match(bar, /href="\/settings\?token=t" aria-label="Settings">/);
  assert.match(bar, /<form method="post" action="\/edges\?token=t"[^>]*>\s*<button type="submit" aria-label="Scan now">Scan<\/button>/);
  assert.match(html, /@media \(max-width:700px\)\{\s*header \.actions\{display:none !important\}/);
});

// --- paper test: consensus method vs Pinnacle method ---
import { consensusProb, consensusEdges } from "../lib/consensus.mjs";
import { logShadow, closeShadow, gradeMain, settleShadow, summarizeShadow } from "../lib/shadow.mjs";
import { renderShadow } from "../lib/page.mjs";

const consGame = (fdHome = 120, extra = {}) => ({
  id: "c1", commence_time: START, home_team: "Celtics", away_team: "Knicks", ...extra,
  bookmakers: [
    { key: "pinnacle", last_update: fresh, markets: [h2h(-110, -110), spread(3, -110, -110)] },
    { key: "draftkings", markets: [h2h(-112, -108), spread(3, -110, -110)] },
    { key: "betmgm", markets: [h2h(-108, -112), spread(3, -112, -108)] },
    { key: "williamhill_us", markets: [h2h(-110, -110), spread(3, -110, -110)] },
    { key: "fanduel", markets: [h2h(fdHome, -145), spread(3, -110, -110)] },
  ],
});

test("consensusProb: average of the OTHER books at the exact number, Pinnacle double, needs 3 others", () => {
  const g = consGame();
  const c = consensusProb(g.bookmakers, "h2h", { name: "Celtics" }, "fanduel");
  assert.equal(c.n, 4);
  const expect = (2 * fairProb(-110, -110, "h2h") + fairProb(-112, -108, "h2h") + fairProb(-108, -112, "h2h") + fairProb(-110, -110, "h2h")) / 5;
  assert.ok(Math.abs(c.p - expect) < 1e-12);
  assert.ok(!c.books.includes("fanduel"), "the priced book is left out");
  // spreads pair with the other team at the negative number
  assert.equal(consensusProb(g.bookmakers, "spreads", { name: "Knicks", point: 3 }, "fanduel").n, 4);
  assert.equal(consensusProb(g.bookmakers, "spreads", { name: "Knicks", point: 3.5 }, "fanduel"), null, "nobody at +3.5");
  // fewer than 3 other books -> null
  assert.equal(consensusProb(g.bookmakers.slice(0, 3), "h2h", { name: "Celtics" }, "betmgm"), null);
  // props: same player, other half of the same line
  const pe = propEvent();
  pe.bookmakers.push({ key: "betmgm", markets: [{ key: "player_points", outcomes: prop("Jayson Tatum", 27.5, -112, -108) }] });
  pe.bookmakers.push({ key: "williamhill_us", markets: [{ key: "player_points", outcomes: prop("Jayson Tatum", 27.5, -108, -112) }] });
  assert.equal(consensusProb(pe.bookmakers, "player_points", { name: "Over", point: 27.5, description: "Jayson Tatum" }, "fanduel").n, 3);
});

test("consensusEdges: one book off the pack is an edge; in-line books, thin markets, off books and long odds aren't", () => {
  let e = consensusEdges([consGame(120)], "basketball_nba", { now: NOW });
  assert.deepEqual(e.map((x) => `${x.book} ${x.side} ${x.market} ${x.odds}`), ["FD Celtics h2h 120"]);
  assert.equal(e[0].consBooks, 4);
  assert.ok(e[0].consEv > 0.03);
  assert.equal(consensusEdges([consGame(102)], "basketball_nba", { now: NOW }).length, 0, "+102 is only ~1% over consensus");
  assert.equal(consensusEdges([consGame(120)], "basketball_nba", { now: NOW, skipBooks: new Set(["fanduel"]) }).length, 0);
  assert.equal(consensusEdges([consGame(120)], "basketball_nba", { now: NOW, maxOdds: 110 }).length, 0);
  assert.equal(consensusEdges([consGame(120, { commence_time: new Date(NOW - 1).toISOString() })], "basketball_nba", { now: NOW }).length, 0);
});

test("shadow: first sighting logged once, closes 10 min before start (one call per game), main lines settled from scores", async () => {
  const shadow = {};
  const cons = consensusEdges([consGame(120)], "basketball_nba", { now: NOW });
  const pin = findEdges([consGame(120)], "basketball_nba", { now: NOW });
  assert.equal(logShadow(shadow, "consensus", cons, NOW), 1);
  assert.equal(logShadow(shadow, "pinnacle", pin, NOW), 1);
  assert.equal(logShadow(shadow, "consensus", cons, NOW + 60e3), 0, "second sighting not re-logged");
  assert.equal(Object.values(shadow).find((e) => e.method === "consensus").seen, 2);

  // close: FD still +120, the pack moved toward Celtics (Celtics now ~ -125)
  const calls = [];
  const closeEv = { ...consGame(120), bookmakers: consGame(120).bookmakers.map((b) => b.key === "fanduel" ? b : { ...b, markets: [h2h(-125, 105), spread(3, -110, -110)] }) };
  const budget = { used: 0 };
  const getEvent = async (q) => { calls.push(q); return { json: closeEv, headers: new Headers({ "x-requests-last": "1" }) }; };
  assert.equal(await closeShadow(shadow, { getEvent, now: NOW, budget, cap: 200 }), 0, "2h out: not due");
  const closedN = await closeShadow(shadow, { getEvent, now: Date.parse(START) - 8 * 60e3, budget, cap: 200 });
  assert.equal(closedN, 2);
  assert.equal(calls.length, 1, "one call for the game");
  assert.deepEqual(calls[0], { sport: "basketball_nba", eventId: "c1", markets: "h2h" });
  const ce = Object.values(shadow).find((e) => e.method === "consensus");
  assert.ok(ce.consClv > 0.1 && ce.pinClv > 0.1, "price beat both closes");
  assert.equal(ce.pinClose, toAmerican(fairProb(-125, 105, "h2h")));

  // settle from final scores; props stay open
  assert.equal(gradeMain({ market: "h2h", side: "Celtics" }, { completed: true, scores: [{ name: "Celtics", score: "101" }, { name: "Knicks", score: "99" }] }), "win");
  assert.equal(gradeMain({ market: "spreads", side: "Knicks", point: 3 }, { completed: true, scores: [{ name: "Celtics", score: "101" }, { name: "Knicks", score: "98" }] }), "push");
  assert.equal(gradeMain({ market: "totals", side: "Under", point: 199.5 }, { completed: true, scores: [{ name: "Celtics", score: "101" }, { name: "Knicks", score: "99" }] }), "loss");
  assert.equal(gradeMain({ market: "h2h", side: "Celtics" }, { completed: false, scores: null }), null);
  shadow.prop = { method: "pinnacle", v: 2, at: new Date(NOW).toISOString(), market: "player_points", sportKey: "basketball_nba", eventId: "c1", start: START, odds: 110, ev: 0.05 };
  const scoreCalls = [];
  const getScores = async (s) => { scoreCalls.push(s); return { json: [{ id: "c1", completed: true, scores: [{ name: "Celtics", score: "101" }, { name: "Knicks", score: "99" }] }], headers: new Headers({ "x-requests-last": "2" }) }; };
  assert.equal(await settleShadow(shadow, { getScores, now: Date.parse(START) + 4 * 3600e3, budget, cap: 200 }), 2);
  assert.deepEqual(scoreCalls, ["basketball_nba"]);
  assert.equal(ce.result, "win");
  assert.ok(Math.abs(ce.units - 1.2) < 1e-9);
  assert.equal(shadow.prop.result, undefined);
  assert.equal(budget.used, 3);

  const sum = summarizeShadow(shadow);
  const c = sum.find((s) => s.method === "consensus" && s.group === "main lines");
  assert.equal(c.bets, 1); assert.equal(c.record, "1-0"); assert.equal(c.consBeat, 1);
  assert.ok(sum.some((s) => s.method === "pinnacle" && s.group === "props"));
  const html = renderShadow({ summary: sum, recent: Object.values(shadow), token: "t", now: NOW });
  assert.match(html, /<td><b>Consensus<\/b><\/td><td>main lines<\/td><td>1<\/td>/);
  assert.match(html, /close: cons [-+]\d+ \(\+\d+\.\d%\), Pin [-+]\d+/);
  assert.match(html, /<td>props<\/td>[\s\S]*?<small>n\/a<\/small>/);
});

test("shadow in a run: both methods logged, consensus never alerts, SHADOW=0 turns it off, cap respected", async () => {
  const h = harness({ CONFIRM_ML: "0" }, [consGame(120)]);
  const s = await h.run();
  const methods = Object.values(h.mem.shadow).map((e) => e.method).sort();
  assert.deepEqual(methods, ["consensus", "pinnacle"]);
  assert.equal(h.pushes.length, 1, "only the Pinnacle-method alert is pushed");
  assert.equal(s.newHits.length, 1);
  const off = harness({ SHADOW: "0" }, [consGame(120)]);
  await off.run();
  assert.equal(off.mem.shadow, undefined);
  // cap: nothing fetched for closes when the day's shadow budget is spent
  const h2 = harness({ SHADOW_DAILY_CAP: "0" }, [consGame(120)]);
  await h2.run();
  await h2.run(Date.parse(START) - 8 * 60e3);
  assert.ok(Object.values(h2.mem.shadow).every((e) => !e.closedAt));
});

// --- team notes (Notes tab, read-only) ---
import { notesCsvUrl, parseNotes, notesFor, noteLines, loadNotes } from "../lib/notes.mjs";

const NOTES_HEAD = ["team", "sport", "note", "until", "added"];

test("notes: published link in either form, active rows only, matched by team and sport", () => {
  const base = "https://docs.google.com/spreadsheets/d/e/2PACX-abc/pubhtml?gid=108&single=true";
  assert.equal(notesCsvUrl(base), "https://docs.google.com/spreadsheets/d/e/2PACX-abc/pub?gid=108&single=true&output=csv");
  assert.equal(notesCsvUrl(notesCsvUrl(base)), notesCsvUrl(base), "already-CSV links unchanged");
  const notes = parseNotes([NOTES_HEAD,
    ["Duke Blue Devils", "NCAAB", "One-dimensional offense: freshman big inside", "", "2026-11-17"],
    ["Celtics", "NBA", "Short name won't match", "", ""],
    ["Boston Celtics", "NBA", "Tatum on a minutes limit", "2026-11-05", ""],
    ["Boston Celtics", "NBA", "Old injury note", "2026-11-01", ""],
    ["Knicks", "", "", "", ""],
  ], NOW); // NOW = 2026-11-04 ET
  assert.deepEqual(notes.map((n) => n.note), ["One-dimensional offense: freshman big inside", "Short name won't match", "Tatum on a minutes limit"]);
  const nba = { game: "New York Knicks @ Boston Celtics", sportKey: "basketball_nba", side: "Boston Celtics", market: "h2h" };
  assert.deepEqual(notesFor(nba, notes).map((n) => n.note), ["Tatum on a minutes limit"]);
  assert.deepEqual(notesFor({ ...nba, sportKey: "basketball_ncaab" }, notes), [], "wrong sport");
  // props: either team in the game
  const propHit = { game: "Duke Blue Devils @ Illinois Fighting Illini", sportKey: "basketball_ncaab", side: "Over", player: "Some Player", market: "player_points" };
  assert.deepEqual(noteLines(propHit, notes), ["📝 Duke Blue Devils: One-dimensional offense: freshman big inside"]);
  assert.match(noteLines(propHit, [{ team: "Duke Blue Devils", sport: "NCAAB", note: "x".repeat(200) }])[0], /…$/);
});

test("notes show on alerts and edge cards; never change EV/stake; a broken link never blocks alerts", async () => {
  const url = "https://docs.google.com/spreadsheets/d/e/2PACX-abc/pub?gid=108&single=true&output=csv";
  const csv = [NOTES_HEAD.join(","), 'Celtics,NBA,"Big man out, rebounding weak",,2026-11-04'].join("\n");
  const g = { ...edgeGame(), home_team: "Celtics" }; // fixture team names
  const h = harness({ BET_TRACKER_NOTES_URL: url }, [g]);
  const inner = globalThis.fetch;
  let notesFetches = 0;
  globalThis.fetch = async (u, o = {}) => (String(u).startsWith("https://docs.google.com/") ? (notesFetches++, new Response(csv)) : inner(u, o));
  const s = await h.run();
  assert.match(h.pushes[0].body.message, /📝 Celtics: Big man out, rebounding weak/);
  assert.match(h.pushes[0].body.message, /Grade B · stake \$15/, "stake unchanged");
  assert.equal(notesFetches, 1);
  const { notes } = await loadNotes({ get: async (k) => h.mem[k] ?? null, setJSON: async () => {} }, (k) => ({ BET_TRACKER_NOTES_URL: url })[k], NOW + 60e3);
  assert.equal(notes.length, 1, "served from the 5-minute cache");
  const card = renderEdges({ edges: h.mem.edges, now: NOW, flagsFor: (x) => noteLines(x, notes).map((text) => ({ level: "note", text })) });
  assert.match(card, /<div class="flag note">📝 Celtics: Big man out, rebounding weak<\/div>/);
  // broken link: alert still goes out, error reported
  const h2 = harness({ BET_TRACKER_NOTES_URL: url }, [edgeGame()]);
  const inner2 = globalThis.fetch;
  globalThis.fetch = async (u, o = {}) => (String(u).startsWith("https://docs.google.com/") ? new Response("<!DOCTYPE html>") : inner2(u, o));
  const s2 = await h2.run();
  assert.equal(h2.pushes.length, 1);
  assert.match(s2.notes.error, /publish/);
});

test("paper test v2: both methods on the same raw bar, both scored against both closes, v2-only summary", async () => {
  const { shadowStart, SHADOW_RULES } = await import("../lib/shadow.mjs");
  // A 3.5% NCAAB moneyline edge at FD vs Pinnacle and vs consensus: below Jason's alert bar (4% + 2% NCAAB) and
  // unconfirmed, but both methods must log it in the paper test.
  const g = { ...consGame(107), id: "c2" };
  const h = harness({ SPORTS: "basketball_ncaab", MIN_EV_ML: "0.04", EV_BUMP_basketball_ncaab: "0.02", CONFIRM_ML: "1" }, [g]);
  const s = await h.run();
  assert.equal(s.newHits.length, 0, "no real alert");
  const rows = Object.values(h.mem.shadow);
  assert.deepEqual(rows.map((e) => e.method).sort(), ["consensus", "pinnacle"]);
  assert.ok(rows.every((e) => e.v === SHADOW_RULES && e.bookKey === "fanduel" && e.market === "h2h"));
  // both closes recorded for BOTH methods' rows (the close pull returns the same game, all books)
  const inner = globalThis.fetch;
  globalThis.fetch = async (u, o) => (/\/events\/c2\/odds/.test(String(u)) ? new Response(JSON.stringify(g), { headers: { "x-requests-last": "1" } }) : inner(u, o));
  await h.run(Date.parse(START) - 8 * 60e3);
  for (const e of Object.values(h.mem.shadow)) {
    assert.ok(e.consClose != null && e.pinClose != null, `${e.method} row has both closes`);
  }
  // pre-fix rows stay in the log but are left out of the default comparison
  h.mem.shadow.old = { method: "consensus", at: new Date(NOW - 3600e3).toISOString(), market: "h2h", ev: 0.05, odds: 120 };
  const v2 = summarizeShadow(h.mem.shadow);
  assert.equal(v2.reduce((n, r) => n + r.bets, 0), 2);
  assert.equal(summarizeShadow(h.mem.shadow, { rules: null }).reduce((n, r) => n + r.bets, 0), 3);
  assert.equal(shadowStart(h.mem.shadow), new Date(NOW).toISOString());
  assert.match(renderShadow({ summary: v2, recent: [], token: "t", startedAt: shadowStart(h.mem.shadow) }), /same rules since Nov 4, 3:00 PM ET/);
});

test("consensus check on live edges: agrees / only / disagrees / too few books, shown on alerts and pages", async () => {
  const { annotateConsensus, consNote } = await import("../lib/consensus.mjs");
  // FD +120 vs a pack around -110: consensus agrees
  const g = consGame(120);
  const [hit] = annotateConsensus(findEdges([g], "basketball_nba", { now: NOW }), { c1: g });
  assert.ok(hit.cons.ev >= 0.03 && hit.cons.n === 4);
  assert.match(consNote(hit), /^✓ Consensus agrees: \+\d+\.\d% \(fair [-+]\d+, 4 books\)$/);
  // Pinnacle alone sees value (books all agree with FD): consensus disagrees
  // the other books all price Celtics much longer (+140): only Pinnacle makes FD's +120 look good
  const stale = { ...consGame(120), bookmakers: consGame(120).bookmakers.map((b) => (b.key === "pinnacle" || b.key === "fanduel" ? b : { ...b, markets: [h2h(140, -170)] })) };
  const s1 = annotateConsensus(findEdges([stale], "basketball_nba", { now: NOW, all: true }), { c1: stale }).find((x) => x.bookKey === "fanduel" && x.side === "Celtics");
  assert.match(consNote(s1), /^✗ Consensus disagrees: -\d+\.\d% .* — Pinnacle may be off$/);
  assert.equal(consNote({ cons: { n: 0 } }), "Consensus: too few books at this number");
  assert.match(consNote({ cons: { n: 5, ev: 0.012, fair: 140 } }), /^~ Consensus: only \+1\.2% \(fair \+140, 5 books\)$/);
  // in a run: the alert carries the line, the edges card shows it
  const h = harness({}, [consGame(120)]);
  await h.run();
  assert.match(h.pushes[0].body.message, /✓ Consensus agrees: /);
  assert.match(renderEdges({ edges: h.mem.edges, now: NOW }), /<div class="cons agree">✓ Consensus agrees:/);
  assert.match(renderEdges({ edges: {}, alerts: h.mem.alerts, now: NOW }), /<div class="cons agree">/);
  const chk = renderCheck({ then: { bookKey: "fanduel", odds: 120, sportKey: "basketball_nba", market: "h2h" }, result: { status: "ok", hit: h.mem.edges.basketball_nba.hits[0] }, now: NOW, book: "FD" });
  assert.match(chk, /<div class="verdict good">Still \+EV[\s\S]*<div class="cons agree">✓ Consensus agrees/);
});

// --- closing lines for leans (Leans tab, capture only) ---
test("leans: parsed from the Leans tab, closed like bets, skipped when the key is an open bet, CSV source=lean", async () => {
  const { parseLeans } = await import("../lib/bets.mjs");
  const { closesToCsv } = await import("../lib/closing.mjs");
  const LH = ["id", "loggedAt", "gameDate", "sport", "game", "lean", "betType", "bestOdds", "bestBook", "fairOdds", "bet (Y/N)", "stake", "closeFair", "clvPct", "result / reason", "gameTime (ET)", "tv", "gameKey"];
  const lrow = (id, sport, bet, key) => { const r = Array(18).fill(""); r[0] = id; r[3] = sport; r[10] = bet; r[17] = key; return r; };
  const leans = parseLeans([LH,
    lrow("lean_1", "NFL", "N", "g1|totals|Over|48.5"),
    lrow("lean_old", "NFL", "Y", ""),                               // no key: skipped
    lrow("lean_2", "NFL", "Y", "g1|spreads|Detroit Lions|-3.5"),  // also an open bet: rides on the bet's close
    lrow("lean_3", "NFL", "N", "g1|team_totals|Buffalo Bills Over|30.5"),
  ]);
  assert.equal(leans.length, 3);
  assert.equal(leans[0].sheetRow, "2");
  assert.equal(leans[2].sheetRow, "5");
  assert.equal(leans[2].player, "Buffalo Bills");
  assert.equal(leans[2].ou, "Over");
  const open = parseOpenBets([HEADER,
    betRow({ id: "b1", sheetRow: "600", book: "BetMGM", sport: "NFL", odds: "-112", stake: "25", status: "pending", gameKey: "g1|spreads|Detroit Lions|-3.5" }),
  ]);
  const mem = {};
  const store = { get: async (k) => mem[k] ?? null, setJSON: async (k, v) => { mem[k] = structuredClone(v); } };
  const start = NOW + 7 * 60e3;
  const calls = [];
  const getEvents = async () => [{ id: "g1", commence_time: new Date(start).toISOString() }];
  const getPinnacle = async (q) => {
    calls.push(q);
    return { json: { bookmakers: [{ key: "pinnacle", markets: [
      { key: "totals", outcomes: [{ name: "Over", price: -105, point: 48.5 }, { name: "Under", price: -115, point: 48.5 }] },
      { key: "spreads", outcomes: [{ name: "Detroit Lions", price: -110, point: -3.5 }, { name: "Tampa Bay Buccaneers", price: -110, point: 3.5 }] },
      { key: "team_totals", outcomes: [{ name: "Over", description: "Buffalo Bills", price: -110, point: 30.5 }, { name: "Under", description: "Buffalo Bills", price: -110, point: 30.5 }] },
    ] }] }, headers: new Headers({ "x-requests-last": "4" }) };
  };
  const s = await captureCloses({ store, open, leans, getEvents, getPinnacle, now: NOW });
  assert.equal(s.leansWithKey, 2, "lean_2 shares the open bet's key");
  assert.equal(calls.length, 1, "one pull for the game");
  assert.match(calls[0].markets, /team_totals/);
  assert.match(calls[0].markets, /alternate_team_totals/);
  const tot = mem.closing["g1|totals|Over|48.5"];
  assert.equal(tot.bets[0].id, "lean_1");
  assert.equal(tot.bets[0].clvPct, null);
  assert.equal(mem.closing["g1|spreads|Detroit Lions|-3.5"].bets.length, 1, "only the bet row, no duplicate lean row");
  assert.equal(mem.closing["g1|team_totals|Buffalo Bills Over|30.5"].closeFair, -100);
  const csv = closesToCsv(Object.values(mem.closing)).trim().split("\n");
  const leanLine = csv.find((l) => l.startsWith("lean_1,"));
  assert.equal(leanLine.split(",")[5], "lean");
  assert.equal(leanLine.split(",")[1], "2");
  assert.ok(csv.find((l) => l.startsWith("b1,")).split(",")[5] === "main");
});

// --- injury status changes (ESPN, info only) ---
test("injuries: parse, baseline then diff, 🩹 line with key positions first, news flag, props show own status", async () => {
  const { parseFeed, updateInjuries, injuryLine, newsMinutes, injuryFlags, sameTeam } = await import("../lib/injuries.mjs");
  const feed = (rows) => ({ injuries: Object.entries(rows).map(([team, list]) => ({ displayName: team, injuries: list.map(([player, pos, status, abbr]) => ({ status, date: "2026-11-22T15:00Z", shortComment: "c", athlete: { displayName: player, position: { abbreviation: pos }, team: { abbreviation: abbr } } })) })) });
  assert.equal(parseFeed(feed({ "Buffalo Bills": [["Dalton Kincaid", "TE", "Doubtful", "BUF"]] }), "americanfootball_nfl")[0].pos, "TE");
  assert.ok(sameTeam("LA Clippers", "Los Angeles Clippers"));
  assert.ok(sameTeam("Montréal Canadiens", "Montreal Canadiens"));

  const mem = {};
  const store = { get: async (k) => mem[k] ?? null, setJSON: async (k, v) => { mem[k] = structuredClone(v); } };
  let cur = feed({
    "Buffalo Bills": [["Dalton Kincaid", "TE", "Doubtful", "BUF"], ["Some Lineman", "OT", "Questionable", "BUF"]],
    "Miami Dolphins": [["Tua Tagovailoa", "QB", "Questionable", "MIA"], ["Jonnu Smith", "TE", "Out", "MIA"]],
  });
  const fetchJSON = async () => cur;
  const sports = ["americanfootball_nfl", "basketball_ncaab"];
  let r = await updateInjuries({ store, sports, fetchJSON, now: NOW });
  assert.match(r.stats.americanfootball_nfl, /baseline 4/);
  assert.equal(r.stats.basketball_ncaab, undefined, "no college");
  assert.equal(mem.injuries.log.length, 0, "baseline logs nothing");
  // within 5 min: cached, no fetch
  r = await updateInjuries({ store, sports, fetchJSON: async () => { throw new Error("should be cached"); }, now: NOW + 60e3 });
  assert.equal(r.stats.americanfootball_nfl, "cached");

  const t2 = NOW + 10 * 60e3;
  cur = feed({
    "Buffalo Bills": [["Dalton Kincaid", "TE", "Out", "BUF"], ["Some Lineman", "OT", "Out", "BUF"]],
    "Miami Dolphins": [["Jonnu Smith", "TE", "Out", "MIA"], ["Tyreek Hill", "WR", "Questionable", "MIA"]],
  });
  r = await updateInjuries({ store, sports, fetchJSON, now: t2 });
  const log = mem.injuries.log;
  assert.equal(log.length, 4); // Kincaid D->Out, lineman Q->Out, Tua cleared, Hill listed
  assert.ok(log.find((c) => c.player === "Tua Tagovailoa" && c.to === "Cleared"));

  const h = { sportKey: "americanfootball_nfl", game: "Miami Dolphins @ Buffalo Bills" };
  const line = injuryLine(h, mem.injuries, t2 + 5 * 60e3);
  assert.match(line, /^🩹 /);
  assert.equal(line.split(" · ").length, 3, "max 3");
  assert.doesNotMatch(line, /Lineman/, "key positions first");
  assert.match(line, /BUF Kincaid TE: D → Out/);
  assert.match(line, /MIA Tagovailoa QB: Q → off report/);
  assert.equal(newsMinutes(h, mem.injuries, t2 + 5 * 60e3), 5);
  assert.equal(newsMinutes(h, mem.injuries, t2 + 61 * 60e3), null, "news flag only within 60 min");
  assert.equal(injuryLine({ ...h, game: "Jets @ Patriots" }, mem.injuries, t2), "");
  // prop on Jonnu Smith (no change): own status shown first
  const p = injuryLine({ ...h, player: "Jonnu Smith" }, mem.injuries, t2);
  assert.match(p, /^🩹 MIA Smith TE: Out/);
  const f = injuryFlags(h, mem.injuries, t2);
  assert.deepEqual(f.map((x) => x.level), ["news", "injury"]);
  // empty feed keeps the last snapshot (no mass "cleared")
  cur = { injuries: [] };
  r = await updateInjuries({ store, sports, fetchJSON, now: t2 + 10 * 60e3 });
  assert.match(r.stats.americanfootball_nfl, /empty feed/);
  assert.equal(mem.injuries.log.length, 4);
});

test("injury line and news prefix land on the pushed alert; EV and stake unchanged", async () => {
  const h = harness({}, [edgeGame()]);
  const at = new Date(NOW - 12 * 60e3).toISOString();
  h.mem.injuries = { snap: { basketball_nba: { at: NOW - 60e3, map: {} } }, log: [
    { sport: "basketball_nba", team: "New York Knicks", abbr: "NY", player: "Jalen Brunson", pos: "PG", from: "Questionable", to: "Out", comment: "", at },
  ] };
  await h.run();
  const plain = harness({}, [edgeGame()]);
  await plain.run();
  const m = h.pushes[0].body.message;
  assert.match(m, /🩹 NY Brunson PG: Q → Out/);
  assert.match(m, /⚠️ news 12 min ago/);
  assert.match(h.pushes[0].body.title, /^⚠️ news 12m · /);
  assert.equal(h.pushes[0].body.title.replace(/^⚠️ news 12m · /, ""), plain.pushes[0].body.title);
});

test("profit boost math and boost chips on the best page", async () => {
  const { boostedDec, boostedEv, decToAmerican, renderBest } = await import("../lib/best.mjs");
  assert.equal(decToAmerican(boostedDec(-110, 0.25)), 114);  // -110 with a 25% boost -> +114 (FD example)
  assert.equal(decToAmerican(boostedDec(-120, 0.25)), 104);
  assert.equal(decToAmerican(boostedDec(100, 0.30)), 130);
  assert.equal(decToAmerican(boostedDec(-200, 0.5)), -133);
  assert.ok(Math.abs(boostedEv(-110, 0.5, 0.25) - (0.5 * (1 + (100 / 110) * 1.25) - 1)) < 1e-12);
  const html = renderBest({ q: "x", games: [{ sport: "basketball_nba", event: { away_team: "A", home_team: "B", commence_time: new Date(NOW + 3600e3).toISOString() },
    team: "A", cmp: { h2h: [{ name: "A", fair: { american: -100, pinPrice: -110 }, rows: [{ bookKey: "fanduel", book: "FD", price: -110, ev: -0.045, p: 0.5 }] }], spreads: [], totals: [] } }], token: "t", boost: 25, now: NOW });
  assert.match(html, /class="chip on" data-b="25" aria-pressed="true">25%/);
  assert.match(html, /data-pick="FD A ML -110"/);
  assert.match(html, /apply\(25\)/);
  assert.match(html, /name="boost" id="boostIn" value="25"/);
  assert.doesNotMatch(renderBest({ q: "zzz", games: [], token: "t" }), /class="chip/, "no chips without games");
});

// --- SGP builder ---
test("SGP: legs priced vs the other books, parlay math, break-even with boost, warnings, render", async () => {
  const { buildLegs, parlayProb, breakEvenDec, decToAm, sgpEv, sgpWarnings, sgpMarkets, renderSgp } = await import("../lib/sgp.mjs");
  assert.equal(sgpMarkets("basketball_nba"), "h2h,spreads,totals,player_points,player_rebounds,player_assists,player_threes");
  const mk = (h, a, o, u, pts) => [
    { key: "h2h", outcomes: [{ name: "Detroit Pistons", price: h }, { name: "Boston Celtics", price: a }] },
    { key: "totals", outcomes: [{ name: "Over", price: o, point: 220.5 }, { name: "Under", price: u, point: 220.5 }] },
    { key: "player_points", outcomes: [{ name: "Over", description: "Cade Cunningham", price: pts[0], point: 26.5 }, { name: "Under", description: "Cade Cunningham", price: pts[1], point: 26.5 }] },
  ];
  const ev = { id: "e", away_team: "Boston Celtics", home_team: "Detroit Pistons", commence_time: new Date(NOW + 3600e3).toISOString(), bookmakers: [
    { key: "pinnacle", markets: mk(-110, -110, -110, -110, [-110, -110]) },
    { key: "draftkings", markets: mk(-110, -110, -110, -110, [-110, -110]) },
    { key: "fanduel", markets: mk(-105, -115, -112, -108, [-120, 100]) },
    { key: "betmgm", markets: mk(-110, -110, -110, -110, [-110, -110]) },
  ] };
  const books = buildLegs(ev, "basketball_nba", { skipBooks: new Set(["betmgm"]) });
  assert.deepEqual(books.map((b) => b.key), ["draftkings", "fanduel"]);
  const fd = books.find((b) => b.key === "fanduel");
  const ml = fd.legs.find((l) => l.label === "Detroit Pistons ML");
  assert.equal(ml.p, 0.5, "other books are all 50/50");
  assert.equal(ml.n, 3, "Pinnacle, DK and BetMGM (a book you don't bet still informs the fair price); FD itself excluded");
  assert.ok(Math.abs(ml.ev - (0.5 * dec(-105) - 1)) < 1e-4);
  assert.equal(fd.legs.find((l) => l.player === "Cade Cunningham" && l.ou === "Over").label, "Cade Cunningham O 26.5 pts");

  // math: two 50% legs -> fair +300; 30% boost -> break-even pre-boost price +231
  const p = parlayProb([0.5, 0.5]);
  assert.equal(decToAm(1 / p), 300);
  assert.equal(decToAm(breakEvenDec(p, 0.3)), 231);
  assert.ok(Math.abs(sgpEv(231, p, 0.3)) < 0.002, "break-even price gives ~0 EV");
  assert.ok(sgpEv(260, p, 0.3) > 0 && sgpEv(200, p, 0.3) < 0);

  // warnings
  const L = (o) => ({ mk: "h2h", team: "", player: "", ou: "", label: "x", p: 0.5, ...o });
  assert.match(sgpWarnings([L({ team: "A" }), L({ team: "B" })]).join(), /both teams/);
  assert.match(sgpWarnings([L({ mk: "totals", ou: "Over" }), L({ mk: "player_points", player: "Cade", ou: "Under" })]).join(), /Game Over with a player Under/);
  assert.match(sgpWarnings([L({ mk: "player_points", player: "Cade", ou: "Over" }), L({ mk: "player_points", player: "Cade", ou: "Under" })]).join(), /Over and Under on the same line/);
  assert.deepEqual(sgpWarnings([L({ team: "A" }), L({ mk: "player_points", player: "Cade", ou: "Over" })]), []);

  const html = renderSgp({ event: ev, sport: "basketball_nba", books, token: "t", boost: 30, now: NOW });
  assert.match(html, /NBA · Boston Celtics @ Detroit Pistons/);
  assert.match(html, /"book":"fanduel"/, "FanDuel picked by default");
  assert.doesNotMatch(html, /<\/script>[^]*<script>[^]*"label":"[^"]*<\//, "no raw < in embedded data");
  const list = renderSgp({ q: "lions", found: [{ sport: "americanfootball_nfl", event: { id: "x1", away_team: "Bucs", home_team: "Lions", commence_time: new Date(NOW + 3600e3).toISOString() } }], token: "t" });
  assert.match(list, /href="\/sgp\?token=t&s=americanfootball_nfl&e=x1&boost=30&f=-3"/);
  assert.match(renderSgp({ q: "zzz", token: "t" }), /No upcoming NFL or NBA game/);
});

test("SGP leg filter: EV at least X, picked legs always kept, all = no filter, chips render", async () => {
  const { filterLegs, renderSgp, DEFAULT_SGP_FILTER } = await import("../lib/sgp.mjs");
  const legs = [{ id: "a", ev: 0.02 }, { id: "b", ev: -0.03 }, { id: "c", ev: -0.08 }, { id: "d", ev: null }];
  assert.deepEqual(filterLegs(legs, -0.03).map((l) => l.id), ["a", "b"], "-3% is inclusive; no-fair legs hidden");
  assert.deepEqual(filterLegs(legs, 0, ["c"]).map((l) => l.id), ["a", "c"], "a picked leg stays visible");
  assert.equal(filterLegs(legs, null).length, 4);
  assert.equal(DEFAULT_SGP_FILTER, -3);
  const ev = { id: "e", away_team: "A", home_team: "B", commence_time: new Date(NOW + 3600e3).toISOString() };
  const books = [{ key: "fanduel", name: "FD", legs: [{ id: "x", mk: "h2h", label: "A ML", price: 100, p: 0.5, n: 3, ev: 0, team: "A", player: "", ou: "" }] }];
  const html = renderSgp({ event: ev, sport: "basketball_nba", books, token: "t", now: NOW });
  assert.match(html, /"minEv":-0\.03/);
  assert.match(html, /data-f="all">All<\/button>/);
  assert.match(html, /data-f="-3">≥ −3%<\/button>/);
  assert.match(html, /data-f="2">≥ \+2%<\/button>/);
  assert.match(renderSgp({ event: ev, sport: "basketball_nba", books, token: "t", minEv: null, now: NOW }), /"minEv":null/);
  assert.match(html, /"sort":"ev"/, "best EV is the default sort");
  assert.match(html, /data-o="ev">Best EV<\/button><button type="button" class="chip" data-o="group">By market/);
  assert.match(renderSgp({ event: ev, sport: "basketball_nba", books, token: "t", sort: "group", now: NOW }), /"sort":"group"/);
  assert.match(renderSgp({ q: "x", found: [{ sport: "basketball_nba", event: { ...ev, id: "g" } }], token: "t", sort: "group" }), /&f=-3&o=group"/);
  assert.match(renderSgp({ q: "x", found: [{ sport: "basketball_nba", event: { ...ev, id: "g" } }], token: "t", minEv: 0 }), /&boost=30&f=0"/);
});

test("SGP suggestions: best non-clashing 2- and 3-leg combos; thin fair prices left out unless allowed", async () => {
  const { suggestCombos, renderSgp } = await import("../lib/sgp.mjs");
  const L = (id, ev, o = {}) => ({ id, ev, p: 0.5, n: 4, mk: "player_points", team: "", player: id, ou: "Over", label: id, price: -110, ...o });
  const legs = [
    L("a", 0.02), L("b", 0.01), L("c", 0.00), L("d", -0.01),
    L("thin", 0.08, { n: 1 }),                                     // great EV but priced from 1 book
    L("mlA", 0.03, { mk: "h2h", team: "A", player: "", ou: "" }),
    L("spA", 0.025, { mk: "spreads", team: "A", player: "", ou: "" }), // same team as mlA: never together
    L("under", 0.015, { mk: "totals", player: "", ou: "Under" }),   // clashes with player overs
    L("nofair", 0.5, { p: null, ev: null }),
  ];
  const s = suggestCombos(legs);
  const two = s.filter((c) => c.ids.length === 2), three = s.filter((c) => c.ids.length === 3);
  assert.equal(two.length, 3); assert.equal(three.length, 3);
  assert.ok(!s.some((c) => c.ids.includes("thin") || c.ids.includes("nofair")), "thin and unpriced legs left out");
  assert.ok(!s.some((c) => c.ids.includes("mlA") && c.ids.includes("spA")), "ML + spread of the same team never paired");
  assert.ok(!s.some((c) => c.ids.includes("under") && c.ids.some((x) => "abcd".includes(x))), "game Under never paired with a player Over");
  assert.deepEqual(two[0].ids, ["mlA", "a"], "best combined EV first");
  assert.ok(Math.abs(two[0].combEv - (1.03 * 1.02 - 1)) < 1e-12);
  assert.ok(Math.abs(two[0].p - 0.25) < 1e-12);
  assert.ok(suggestCombos(legs, { allowThin: true })[0].ids.includes("thin"), "allowed when the 3+ books rule is off");
  assert.deepEqual(suggestCombos([L("a", 0.01)]), [], "need at least two legs");

  const ev = { id: "e", away_team: "A", home_team: "B", commence_time: new Date(NOW + 3600e3).toISOString() };
  const html = renderSgp({ event: ev, sport: "basketball_nba", books: [{ key: "fanduel", name: "FD", legs }], token: "t", now: NOW });
  assert.match(html, /var suggestCombos=function suggestCombos\(legs, opts\)/, "the page runs the same function");
  assert.match(html, /id="thin"[^>]*>Need 3\+ books/);
  assert.match(html, /"thin":3/);
});

test("SGP: shows how old the odds are and a Refresh odds button; no age line without a pull time", async () => {
  const { renderSgp } = await import("../lib/sgp.mjs");
  const ev = { id: "e", away_team: "A", home_team: "B", commence_time: new Date(NOW + 3600e3).toISOString() };
  const books = [{ key: "fanduel", name: "FD", legs: [{ id: "x", mk: "h2h", label: "A ML", price: 100, p: 0.5, n: 3, ev: 0, team: "A", player: "", ou: "" }] }];
  const html = renderSgp({ event: ev, sport: "basketball_nba", books, token: "t", pulledAt: NOW - 6 * 60e3, now: NOW });
  assert.match(html, new RegExp(`id="age" data-at="${NOW - 6 * 60e3}"`));
  assert.match(html, /id="refresh"[^>]*>Refresh odds<\/a>/);
  assert.match(html, /refresh before betting/);
  assert.match(html, /searchParams\.set\("fresh","1"\)/);
  assert.doesNotMatch(renderSgp({ event: ev, sport: "basketball_nba", books, token: "t", now: NOW }), /id="refresh"/);
});

test("SGP alt lines: markets added on request, alt numbers priced against main + alt at other books, main price wins", async () => {
  const { sgpMarkets, mergeAlt, buildLegs, renderSgp, altKey } = await import("../lib/sgp.mjs");
  assert.equal(sgpMarkets("basketball_nba", { alt: true }), "h2h,spreads,totals,player_points,player_rebounds,player_assists,player_threes,alternate_spreads,alternate_totals,player_points_alternate,player_rebounds_alternate,player_assists_alternate,player_threes_alternate");
  assert.equal(altKey("h2h"), null);
  const merged = mergeAlt([{ key: "x", markets: [
    { key: "alternate_spreads", outcomes: [{ name: "A", price: -150, point: -1.5 }, { name: "A", price: 999, point: -3.5 }] },
    { key: "spreads", outcomes: [{ name: "A", price: -110, point: -3.5 }, { name: "B", price: -110, point: 3.5 }] },
  ] }]);
  const sp = merged[0].markets.find((m) => m.key === "spreads").outcomes;
  assert.equal(sp.find((o) => o.point === -3.5 && o.name === "A").price, -110, "main price kept for a number in both");
  assert.equal(sp.find((o) => o.point === -1.5).alt, true);
  assert.ok(!merged[0].markets.some((m) => m.key === "alternate_spreads"));

  // FD's alt Cade O 29.5 is priced from DK's alt and Pinnacle's MAIN 29.5
  const pts = (key, point, o, u) => ({ key, outcomes: [{ name: "Over", description: "Cade Cunningham", price: o, point }, { name: "Under", description: "Cade Cunningham", price: u, point }] });
  const ev = { id: "e", away_team: "A", home_team: "B", commence_time: new Date(NOW + 3600e3).toISOString(), bookmakers: [
    { key: "pinnacle", markets: [pts("player_points", 29.5, 150, -180)] },
    { key: "draftkings", markets: [pts("player_points", 26.5, -110, -110), pts("player_points_alternate", 29.5, 150, -180)] },
    { key: "fanduel", markets: [pts("player_points", 26.5, -110, -110), { key: "player_points_alternate", outcomes: [{ name: "Over", description: "Cade Cunningham", price: 175, point: 29.5 }] }] },
  ] };
  const fd = buildLegs(ev, "basketball_nba").find((b) => b.key === "fanduel");
  const alt = fd.legs.find((l) => l.point === undefined && l.label === "Cade Cunningham O 29.5 pts") || fd.legs.find((l) => l.label === "Cade Cunningham O 29.5 pts");
  assert.ok(alt, "alt leg listed under the main market");
  assert.equal(alt.alt, true);
  assert.equal(alt.mk, "player_points", "same market as the main line, so it never pairs with the main line in suggestions");
  assert.equal(alt.n, 2, "Pinnacle main + DK alt");
  assert.ok(alt.ev > 0, "+175 vs a ~+164 fair price");

  const html = renderSgp({ event: ev, sport: "basketball_nba", books: [fd], token: "t", pulledAt: NOW, alt: true, now: NOW });
  assert.match(html, /id="altlines"[^>]*aria-pressed="true">Alt lines on/);
  assert.match(html, /about 16 credits; keeps/);
  assert.match(renderSgp({ event: ev, sport: "basketball_nba", books: [fd], token: "t", pulledAt: NOW, now: NOW }), /Alt lines off/);
});

test("SGP promo rules: exact leg count and minimum odds by the regular-parlay price, ranked by EV with the boost", async () => {
  const { suggestCombos, renderSgp } = await import("../lib/sgp.mjs");
  // leg with a given price and EV vs fair: p = (1+ev)/dec
  const L = (id, price, ev, o = {}) => ({ id, price, ev, p: (1 + ev) / dec(price), n: 4, mk: "player_" + id, team: "", player: id, ou: "Over", label: id, ...o });
  const legs = [
    L("fav1", -250, 0.00), L("fav2", -240, -0.01), L("fav3", -260, -0.02), L("fav4", -300, -0.06),
    L("even1", -110, 0.01), L("even2", 100, -0.01), L("long", 250, -0.02),
  ];
  // 3 legs at +100 or longer
  const s = suggestCombos(legs, { legs: 3, minOdds: 100, boost: 0.3 });
  assert.ok(s.length > 0 && s.length <= 4);
  assert.ok(s.every((c) => c.ids.length === 3 && c.dec >= 2 - 1e-9), "exactly 3 legs, parlay at +100 or longer");
  for (let i = 1; i < s.length; i++) assert.ok(s[i - 1].estEv >= s[i].estEv, "best estimated EV first");
  const c = s[0];
  assert.ok(Math.abs(c.estEv - (c.p * (1 + (c.dec - 1) * 1.3) - 1)) < 1e-12);
  assert.ok(!s.some((x) => x.ids.includes("fav4")), "the -6% leg never makes the top");
  // three -400 legs make about +95: short of +100, so no combo qualifies (three -250s would be about +174)
  assert.equal(suggestCombos([L("a", -400, 0), L("b", -400, 0), L("c", -400, 0)], { legs: 3, minOdds: 100 }).length, 0);
  assert.equal(suggestCombos([L("a", -380, 0), L("b", -380, 0), L("c", -380, 0)], { legs: 3, minOdds: 100 }).length, 1);
  // min odds only: 2-4 legs allowed
  const m = suggestCombos(legs, { minOdds: 300, boost: 0.3 });
  assert.ok(m.length && m.every((x) => x.dec >= 4 - 1e-9 && x.ids.length >= 2 && x.ids.length <= 4));
  // aim = safe: highest win chance first, only +EV combos, so it sits close to the minimum
  const safe = suggestCombos(legs, { legs: 3, minOdds: 100, boost: 0.3, aim: "safe" });
  assert.ok(safe.length && safe.every((x) => x.estEv > 0 && x.dec >= 2 - 1e-9));
  for (let i = 1; i < safe.length; i++) assert.ok(safe[i - 1].p >= safe[i].p);
  assert.ok(safe[0].p > s[0].p && safe[0].dec < s[0].dec, "safer and shorter than the best-EV pick");
  // no promo: unchanged behaviour (2- and 3-leg lists by combined leg EV)
  const plain = suggestCombos(legs, {});
  assert.deepEqual([...new Set(plain.map((x) => x.ids.length))], [2, 3]);

  const ev = { id: "e", away_team: "A", home_team: "B", commence_time: new Date(NOW + 3600e3).toISOString() };
  const html = renderSgp({ event: ev, sport: "basketball_nba", books: [{ key: "fanduel", name: "FD", legs }], token: "t", now: NOW });
  assert.match(html, /id="pn"[^]*data-n="3">3<\/button>/);
  assert.match(html, /id="pm"[^]*data-m="100">\+100<\/button>[^]*id="pmx"/);
  assert.match(html, /id="aim"[^]*data-a="safe">Safest<\/button>/);
});

test("SGP fair prices use the power method: lopsided alt-line tails aren't overrated, even lines unchanged", async () => {
  const { buildLegs } = await import("../lib/sgp.mjs");
  const tot = (key, pt, o, u) => ({ key, outcomes: [...(o == null ? [] : [{ name: "Over", price: o, point: pt }]), { name: "Under", price: u, point: pt }] });
  const ev = { id: "e", away_team: "A", home_team: "B", commence_time: new Date(NOW + 3600e3).toISOString(), bookmakers: [
    { key: "draftkings", markets: [tot("totals", 218.5, -110, -110), tot("alternate_totals", 197.5, -1200, 620)] },
    { key: "williamhill_us", markets: [tot("totals", 218.5, -110, -110), tot("alternate_totals", 197.5, -1000, 550)] },
    { key: "hardrockbet", markets: [tot("totals", 218.5, -110, -110), tot("alternate_totals", 197.5, -1100, 650)] },
    { key: "fanduel", markets: [tot("totals", 218.5, -115, -105), tot("alternate_totals", 197.5, null, 790)] },
  ] };
  const fd = buildLegs(ev, "basketball_nba").find((b) => b.key === "fanduel");
  const tail = fd.legs.find((l) => l.label === "Under 197.5");
  assert.ok(tail.ev < 0.10, `power method keeps the +790 tail modest (was about +16% with the simple method), got ${(tail.ev * 100).toFixed(1)}%`);
  assert.equal(fd.legs.find((l) => l.label === "Under 218.5").p, 0.5, "even -110/-110 lines give 50% either way");
});

test("alerts only when consensus agrees (default on); held edges stay on the page and alert once the consensus comes round", async () => {
  // Pinnacle and two other books at -110/-110 (fair 50%); FanDuel +110 on the Celtics
  const mk = (price, other) => [h2h(price, other)];
  const g = (dk, mgm) => game({ pin: mk(-110, -110), books: { fanduel: mk(110, -130), draftkings: mk(...dk), betmgm: mk(...mgm) } });
  // consensus only weak: DK and BetMGM at Celtics +100 / Knicks -125 (no edge of their own) pull the fair price below 50%
  let h = harness({ CONS_REQUIRED: undefined }, [g([100, -125], [100, -125])]);
  let s = await h.run();
  assert.equal(h.pushes.length, 0, "held: the other books don't agree");
  assert.equal(s.heldNoConsensus, 1);
  assert.equal(h.mem.edges.basketball_nba.hits.length, 1, "still on the edges page");
  assert.equal(Object.keys(h.mem.state.alerted).length, 0, "not marked as alerted");
  // later the consensus agrees (books back to -110): it alerts then
  const games = [g([-110, -110], [-110, -110])];
  h = harness({ CONS_REQUIRED: undefined }, games);
  s = await h.run();
  assert.equal(h.pushes.length, 1);
  assert.match(h.pushes[0].body.message, /✓ Consensus agrees/);
  // the switch can turn it off
  h = harness({ CONS_REQUIRED: "0" }, [g([100, -125], [100, -125])]);
  await h.run();
  assert.equal(h.pushes.length, 1);
});

// --- alerts priced by the consensus (default since 12/2) ---
test("consensus pricing: alerts priced by the other books, Pinnacle's view alongside, check link re-prices by consensus", async () => {
  const { renderCheck } = await import("../lib/page.mjs");
  const { parseCheckParams } = await import("../lib/scan.mjs");
  // everyone 50/50 except FanDuel's Celtics +115 (consensus edge +7.5%)
  const g = game({ pin: [h2h(-110, -110)], books: { fanduel: [h2h(115, -135)], draftkings: [h2h(-110, -110)], betmgm: [h2h(-110, -110)], williamhill_us: [h2h(-110, -110)] } });
  const h = harness({ ALERT_PRICING: undefined, CONS_REQUIRED: undefined, BOOKS_OFF: "", SITE_URL: "https://x", RUN_TOKEN: "t" }, [g]);
  const s = await h.run();
  assert.equal(s.pricing, "consensus");
  assert.equal(h.pushes.length, 1);
  const msg = h.pushes[0].body.message;
  assert.match(msg, /Celtics ML \+115 @ FD/);
  assert.match(msg, /fair -100 \(consensus of 4 books\) · EV \+7\.5%/);
  assert.match(msg, /Pinnacle alone: \+7\.5% \(fair -100\)/);
  assert.match(h.pushes[0].body.url, /&pr=c/);
  const hit = h.mem.edges.basketball_nba.hits[0];
  assert.equal(hit.fairSource, "consensus");
  assert.equal(hit.pinPrice, -110);
  // the check page row says consensus
  const q = new URL(h.pushes[0].body.url).searchParams;
  const p = parseCheckParams(q);
  assert.equal(p.then.pricing, "consensus");
  const html = renderCheck({ then: { ...p.then, market: "h2h", sportKey: "basketball_nba" }, result: { status: "ok", hit }, token: "t", book: "FD", now: NOW });
  assert.match(html, /Fair \(consensus\)/);
  assert.match(renderCheck({ then: p.then, result: { status: "nocons" }, token: "t", book: "FD", now: NOW }), /Fewer than 3 other books/);
});

test("consensus pricing: a Pinnacle-only edge is not alerted; too few books, VA schools and the threshold are respected", async () => {
  const { consensusHits, recheckConsensus } = await import("../lib/consensus.mjs");
  // Pinnacle 50/50, but DK/MGM/CZR all make the Knicks favourites: FD Celtics +110 beats Pinnacle, not the consensus
  const g = game({ pin: [h2h(-110, -110)], books: { fanduel: [h2h(110, -130)], draftkings: [h2h(130, -150)], betmgm: [h2h(130, -150)], williamhill_us: [h2h(130, -150)] } });
  assert.equal(consensusHits([g], "basketball_nba", { thr: () => 0.03, now: NOW }).filter((x) => x.bookKey === "fanduel" && x.side === "Celtics").length, 0);
  // only Pinnacle + 1 other book: no consensus price
  const thin = game({ pin: [h2h(-110, -110)], books: { fanduel: [h2h(130, -150)], draftkings: [h2h(-110, -110)] } });
  assert.equal(consensusHits([thin], "basketball_nba", { thr: () => 0.03, now: NOW }).length, 0);
  // threshold per market
  const ok = game({ pin: [h2h(-110, -110)], books: { fanduel: [h2h(108, -130)], draftkings: [h2h(-110, -110)], betmgm: [h2h(-110, -110)] } });
  assert.equal(consensusHits([ok], "basketball_nba", { thr: () => 0.03, now: NOW }).length, 1, "+4% clears 3%");
  assert.equal(consensusHits([ok], "basketball_nba", { thr: () => 0.05, now: NOW }).length, 0, "but not 5%");
  // Virginia schools are skipped in college
  const va = { ...ok, home_team: "Virginia Tech Hokies", away_team: "Duke Blue Devils" };
  assert.equal(consensusHits([va], "basketball_ncaab", { thr: () => 0.03, now: NOW }).length, 0);
  // check page re-pricing
  const r = recheckConsensus(ok, "basketball_nba", { market: "h2h", side: "Celtics", bookKey: "fanduel" }, NOW);
  assert.equal(r.status, "ok"); assert.equal(r.hit.odds, 108);
  assert.equal(recheckConsensus(thin, "basketball_nba", { market: "h2h", side: "Celtics", bookKey: "fanduel" }, NOW).status, "nocons");
  assert.equal(recheckConsensus(ok, "basketball_nba", { market: "h2h", side: "Celtics", bookKey: "hardrockbet" }, NOW).status, "nobook");
});

test("consensus pricing: props priced by the other books' same player and number", async () => {
  const { consensusHits } = await import("../lib/consensus.mjs");
  const pp = (o, u, pt = 24.5) => [{ key: "player_points", outcomes: [{ name: "Over", description: "Jalen Brunson", price: o, point: pt }, { name: "Under", description: "Jalen Brunson", price: u, point: pt }] }];
  const ev = { id: "p1", commence_time: START, home_team: "Celtics", away_team: "Knicks", bookmakers: [
    { key: "pinnacle", markets: pp(-110, -110) }, { key: "draftkings", markets: pp(-115, -105) }, { key: "betmgm", markets: pp(-112, -108) },
    { key: "fanduel", markets: pp(110, -130) },
  ] };
  const hits = consensusHits([ev], "basketball_nba", { markets: ["player_points"], thr: () => 0.04, now: NOW });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].pick, "Jalen Brunson Over 24.5 pts");
  assert.equal(hits[0].bookKey, "fanduel");
  assert.equal(hits[0].sel, "p1|player_points|Jalen Brunson|Over");
});

test("flat stakes: $10 main lines and $5 props by default, editable, 0 = the old EV tiers", async () => {
  const { setFlatStakes, stakeFor } = await import("../lib/scan.mjs");
  const big = { ev: 0.13, odds: -110, market: "spreads" };
  setFlatStakes(() => undefined);
  assert.equal(stakeFor(big), 10);
  assert.equal(stakeFor({ ...big, market: "player_points" }), 10); // 13% EV prop = A+: $10 since 12/17
  setFlatStakes((k) => ({ STAKE_MAIN: "20", STAKE_PROP: "10" })[k]);
  assert.equal(stakeFor(big), 20);
  assert.equal(stakeFor({ ...big, market: "player_points" }), 10);
  setFlatStakes((k) => ({ STAKE_MAIN: "0", STAKE_PROP: "0" })[k]);
  assert.equal(stakeFor(big), 30, "tiers: 12%+ is $30");
  // a consensus-priced alert shows the flat stake
  const g = game({ pin: [h2h(-110, -110)], books: { fanduel: [h2h(115, -135)], draftkings: [h2h(-110, -110)], betmgm: [h2h(-110, -110)], williamhill_us: [h2h(-110, -110)] } });
  const h = harness({ ALERT_PRICING: undefined, CONS_REQUIRED: undefined, BOOKS_OFF: "", STAKE_MAIN: undefined, STAKE_PROP: undefined }, [g]);
  await h.run();
  assert.match(h.pushes[0].body.message, /stake \$10/);
  setFlatStakes((k) => ({ STAKE_MAIN: "0", STAKE_PROP: "0" })[k]); // leave the old tiers for any later test
});

test("shortest odds for main-line alerts: -150 by default, props unaffected, editable in Settings", async () => {
  const { consensusHits } = await import("../lib/consensus.mjs");
  const { parseSettingsForm } = await import("../lib/settings.mjs");
  // FanDuel Celtics -170 against a -200 consensus: a real edge, but shorter than -150
  const fav = game({ pin: [h2h(-200, 170)], books: { fanduel: [h2h(-170, 140)], draftkings: [h2h(-200, 170)], betmgm: [h2h(-200, 170)], williamhill_us: [h2h(-200, 170)] } });
  const base = { ALERT_PRICING: undefined, CONS_REQUIRED: undefined, BOOKS_OFF: "" };
  assert.equal((await harness(base, [fav]).run()).newHits.length, 0, "default -150 skips it");
  assert.equal((await harness({ ...base, MIN_ODDS_MAIN: "-200" }, [fav]).run()).newHits.length, 1, "allowed at -200");
  // props keep the -300 window
  const pp = (o, u) => [{ key: "player_points", outcomes: [{ name: "Over", description: "X", price: o, point: 9.5 }, { name: "Under", description: "X", price: u, point: 9.5 }] }];
  const ev = { id: "p", commence_time: START, home_team: "Celtics", away_team: "Knicks", bookmakers: [
    { key: "pinnacle", markets: pp(-220, 180) }, { key: "draftkings", markets: pp(-220, 180) }, { key: "betmgm", markets: pp(-220, 180) }, { key: "fanduel", markets: pp(-160, 130) }] };
  assert.equal(consensusHits([ev], "basketball_nba", { markets: ["player_points"], thr: () => 0.03, now: NOW }).length, 1);
  // form: entered as a positive number, stored negative, clamped to 100..1000
  const f = (v) => { const fd = new FormData(); fd.set("min_odds_main", v); return parseSettingsForm(fd).MIN_ODDS_MAIN; };
  assert.equal(f("150"), "-150"); assert.equal(f("-200"), "-200"); assert.equal(f("50"), "-100"); assert.equal(f(""), "-150");
});

test("SGP custom min odds applies while typing, and cards show the price to bet at (promo minimum if higher)", async () => {
  const { renderSgp } = await import("../lib/sgp.mjs");
  const ev = { id: "e", away_team: "A", home_team: "B", commence_time: new Date(NOW + 3600e3).toISOString() };
  const html = renderSgp({ event: ev, sport: "basketball_nba", books: [{ key: "fanduel", name: "FD", legs: [] }], token: "t", now: NOW });
  assert.match(html, /el\.addEventListener\("input",function\(\)\{clearTimeout\(t\);t=setTimeout\(apply,350\)\}\)/);
  assert.match(html, /function need0\(be\)\{return D\.pm!=null\?Math\.max\(be,dec\(D\.pm\)\):be\}/);
  assert.match(html, /bet at "\+sg\(am\(need\)\)\+" or longer/);
});

test("closing capture: consensus fallback when Pinnacle has no price at the number (tagged), Pinnacle first otherwise", async () => {
  const mem = {};
  const store = { get: async (k) => mem[k] ?? null, setJSON: async (k, v) => { mem[k] = structuredClone(v); } };
  const start = NOW + 7 * 60e3;
  const open = parseOpenBets([HEADER,
    betRow({ id: "b1", sheetRow: "700", book: "DraftKings", sport: "NCAAB", odds: "-120", stake: "5", status: "pending", gameKey: "c1|player_assists|Meleek Thomas Under|1.5" }),
    betRow({ id: "b2", sheetRow: "701", book: "FanDuel", sport: "NCAAB", odds: "110", stake: "10", status: "pending", gameKey: "c1|h2h|Arkansas Razorbacks|" }),
    betRow({ id: "b3", sheetRow: "702", book: "FanDuel", sport: "NCAAB", odds: "-110", stake: "5", status: "pending", gameKey: "c1|player_rebounds|Nobody Here Over|9.5" }),
  ]);
  const ast = (o, u) => ({ key: "player_assists", outcomes: [{ name: "Over", description: "Meleek Thomas", price: o, point: 1.5 }, { name: "Under", description: "Meleek Thomas", price: u, point: 1.5 }] });
  const ml = (a, b) => ({ key: "h2h", outcomes: [{ name: "Arkansas Razorbacks", price: a }, { name: "Duke Blue Devils", price: b }] });
  const calls = [];
  const getPinnacle = async (q) => { calls.push(q); return { json: { bookmakers: [
    { key: "pinnacle", markets: [ml(120, -140)] },                       // Pinnacle: moneyline only, no prop
    { key: "draftkings", markets: [ml(115, -135), ast(-105, -125)] },     // the bet's own book: left out of its consensus
    { key: "fanduel", markets: [ml(110, -130), ast(110, -140)] },
    { key: "betmgm", markets: [ast(105, -135)] },
    { key: "williamhill_us", markets: [ast(100, -130)] },
  ] }, headers: new Headers({ "x-requests-last": "3" }) }; };
  const s = await captureCloses({ store, open, getEvents: async () => [{ id: "c1", commence_time: new Date(start).toISOString() }], getPinnacle, now: NOW });
  assert.equal(calls.length, 1, "one pull for the game");
  const prop = mem.closing["c1|player_assists|Meleek Thomas Under|1.5"];
  assert.equal(prop.source, "consensus", "tagged");
  assert.equal(prop.consBooks, 3, "FD, BetMGM, Caesars; DraftKings (the bet's book) left out");
  assert.ok(prop.closeFair < -100 && prop.bets[0].clvPct != null);
  assert.equal(s.consensus, 1);
  const mlRec = mem.closing["c1|h2h|Arkansas Razorbacks|"];
  assert.equal(mlRec.source, "main", "Pinnacle first when it has the number");
  assert.equal(mlRec.consCloseFair != null, false, "only 2 other books on the moneyline: no consensus alongside");
  const none = mem.closing["c1|player_rebounds|Nobody Here Over|9.5"];
  assert.match(none.missing, /fewer than 3 other books/);
  // CSV: source column says consensus
  const { closesToCsv } = await import("../lib/closing.mjs");
  const line = closesToCsv(Object.values(mem.closing)).split("\n").find((l) => l.startsWith("b1,"));
  assert.equal(line.split(",")[5], "consensus");
});

test("book names match exactly, never by substring (tracker fix 12/4: 'Betr' is inside 'BetRivers')", () => {
  assert.equal(bookKeyFromName("BetRivers"), "betrivers");
  assert.equal(bookKeyFromName("Betr"), "", "Betr (DFS) is not BetRivers");
  assert.equal(bookKeyFromName("DraftKings Pick6"), "", "Pick6 is not the DraftKings sportsbook");
  assert.equal(bookKeyFromName("DraftKings"), "draftkings");
  assert.equal(bookKeyFromName("theScore Bet"), "espnbet");
  assert.equal(bookKeyFromName("Hard Rock Bet"), "hardrockbet");
});

// --- locks, middles and gaps against open bets (spec 12/14) ---
test("lock math: the 12/14 Demin case, middles, gaps, no lock, bonus bets, several open bets", async () => {
  const { hedgeFlags } = await import("../lib/bets.mjs");
  const held = (o) => ({ market: "player_assists", side: "Egor Demin Under", player: "Egor Demin", ou: "Under", point: 2.5, book: "BetRivers", bookKey: "betrivers", odds: 120, stake: 5, payout: 11, legs: 1, ...o });
  const alert = (o) => ({ market: "player_assists", side: "Over", player: "Egor Demin", point: 2.5, odds: 158, bookKey: "fanduel", ...o });
  // spec check: S1 5, d1 2.20, d2 2.58 -> flat $5 +$1.00 / +$2.90; S2* $4.26 -> +$1.74 either way
  let f = hedgeFlags(alert(), [held()], 5);
  assert.equal(f[0].level, "lock");
  assert.match(f[0].text, /^🔒 Lock with your BR Under 2\.5 \+120 \(\$5\): bet \$5 here → \+\$1\.00 \/ \+\$2\.90 · or \$4\.26 → \+\$1\.74 either way/);
  assert.equal(f[0].lock, 1.74);
  // no lock at -140: hedge + worst case
  f = hedgeFlags(alert({ odds: -140 }), [held()], 5);
  assert.match(f[0].text, /possible hedge · no lock · worst case −\$1\.43 if Over 2\.5 wins/);
  // middle: held Under 2.5 + Over 1.5 -> both win at exactly 2
  f = hedgeFlags(alert({ point: 1.5, odds: -200 }), [held()], 5);
  assert.equal(f[0].level, "middle");
  assert.match(f[0].text, /both win at exactly 2 \(\+\$8\.50\) · otherwise \+\$1\.00 \/ −\$2\.50/);
  // gap: held Under 1.5 + Over 2.5 -> both lose at exactly 2
  f = hedgeFlags(alert(), [held({ point: 1.5 })], 5);
  assert.equal(f[0].level, "gap");
  assert.match(f[0].text, /both lose at exactly 2/);
  // whole-number totals: push noted
  f = hedgeFlags({ market: "totals", side: "Over", point: 44, odds: 120 }, [held({ market: "totals", side: "Under", ou: "", point: 44, odds: 110, payout: 10.5 })], 5);
  assert.match(f[0].text, /push at 44/);
  // spreads: held Knicks +3.5, alert Celtics -2.5 -> middle when Celtics win by 3
  f = hedgeFlags({ market: "spreads", side: "Boston Celtics", point: -2.5, odds: -110 }, [held({ market: "spreads", side: "New York Knicks", point: 3.5, odds: -110, payout: 19.09 })], 10);
  assert.match(f[0].text, /↔ Middle .* both win at exactly Celtics by 3/);
  // bonus bet: win = payout (net), loss 0 -> lock whenever the other side pays
  f = hedgeFlags({ market: "h2h", side: "UAB Blazers", odds: -250 }, [held({ market: "h2h", side: "Nicholls St Colonels", point: null, odds: 800, stake: 50, payout: 400, bonus: true })], 10);
  assert.equal(f[0].level, "lock");
  assert.equal(f[0].stakeEq, 285.71); // 400 / 1.4
  // several open bets on the same side are summed
  f = hedgeFlags(alert(), [held(), held({ odds: 110, stake: 5, payout: 10.5 })], 5);
  assert.match(f[0].text, /\+120\/\+110 \(\$10\)/);
  // parlays are skipped
  assert.deepEqual(hedgeFlags(alert(), [held({ legs: 3 })], 5), []);
});

test("lock scan: finds the other side at another book in this run's odds, never the same book, minimum lock", async () => {
  const { findLocks } = await import("../lib/locks.mjs");
  const open = parseOpenBets([HEADER, betRow({ id: "d", book: "BetRivers", odds: "120", stake: "5", potentialPayout: "11", legs: "1", status: "pending", gameKey: "ev1|player_assists|Egor Demin Under|2.5" })]);
  const ast = (o, u) => ({ key: "player_assists", outcomes: [{ name: "Over", description: "Egor Demin", price: o, point: 2.5 }, { name: "Under", description: "Egor Demin", price: u, point: 2.5 }] });
  const ev = { id: "ev1", commence_time: new Date(NOW + 3600e3).toISOString(), away_team: "Brooklyn Nets", home_team: "Detroit Pistons", bookmakers: [
    { key: "betrivers", markets: [ast(200, 120)] },  // the bet's own book: never used
    { key: "fanduel", markets: [ast(158, -200)] },
    { key: "draftkings", markets: [ast(140, -170)] },
  ] };
  const L = findLocks(open, { ev1: ev }, { stakeOf: () => 5, minLock: 0.5, now: NOW, sportOf: () => "basketball_nba" });
  assert.equal(L.length, 1);
  assert.equal(L[0].hit.bookKey, "fanduel", "best lock, not the bet's own book");
  assert.equal(L[0].lock, 1.74);
  assert.equal(L[0].hit.pick, "Egor Demin Over 2.5");
  assert.equal(findLocks(open, { ev1: ev }, { stakeOf: () => 5, minLock: 2, now: NOW }).length, 0, "below the minimum");
  // 12/14 for real: Demin Over 2.5 at FD is already open (row 1103), so the lock is taken: no alert for either side
  const both = parseOpenBets([HEADER,
    betRow({ id: "u", book: "BetRivers", odds: "120", stake: "5", potentialPayout: "11", legs: "1", status: "pending", gameKey: "ev1|player_assists|Egor Demin Under|2.5" }),
    betRow({ id: "o", book: "FanDuel", odds: "158", stake: "5", potentialPayout: "12.9", legs: "1", status: "pending", gameKey: "ev1|player_assists|Egor Demin Over|2.5" }),
  ]);
  assert.equal(findLocks(both, { ev1: ev }, { stakeOf: () => 5, minLock: 0.5, now: NOW }).length, 0, "already hedged");
  // another player in the same game doesn't count as a hedge
  const other = parseOpenBets([HEADER,
    betRow({ id: "u", book: "BetRivers", odds: "120", stake: "5", potentialPayout: "11", legs: "1", status: "pending", gameKey: "ev1|player_assists|Egor Demin Under|2.5" }),
    betRow({ id: "w", book: "FanDuel", odds: "150", stake: "5", potentialPayout: "12.5", legs: "1", status: "pending", gameKey: "ev1|player_assists|Danny Wolf Over|2.5" }),
  ]);
  assert.equal(findLocks(other, { ev1: ev }, { stakeOf: () => 5, minLock: 0.5, now: NOW }).length, 1);
});

test("lock alerts: pushed once per open bet and book, high priority, even below the EV threshold; off switch", async () => {
  const csv = [HEADER.join(","), betRow({ id: "d", book: "BetRivers", odds: "120", stake: "5", potentialPayout: "11", legs: "1", status: "pending", gameKey: "g1|h2h|Knicks|" }).join(",")].join("\n");
  // Knicks held +120 at BR; FanDuel Celtics +105 (2.5% EV vs a 50/50 Pinnacle: below the 3% bar) locks about $0.63
  const g = game({ pin: [h2h(-110, -110)], books: { fanduel: [h2h(105, -125)] } });
  const mk = (envs) => {
    const h = harness({ BET_TRACKER_CSV_URL: "https://docs.google.com/spreadsheets/d/e/x/pub?output=csv", ...envs }, [g]);
    const inner = globalThis.fetch;
    globalThis.fetch = async (u, o) => (String(u).startsWith("https://docs.google.com/") ? new Response(csv) : inner(u, o));
    return h;
  };
  let h = mk({});
  await h.run();
  const lockPush = h.pushes.find((p) => /^🔒 LOCK/.test(p.body.title));
  assert.ok(lockPush, "lock alert sent");
  assert.match(lockPush.body.title, /^🔒 LOCK \+\$0\.6\d · Celtics ML \+105 @ FD/);
  assert.ok(!h.pushes.some((p) => !/^🔒 LOCK/.test(p.body.title)), "no regular alert: below the EV threshold");
  assert.equal(lockPush.body.priority, "1");
  assert.match(lockPush.body.message, /🔒 Lock with your BR Knicks ML \+120 \(\$5\)/);
  const n = h.pushes.length;
  await h.run(NOW + 6 * 60e3, true);
  assert.equal(h.pushes.filter((p) => /^🔒 LOCK/.test(p.body.title)).length, 1, "not repeated");
  h = mk({ LOCK_ALERTS: "0" });
  await h.run();
  assert.ok(!h.pushes.some((p) => /^🔒 LOCK/.test(p.body.title)), "off switch");
});

// --- arbs & middles between two books (edges page only) ---
test("arbs: both sides at two books for a guaranteed profit; never one book; ignored below the minimum", async () => {
  const { arbsInGame } = await import("../lib/arbs.mjs");
  const g = game({ pin: [h2h(-110, -110)], books: { fanduel: [h2h(120, -150)], draftkings: [h2h(-150, 118)], betmgm: [h2h(-110, -110)] } });
  const items = arbsInGame(g, "basketball_nba", { markets: ["h2h"] });
  assert.equal(items.length, 1);
  const a = items[0];
  assert.equal(a.type, "arb");
  assert.deepEqual(a.legs.map((l) => [l.book, l.text, l.odds]), [["FD", "Celtics ML", 120], ["DK", "Knicks ML", 118]]);
  const inv = 1 / 2.2 + 1 / 2.18;
  assert.ok(Math.abs(a.pct - (1 / inv - 1)) < 1e-12);
  assert.ok(a.legs.every((l) => Math.abs(l.stake * dec(l.odds) - 100 / inv) < 0.02), "equal payout either way");
  assert.match(a.text, /per \$100\) → \+\$9\.\d\d either way/);
  assert.equal(arbsInGame(g, "basketball_nba", { markets: ["h2h"], minArb: 0.2 }).length, 0);
  // same book on both sides is never an arb
  const one = game({ pin: [h2h(-110, -110)], books: { fanduel: [{ key: "h2h", outcomes: [{ name: "Celtics", price: 120 }, { name: "Knicks", price: 118 }] }] } });
  assert.equal(arbsInGame(one, "basketball_nba", { markets: ["h2h"] }).length, 0);
});

test("middles: EV = sum of the two legs' EVs vs the consensus at each number; half-point lines only; skipped books", async () => {
  const { arbsInGame } = await import("../lib/arbs.mjs");
  // consensus: Celtics -2.5 and Knicks +3.5 both priced by 3+ other books at -110/-110 (50%)
  const sp = (pt, h, a) => ({ key: "spreads", outcomes: [{ name: "Celtics", price: h, point: -pt }, { name: "Knicks", price: a, point: pt }] });
  const both = () => [{ key: "spreads", outcomes: [...sp(2.5, -110, -110).outcomes, ...sp(3.5, -110, -110).outcomes] }];
  const g = game({ pin: both(), books: {
    fanduel: [sp(2.5, 105, -125)],          // Celtics -2.5 +105
    hardrockbet: [sp(3.5, -130, 110)],      // Knicks +3.5 +110
    draftkings: both(), betmgm: both(), williamhill_us: both(),
  } });
  const mids = arbsInGame(g, "basketball_nba", { markets: ["spreads"], minMiddle: -1 }).filter((x) => x.type === "middle" && x.legs.some((l) => l.book === "FD") && x.legs.some((l) => l.book === "HR"));
  assert.ok(mids.length >= 1);
  const m = mids[0];
  assert.match(m.text, /both win at exactly Celtics by 3/);
  const evFD = 0.5 * dec(105) - 1, evHR = 0.5 * dec(110) - 1;
  assert.ok(Math.abs(m.pct - (evFD + evHR) / 2) < 1e-9, "EV is the average of the legs' EVs");
  // whole-number lines are skipped (pushes)
  const w = game({ pin: [sp(3, -110, -110)], books: { fanduel: [sp(3, 105, -125)], hardrockbet: [sp(4, -130, 110)] } });
  assert.equal(arbsInGame(w, "basketball_nba", { markets: ["spreads"], minMiddle: -1 }).filter((x) => x.type === "middle").length, 0);
  // books turned off are left out
  assert.ok(!arbsInGame(g, "basketball_nba", { markets: ["spreads"], minMiddle: -1, skipBooks: new Set(["fanduel"]) }).some((x) => x.legs.some((l) => l.book === "FD")));
});

test("arbs store: a new pull replaces that game's markets, started games drop off; edges page lists them collapsed", async () => {
  const { updateArbs, flatArbs } = await import("../lib/arbs.mjs");
  const g = game({ pin: [h2h(-110, -110)], books: { fanduel: [h2h(120, -150)], draftkings: [h2h(-150, 118)] } });
  let st = updateArbs({}, [{ game: g, sportKey: "basketball_nba", markets: ["h2h", "spreads", "totals"] }], { now: NOW });
  assert.equal(flatArbs(st).length, 1);
  const g2 = game({ pin: [h2h(-110, -110)], books: { fanduel: [h2h(-110, -110)], draftkings: [h2h(-110, -110)] } });
  st = updateArbs(st, [{ game: g2, sportKey: "basketball_nba", markets: ["h2h", "spreads", "totals"] }], { now: NOW + 60e3 });
  assert.equal(flatArbs(st).length, 0, "the arb is gone in the new pull");
  st = updateArbs({ g1: { at: NOW, items: [{ start: new Date(NOW - 1).toISOString(), pct: 0.02 }] } }, [], { now: NOW });
  assert.deepEqual(st, {}, "started games drop off");
  const html = renderEdges({ edges: {}, now: NOW, token: "t", arbs: flatArbs(updateArbs({}, [{ game: g, sportKey: "basketball_nba", markets: ["h2h"] }], { now: NOW })) });
  assert.match(html, /<details class="closestbox"><summary><h2 style="display:inline">Arbs &amp; middles<\/h2> <span class="sub">1 · info only, not alerted<\/span>/);
  assert.match(html, /Celtics ML \+120 @ FD \+ Knicks ML \+118 @ DK/);
  assert.match(renderEdges({ edges: {}, now: NOW, token: "t" }), /<b>Arbs &amp; middles<\/b> · none right now · checked every scan/);
});

test("stakes since 12/17: A/A+ props $10, B/C props $5, main lines $10 at any grade; editable; 0 keeps props flat", async () => {
  const { setFlatStakes, stakeFor, gradeFor } = await import("../lib/scan.mjs");
  setFlatStakes(() => undefined);
  const prop = (ev) => ({ market: "player_assists", ev, odds: 120 });
  assert.equal(gradeFor(prop(0.06)), "A");
  assert.equal(stakeFor(prop(0.088)), 10, "A+ prop");
  assert.equal(stakeFor(prop(0.06)), 10, "A prop (6.0%)");
  assert.equal(stakeFor(prop(0.0594)), 5, "B prop (5.9% shows as 5.9)");
  assert.equal(stakeFor(prop(0.041)), 5, "B prop");
  assert.equal(stakeFor({ market: "h2h", ev: 0.09, odds: 150 }), 10, "main line any grade");
  setFlatStakes((k) => ({ STAKE_PROP_A: "15", STAKE_PROP: "7.5" })[k]);
  assert.equal(stakeFor(prop(0.07)), 15);
  assert.equal(stakeFor(prop(0.04)), 7.5);
  setFlatStakes((k) => ({ STAKE_PROP_A: "0" })[k]);
  assert.equal(stakeFor(prop(0.09)), 5, "A/A+ off -> the B/C stake");
  setFlatStakes((k) => ({ STAKE_MAIN: "0", STAKE_PROP: "0" })[k]); // leave the old tiers for later tests
});

test("sheet copies: pages take a copy up to 15 min old; a slow or failed Google fetch falls back to the last copy", async () => {
  const { loadOpenBets } = await import("../lib/bets.mjs");
  const { loadNotes } = await import("../lib/notes.mjs");
  const mem = { betsCache: { at: NOW - 10 * 60e3, open: [{ id: "old" }] }, notesCache: { at: NOW - 10 * 60e3, url: "https://docs.google.com/spreadsheets/d/e/n/pub?output=csv", values: [["team", "sport", "note", "until"], ["Celtics", "NBA", "Tatum out", "2099-01-01"]] } };
  const store = { get: async (k) => mem[k] ?? null, setJSON: async (k, v) => { mem[k] = v; } };
  const env = (k) => ({ BET_TRACKER_CSV_URL: "https://docs.google.com/spreadsheets/d/e/x/pub?output=csv", BET_TRACKER_NOTES_URL: "https://docs.google.com/spreadsheets/d/e/n/pub?output=csv" })[k];
  const inner = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error("The operation was aborted due to timeout"); };
  try {
    // page: 10-min-old copy is fine, no fetch at all
    assert.deepEqual((await loadOpenBets(store, env, NOW, { maxAgeMs: 15 * 60e3 })).open, [{ id: "old" }]);
    assert.equal(calls, 0);
    // run (2-min rule): tries Google, it times out, falls back to the last copy instead of nothing
    const r = await loadOpenBets(store, env, NOW);
    assert.equal(calls, 1);
    assert.deepEqual(r.open, [{ id: "old" }]);
    assert.equal(r.stale, true);
    assert.match(r.error, /timeout/);
    const n = await loadNotes(store, env, NOW);
    assert.equal(n.notes.length, 1, "notes fall back too");
  } finally { globalThis.fetch = inner; }
});

test("alert dedupe (12/21): one alert per selection across books; again only when EV improves 2+ points; never for bets already held", async () => {
  // FanDuel Celtics +110 vs a 50/50 Pinnacle -> 5% EV
  const games = [edgeGame()];
  const h = harness({}, games);
  await h.run();
  assert.equal(h.pushes.length, 1);
  // one cent better: no repeat
  games[0].bookmakers[1].markets = [h2h(111, -131)];
  await h.run(NOW + 6 * 60e3, true);
  assert.equal(h.pushes.length, 1, "tiny improvement: no re-alert");
  // the best price moves to another book at the same price: same selection, no repeat
  games[0].bookmakers[1].markets = [h2h(105, -125)];
  games[0].bookmakers.push({ key: "betrivers", markets: [h2h(111, -131)] });
  await h.run(NOW + 12 * 60e3, true);
  assert.equal(h.pushes.length, 1, "another book: no re-alert");
  // a real improvement (EV +2 points or more): alert again
  games[0].bookmakers[1].markets = [h2h(116, -136)];
  await h.run(NOW + 18 * 60e3, true);
  assert.equal(h.pushes.length, 2, "EV up 2.5+ points: re-alert");
});

test("settings: stakes have their own section at the top, with the amounts in its summary", async () => {
  const { renderSettings } = await import("../lib/page.mjs");
  const { currentSettings } = await import("../lib/settings.mjs");
  const html = renderSettings({ cur: currentSettings((k) => ({ STAKE_PROP: "10", STAKE_PROP_A: "20" })[k]), token: "t" });
  assert.match(html, /<details id="stakes"><summary><span class="st">Stakes<\/span><span class="sum">Main lines \$10 · props B\/C \$10 · A\/A\+ \$20<\/span>/);
  assert.ok(html.indexOf('id="stakes"') < html.indexOf('<span class="st">Books</span>'), "first section");
  assert.match(html, /name="stake_prop_a"[^>]*value="20"/);
});

// --- credit guard: pause ends after the monthly reset, daily cap ---

// Wraps the harness fetch: the free /sports call and every odds pull report `left` credits; each pull costs `cost`.
function creditHarness(envs = {}, { left, cost = 3 } = {}) {
  const h = harness({ SHADOW: "0", ...envs }, []);
  const acct = { left, cost, sportsFails: false };
  const base = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (/\/v4\/sports\?/.test(u)) {
      h.calls.push(u);
      return acct.sportsFails ? new Response("no", { status: 401 }) : new Response("[]", { headers: { "x-requests-remaining": String(acct.left) } });
    }
    const r = await base(url, opts);
    if (!/\/odds\?/.test(u)) return r;
    acct.left -= acct.cost;
    return new Response(await r.text(), { headers: { "x-requests-remaining": String(acct.left) } });
  };
  const pulls = () => h.calls.filter((u) => /\/odds\?/.test(u)).length;
  const freeChecks = () => h.calls.filter((u) => /\/v4\/sports\?/.test(u)).length;
  return { ...h, acct, pulls, freeChecks };
}
const savedState = (remaining, extra = {}) => ({ lastPull: {}, alerted: {}, remaining, lowWarned: true, ...extra });

test("credit pause: stays on while credits are really low, and ends by itself after the monthly reset", async () => {
  const h = creditHarness({}, { left: 2998 });
  h.mem.state = savedState(2998);
  const a = await h.run();
  assert.match(a.skipped, /credits low \(2998 < 3000\)/);
  assert.equal(h.pulls(), 0);
  h.acct.left = 100000; // reset
  const b = await h.run(NOW + 5 * 60e3);
  assert.equal(b.skipped, undefined);
  assert.equal(h.pulls(), 1);
  assert.equal(h.mem.state.remaining, 99997);
  assert.equal(h.mem.state.lowWarned, false);
});

test("credit pause: Scan now also recovers; a failed balance check keeps the pause", async () => {
  const h = creditHarness({}, { left: 100000 });
  h.mem.state = savedState(2998);
  h.acct.sportsFails = true;
  assert.match((await h.run(NOW, true)).skipped, /credits low/);
  assert.equal(h.pulls(), 0);
  h.acct.sportsFails = false;
  assert.equal((await h.run(NOW, true)).skipped, undefined);
  assert.equal(h.pulls(), 1);
});

test("no balance check while credits are fine", async () => {
  const h = creditHarness({}, { left: 50000 });
  h.mem.state = savedState(50000);
  await h.run();
  assert.equal(h.freeChecks(), 0);
});

test("daily cap: stops scans, pushes once, Scan now still works, clears the next ET day", async () => {
  const h = creditHarness({ DAILY_CREDIT_CAP: "5", TIP_INTERVAL_MIN: "5", NEAR_INTERVAL_MIN: "5", FAR_INTERVAL_MIN: "5" }, { left: 50000 });
  h.mem.state = savedState(50000);
  await h.run(NOW);                    // 3 used
  await h.run(NOW + 5 * 60e3);         // 6 used
  assert.equal(h.pulls(), 2);
  const c = await h.run(NOW + 10 * 60e3);
  assert.match(c.skipped, /daily credit cap reached \(6 of 5\)/);
  await h.run(NOW + 15 * 60e3);
  assert.equal(h.pulls(), 2);
  assert.equal(h.pushes.filter((p) => /paused for today/.test(JSON.stringify(p.body))).length, 1);
  await h.run(NOW + 20 * 60e3, true);
  assert.equal(h.pulls(), 3);
  h.mem.state.creditDay.day = "2000-01-01"; // a new day
  assert.equal((await h.run(NOW + 25 * 60e3)).skipped, undefined);
});

test("daily cap: 0 turns it off; the monthly reset mid-day keeps the count sane", async () => {
  const day = new Date(NOW).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const off = creditHarness({ DAILY_CREDIT_CAP: "0" }, { left: 40000 });
  off.mem.state = savedState(40000, { creditDay: { day, from: 90000, spent: 50000 } });
  assert.equal((await off.run()).skipped, undefined);
  const h = creditHarness({}, { left: 100000 });
  h.mem.state = savedState(2998, { creditDay: { day, from: 3500, spent: 502 } });
  const s = await h.run();
  assert.equal(s.skipped, undefined);
  assert.equal(s.creditsToday, 505); // 502 before the reset + this 3-credit pull
});
