import { createReadStream, existsSync, statSync } from "node:fs";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig, type Plugin } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, "fixtures", "data");

const types: Record<string, string> = {
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".bin": "application/octet-stream",
  ".twb": "application/octet-stream",
};

/** Dev and preview only: serves /data from fixtures/data and answers /whoami with 404 (no login in dev). */
function fixtureData(): Plugin {
  const handler = (req: { url?: string }, res: any, next: () => void) => {
    const url = (req.url ?? "").split("?")[0];
    if (url === "/whoami") {
      res.statusCode = 404;
      res.end();
      return;
    }
    if (!url.startsWith("/data/")) return next();
    const file = normalize(join(fixtures, decodeURIComponent(url.slice("/data/".length))));
    if (!file.startsWith(fixtures) || !existsSync(file) || !statSync(file).isFile()) {
      res.statusCode = 404;
      res.end("not found");
      return;
    }
    res.setHeader("Content-Type", types[extname(file)] ?? "application/octet-stream");
    createReadStream(file).pipe(res);
  };
  return {
    name: "fixture-data",
    configureServer: (server) => void server.middlewares.use(handler),
    configurePreviewServer: (server) => void server.middlewares.use(handler),
  };
}

export default defineConfig({
  plugins: [svelte(), fixtureData()],
  resolve: { alias: { $model: resolve(here, "../src/model") } },
  server: { fs: { allow: [resolve(here, "..")] }, allowedHosts: true },
  build: { target: "es2022" },
});
