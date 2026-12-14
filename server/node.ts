// Local server: node server/node.ts  (Node ≥ 23, TypeScript stripped natively, zero dependencies)
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, extname, normalize } from "node:path";
import { handleApi, configure } from "./api.ts";

const keyFile = join(homedir(), ".renfe-google-maps-key");
configure({ GOOGLE_MAPS_API_KEY: process.env.GOOGLE_MAPS_API_KEY ?? (existsSync(keyFile) ? readFileSync(keyFile, "utf8") : undefined) });

const PUBLIC = new URL("../public/", import.meta.url).pathname;
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2" };
const PORT = Number(process.env.PORT ?? 4322);

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
  if (url.pathname.startsWith("/api/")) {
    const r = await handleApi(new Request(url));
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
    return;
  }
  let path = normalize(join(PUBLIC, decodeURIComponent(url.pathname)));
  if (!path.startsWith(PUBLIC)) { res.writeHead(403); res.end(); return; }
  if (path.endsWith("/")) path += "index.html";
  try {
    const body = await readFile(path);
    res.writeHead(200, { "Content-Type": TYPES[extname(path)] ?? "application/octet-stream", "Cache-Control": "no-cache" }); res.end(body);
  } catch {
    const body = await readFile(join(PUBLIC, "index.html")).catch(() => null);
    if (body) { res.writeHead(200, { "Content-Type": TYPES[".html"] }); res.end(body); } else { res.writeHead(404); res.end("Not found"); }
  }
}).listen(PORT, () => console.log(`Enlaza en http://localhost:${PORT}`));
