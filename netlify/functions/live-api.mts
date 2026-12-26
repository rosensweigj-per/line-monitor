import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { loadBoard } from "../../lib/live.mjs";
import { loadSettings, withSettings } from "../../lib/settings.mjs";

// GET /api/live?token=RUN_TOKEN -> JSON: open bets from Pending (column V espnLegs) with live ESPN progress per leg.
// Read-only: published Pending CSV (cached 60s) + public ESPN summaries (cached 20s per game). No Odds API calls.
export default async (req: Request) => {
  const url = new URL(req.url);
  const token = Netlify.env.get("RUN_TOKEN");
  if (!token || url.searchParams.get("token") !== token) return new Response("Not found", { status: 404 });
  const store = getStore({ name: "line-monitor", consistency: "strong" });
  const env = withSettings((k: string) => Netlify.env.get(k)?.trim(), await loadSettings(store));
  // The page never waits on Google: background jobs refresh the bet list (live alerts every 2 min in game hours, the
  // monitor every 5 min), so a copy up to 6 min old is used as is. Only an older copy makes the page go to Google.
  const board = await loadBoard(store, env, Date.now(), fetch, { maxBetsAgeMs: 6 * 60e3 });
  return Response.json(board, { headers: { "cache-control": "no-store" } });
};

export const config: Config = { path: "/api/live" };
