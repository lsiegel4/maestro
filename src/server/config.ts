// Paths and constants. Read env at call time so tests can point MAESTRO_HOME at a temp dir.
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const DEFAULT_PORT = 4317;
/** Vite dev server (npm run dev:web). Its origin may open the WebSocket. */
export const VITE_DEV_PORT = 5317;

export function serverPort(): number {
  const raw = process.env.MAESTRO_PORT;
  const n = raw ? Number(raw) : DEFAULT_PORT;
  return Number.isInteger(n) && n >= 0 && n < 65536 ? n : DEFAULT_PORT;
}

export function maestroHome(): string {
  return process.env.MAESTRO_HOME || join(homedir(), ".maestro");
}

/** Empty cwd for the Claude Code child processes, so no project files or CLAUDE.md leak in. */
export function workspaceDir(): string {
  const dir = join(maestroHome(), "workspace");
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Files students attach: <root>/<sessionId>/<file>/ per chat, and <root>/.staging/<id>/ while
 *  pages upload. Outside the workspace, so one chat's tutor can't read another chat's files. */
export function materialsRoot(): string {
  return join(maestroHome(), "materials");
}

export function dbPath(): string {
  mkdirSync(maestroHome(), { recursive: true });
  return join(maestroHome(), "maestro.db");
}
