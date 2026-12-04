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
  const board = await loadBoard(store, env);
  return Response.json(board, { headers: { "cache-control": "no-store" } });
};

export const config: Config = { path: "/api/live" };
