import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, expect, it } from "vitest";
import { maestroHome } from "./config.js";
import { createHookHandler, parseHook, type HookEvent } from "./hook.js";

let server: Server;
let url: string;
let events: HookEvent[];

beforeEach(async () => {
  events = [];
  const handle = createHookHandler((e) => events.push(e));
  server = createServer((req, res) => void handle(req, res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/claude-code`;
});
afterEach(() => new Promise((r) => server.close(r)));

const body = (o: object = {}) => JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: "s", cwd: "/code/app", prompt: "hi", ...o });
const post = async (data: string, headers: Record<string, string> = { "Content-Type": "application/json" }) => (await fetch(url, { method: "POST", body: data, headers })).status;

it("takes the plugin's events", async () => {
  expect(await post(body())).toBe(204);
  expect(await post(body({ hook_event_name: "Stop", last_assistant_message: "Done." }))).toBe(204);
  expect(events).toEqual([
    { kind: "prompt", session: "s", cwd: "/code/app", text: "hi" },
    { kind: "done", session: "s", cwd: "/code/app", text: "Done." },
  ]);
});

it("refuses anything a website could send", async () => {
  expect(await post(body(), { "Content-Type": "application/json", Origin: "https://evil.example" })).toBe(403);
  expect(await post(body(), { "Content-Type": "application/json", Origin: "null" })).toBe(403);
  expect(await post(body(), { "Content-Type": "text/plain" })).toBe(403);
  expect((await fetch(url, { headers: { "Content-Type": "application/json" } })).status).toBe(405);
  expect(events).toEqual([]);
});

it("ignores events it can't use, and Maestro's own Claude Code", async () => {
  expect(await post("nope")).toBe(400);
  for (const o of [{ hook_event_name: "PreToolUse" }, { cwd: "relative" }, { session_id: 1 }, { cwd: `${maestroHome()}/workspace` }]) expect(parseHook(body(o))).toBeUndefined();
});
