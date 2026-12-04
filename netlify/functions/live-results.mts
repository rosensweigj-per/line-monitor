import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { feedRows, resultsToCsv, RESULTS_KEY } from "../../lib/results.mjs";

// GET /live/results?token=RUN_TOKEN[&format=csv][&since=YYYY-MM-DD]  (default: last 7 days by ET game date)
// Graded results of tracked bets (lib/results.mjs), for Morning ledger via an IMPORTDATA "Results" tab. Read-only.
// CSV header: betId,sheetRow,gameDate,result,legsWon,legsTotal,legResults,finalStats,gradedAt,confirmed,reason
export default async (req: Request) => {
  const url = new URL(req.url);
  const token = Netlify.env.get("RUN_TOKEN");
  if (!token || url.searchParams.get("token") !== token) return new Response("Not found", { status: 404 });
  const results = await getStore({ name: "line-monitor", consistency: "strong" }).get(RESULTS_KEY, { type: "json" });
  const rows = feedRows(results as any, { since: url.searchParams.get("since") || "" });
  if (url.searchParams.get("format") === "csv") {
    return new Response(resultsToCsv(rows), { headers: { "content-type": "text/csv; charset=utf-8", "cache-control": "no-store" } });
  }
  return Response.json({ generatedAt: new Date().toISOString(), count: rows.length, results: rows }, { headers: { "cache-control": "no-store" } });
};

export const config: Config = { path: "/live/results" };
