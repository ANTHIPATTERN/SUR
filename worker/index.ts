// Cloudflare Worker: /api/* runs here, everything else is served from public/ (assets, SPA fallback).
import { handleApi, configure } from "../server/api.ts";

interface Env { ASSETS: { fetch: (r: Request) => Promise<Response> }; GOOGLE_MAPS_API_KEY?: string }

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    configure(env);
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) return handleApi(req);
    return env.ASSETS.fetch(req);
  },
};
