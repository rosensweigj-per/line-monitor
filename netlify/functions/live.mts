import type { Config } from "@netlify/functions";
import { renderLive } from "../../lib/livepage.mjs";

// GET /live?token=RUN_TOKEN -> phone page of open bets with live progress (polls /api/live). Read-only.
export default async (req: Request) => {
  const url = new URL(req.url);
  const token = Netlify.env.get("RUN_TOKEN");
  if (!token || url.searchParams.get("token") !== token) return new Response("Not found", { status: 404 });
  return new Response(renderLive({ token }), {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
};

export const config: Config = { path: "/live" };
