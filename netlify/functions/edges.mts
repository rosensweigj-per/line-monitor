import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { renderEdges } from "../../lib/page.mjs";
import { runMonitor } from "../../lib/run.mjs";
import { resolveBooks, setFlatStakes } from "../../lib/scan.mjs";
import { loadSettings, withSettings } from "../../lib/settings.mjs";
import { betFlags, loadOpenBets } from "../../lib/bets.mjs";
import { loadNotes, noteLines } from "../../lib/notes.mjs";
import { injuryFlags, loadInjuries } from "../../lib/injuries.mjs";
import { flatArbs } from "../../lib/arbs.mjs";

// GET  /edges?token=RUN_TOKEN -> phone-friendly page of the edges from each sport's latest pull.
// POST /edges?token=RUN_TOKEN -> "Scan now" button: full scan (ignores cadence and quiet hours), then back to the page.
export default async (req: Request) => {
  const url = new URL(req.url);
  const token = Netlify.env.get("RUN_TOKEN");
  if (!token || url.searchParams.get("token") !== token) {
    return new Response("Not found", { status: 404 });
  }
  const store = getStore({ name: "line-monitor", consistency: "strong" });
  if (req.method === "POST") {
    await runMonitor({ store, env: (k: string) => Netlify.env.get(k)?.trim(), force: true });
    const back = new URL(`/edges?token=${encodeURIComponent(token)}&scanned=1`, url);
    return Response.redirect(back.toString(), 303);
  }
  const [edges, state, lastRun, saved, alerts, closest, daily, arbStore] = await Promise.all([
    store.get("edges", { type: "json" }),
    store.get("state", { type: "json" }),
    store.get("lastRun", { type: "json" }),
    loadSettings(store),
    store.get("alerts", { type: "json" }),
    store.get("closest", { type: "json" }),
    store.get("daily", { type: "json" }),
    store.get("arbs", { type: "json" }),
  ]);
  const arbs = flatArbs(arbStore).filter((a: any) => Date.parse(a.start) > Date.now());
  const today = (daily as any)?.[new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" })] || null;
  const env = withSettings((k: string) => Netlify.env.get(k)?.trim(), saved);
  setFlatStakes(env);
  const shortcutBooks = resolveBooks(env("BOOK_SHORTCUTS") || "");
  // in parallel, and a copy up to 15 min old is fine here (the 5-minute run refreshes them): Google never holds the page up
  const [{ open }, { notes }, injuries] = await Promise.all([
    loadOpenBets(store, env, Date.now(), { maxAgeMs: 15 * 60e3 }), loadNotes(store, env, Date.now(), { maxAgeMs: 15 * 60e3 }), loadInjuries(store),
  ]);
  const flagsFor = (h: any) => [...betFlags(h, open), ...noteLines(h, notes).map((text) => ({ level: "note", text })), ...injuryFlags(h, injuries)];
  return new Response(renderEdges({ edges, state, lastRun, now: Date.now(), token, scanned: url.searchParams.has("scanned"), shortcutBooks, flagsFor, alerts: alerts || [], closest, today, arbs }), {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
};

export const config: Config = { path: "/edges" };
