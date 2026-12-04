import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { runLiveAlerts } from "../../lib/live.mjs";
import { canPush, push } from "../../lib/run.mjs";
import { loadSettings, withSettings } from "../../lib/settings.mjs";

// Every 2 minutes. Does real work only while a game with open bets is live (a Blobs gate skips the rest).
// Pushover alerts per leg/bet event, toggled on /settings; sent keys kept in Blobs so nothing repeats.
export default async () => {
  const store = getStore({ name: "line-monitor", consistency: "strong" });
  const env = withSettings((k: string) => Netlify.env.get(k)?.trim(), await loadSettings(store));
  if (!canPush(env)) return;
  const summary = await runLiveAlerts({
    store, env,
    siteUrl: env("SITE_URL") || Netlify.env.get("URL") || "",
    push: (title: string, body: string, link: any) => push(env, title, body, false, link),
  });
  console.log(JSON.stringify(summary));
};

export const config: Config = { schedule: "*/2 * * * *" };
