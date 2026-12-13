// Static hosting of the built UI (dist/web) with SPA fallback. Hashed assets are immutable;
// everything else revalidates so a rebuilt UI shows up on reload.
import { createReadStream, existsSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, dirname, extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isAllowedHost } from "./security.js";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
};

/** dist/web, whether we run compiled (dist/server) or from source via tsx (src/server). */
export function defaultWebRoot(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return basename(dirname(here)) === "dist" ? resolve(here, "../web") : resolve(here, "../../dist/web");
}

const NOT_BUILT = `Maestro's UI isn't built yet.
In development, open http://localhost:5317 (npm run dev).
Otherwise run: npm run build`;

function send(res: ServerResponse, status: number, body: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...headers });
  res.end(body);
}

export function createStaticHandler(webRoot: string) {
  const root = resolve(webRoot);

  function fileFor(urlPath: string): string | undefined {
    let decoded: string;
    try {
      decoded = decodeURIComponent(urlPath);
    } catch {
      return undefined;
    }
    if (decoded.includes("\0")) return undefined;
    const full = normalize(join(root, decoded));
    if (full !== root && !full.startsWith(root + sep)) return undefined; // traversal
    try {
      return statSync(full).isFile() ? full : undefined;
    } catch {
      return undefined;
    }
  }

  return function handle(req: IncomingMessage, res: ServerResponse): void {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    if (!isAllowedHost(req.headers.host)) return send(res, 403, "Forbidden");
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed", { Allow: "GET, HEAD" });

    const urlPath = (req.url ?? "/").split("?")[0]!.split("#")[0]!;
    const index = join(root, "index.html");
    if (!existsSync(index)) return send(res, 404, NOT_BUILT);

    let file = urlPath === "/" ? index : fileFor(urlPath);
    // SPA fallback: extension-less paths are client routes; missing assets are real 404s.
    if (!file && !extname(urlPath)) file = index;
    if (!file) return send(res, 404, "Not found");

    const immutable = file.startsWith(join(root, "assets") + sep);
    const headers = {
      "Content-Type": MIME[extname(file).toLowerCase()] ?? "application/octet-stream",
      "Content-Length": String(statSync(file).size),
      "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
    };
    res.writeHead(200, headers);
    if (req.method === "HEAD") return void res.end();
    createReadStream(file)
      .on("error", () => res.destroy())
      .pipe(res);
  };
}
