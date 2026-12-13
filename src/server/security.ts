// Request guards. The server drives the user's Claude account, so only the Maestro UI
// itself may talk to it: loopback Host only (blocks DNS rebinding) and, for WebSockets,
// an Origin that is this server or the Vite dev server (blocks other websites).
import { VITE_DEV_PORT } from "./config.js";

const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Splits a Host header ("localhost:4317", "[::1]:4317") into hostname and port. */
function splitHost(host: string): { hostname: string; port?: string } | null {
  const m = /^(\[[0-9a-fA-F:.]+\]|[^:[\]]+)(?::(\d{1,5}))?$/.exec(host.trim());
  if (!m) return null;
  return { hostname: m[1]!.toLowerCase(), port: m[2] };
}

/** True when the Host header names a loopback address (any port: the Vite proxy keeps its own Host). */
export function isAllowedHost(host: string | undefined): boolean {
  if (!host) return false;
  const parts = splitHost(host);
  return !!parts && LOOPBACK_HOSTNAMES.has(parts.hostname);
}

export function allowedOrigins(serverPort: number): Set<string> {
  const out = new Set<string>();
  for (const port of [serverPort, VITE_DEV_PORT]) {
    for (const h of LOOPBACK_HOSTNAMES) out.add(`http://${h}:${port}`);
  }
  return out;
}

/** True when a WebSocket upgrade's Origin is the Maestro UI (served here or by Vite in dev). */
export function isAllowedOrigin(origin: string | undefined, serverPort: number): boolean {
  if (!origin) return false;
  return allowedOrigins(serverPort).has(origin.toLowerCase());
}
