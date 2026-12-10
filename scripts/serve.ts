// Dev only: serves a built site folder like the container's Caddy does (deploy/Caddyfile). Not for production.
// Files are served as they are; /data/* never falls back (404); any other path that is not a file gets index.html,
// so client routes like /c/4bhif/ work. /whoami is 404 (no login here). No directory listings.
// Usage: node scripts/serve.ts <site-dir> [port] [host]
import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";

const [root = "out/site", port = "8090", host = "0.0.0.0"] = process.argv.slice(2);
const base = normalize(root);
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".map": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".twb": "application/octet-stream",
  ".bin": "application/octet-stream",
};

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

createServer(async (req, res) => {
  let path: string;
  try {
    path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (path === "/whoami") {
    // Answered by the central Caddy in production; there is no login here.
    res.writeHead(404, { "content-type": "text/plain" }).end("not found");
    return;
  }
  let file = normalize(join(base, path));
  if (file !== base && !file.startsWith(base + sep)) {
    res.writeHead(403).end();
    return;
  }
  if (!(await isFile(file)) && (await stat(file).then((s) => s.isDirectory(), () => false))) file = join(file, "index.html");
  if (!(await isFile(file))) {
    if (path === "/data" || path.startsWith("/data/")) {
      res.writeHead(404, { "content-type": "text/plain" }).end("not found");
      return;
    }
    file = join(base, "index.html");
    if (!(await isFile(file))) {
      res.writeHead(404, { "content-type": "text/plain" }).end("not found");
      return;
    }
  }
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-cache" });
  createReadStream(file).pipe(res);
}).listen(Number(port), host, () => console.log(`serving ${base} on http://${host}:${port}/`));
