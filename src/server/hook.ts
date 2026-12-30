// What Maestro's Claude Code plugin (claude-plugin/) sends: one POST per event, from this computer.

import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isAbsolute } from "node:path";
import { maestroHome } from "./config.js";
import { isInside } from "./folders.js";
import { isAllowedHost } from "./security.js";

export const HOOK_PATH = "/claude-code";
const MAX_BODY = 4 * 1024 * 1024;

export interface HookEvent {
  /** stopped: interrupted or failed. ended: the conversation was closed. */
  kind: "prompt" | "done" | "stopped" | "ended";
  /** Claude Code's id for the conversation. */
  session: string;
  cwd: string;
  /** The prompt, or Claude's last message when done. */
  text: string;
  /** Where Claude Code saves the conversation. */
  transcript?: string;
}

const KINDS: Record<string, HookEvent["kind"]> = { UserPromptSubmit: "prompt", Stop: "done", StopFailure: "stopped", Interrupt: "stopped", SessionEnd: "ended" };

export function parseHook(raw: string): HookEvent | undefined {
  let v: Record<string, unknown>;
  try {
    v = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!v || typeof v !== "object") return undefined;
  const kind = KINDS[String(v.hook_event_name)];
  if (!kind || typeof v.session_id !== "string" || typeof v.cwd !== "string" || !isAbsolute(v.cwd)) return undefined;
  // Maestro's own Claude Code processes run in its own folder.
  if (isInside(v.cwd, maestroHome())) return undefined;
  const text = kind === "prompt" ? v.prompt : v.last_assistant_message;
  const transcript = typeof v.transcript_path === "string" ? v.transcript_path : undefined;
  return { kind, session: v.session_id, cwd: v.cwd, text: typeof text === "string" ? text : "", transcript };
}

const TAIL = 512 * 1024;

/** Claude's last message in a saved conversation, for one that began before Maestro was started. */
export function lastMessage(transcript: string | undefined): string {
  if (!transcript?.endsWith(".jsonl")) return "";
  let tail: string;
  try {
    const fd = openSync(transcript, "r");
    try {
      const size = fstatSync(fd).size;
      const buf = Buffer.alloc(Math.min(size, TAIL));
      readSync(fd, buf, 0, buf.length, size - buf.length);
      tail = buf.toString("utf8");
    } finally {
      closeSync(fd);
    }
  } catch {
    return "";
  }
  for (const line of tail.split("\n").reverse()) {
    if (!line.includes('"assistant"')) continue;
    try {
      const d = JSON.parse(line) as { type?: string; isSidechain?: boolean; message?: { content?: { type: string; text?: string }[] } };
      if (d.type !== "assistant" || d.isSidechain) continue;
      const text = (d.message?.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("").trim();
      if (text) return text;
    } catch {
      // The first line of the tail is usually cut off.
    }
  }
  return "";
}

export function createHookHandler(onEvent: (ev: HookEvent) => void) {
  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const end = (status: number) => {
      res.writeHead(status, { "Cache-Control": "no-store" });
      res.end();
    };
    // A website must not be able to start Claude on the student's files: browsers send an Origin with
    // every POST, and can't send JSON to another site without asking first (which is never answered).
    if (!isAllowedHost(req.headers.host) || req.headers.origin || !/^application\/json\b/.test(req.headers["content-type"] ?? "")) return end(403);
    if (req.method !== "POST") return end(405);
    let raw = "";
    for await (const chunk of req.setEncoding("utf8")) {
      raw += chunk;
      if (raw.length > MAX_BODY) return end(413);
    }
    const ev = parseHook(raw);
    end(ev ? 204 : 400);
    if (ev) onEvent(ev);
  };
}
