import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { runGrader } from "../../lib/results.mjs";
import { loadSettings, withSettings } from "../../lib/settings.mjs";

// Every 10 minutes, 13:00-08:59 UTC (= 8 AM-3:59 AM ET in winter, 9 AM-4:59 AM in summer; covers 9 AM-3 AM ET).
// Grades open bets whose games are all final and re-grades for 2h (ESPN stat corrections), page closed or not.
// Only fetches games that are live, about to start, or inside that 2h window. Writes Blobs only, never the sheet.
export default async () => {
  const store = getStore({ name: "line-monitor", consistency: "strong" });
  const env = withSettings((k: string) => Netlify.env.get(k)?.trim(), await loadSettings(store));
  console.log(JSON.stringify(await runGrader({ store, env })));
};

export const config: Config = { schedule: "*/10 0-8,13-23 * * *" };
