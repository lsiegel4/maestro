import { describe, expect, it } from "vitest";
import { isAllowedHost, isAllowedOrigin } from "./security.js";
import { buildClaudeArgs, childEnv, EFFORT_FLAG } from "./providers/claude-code.js";
import { parseClientMsg } from "./validate.js";
import { makeTitle } from "./service.js";

describe("isAllowedHost (DNS rebinding guard)", () => {
  it("accepts loopback hosts on any port", () => {
    for (const h of ["localhost:4317", "127.0.0.1:4317", "[::1]:4317", "localhost", "LOCALHOST:5317", "127.0.0.1"]) expect(isAllowedHost(h)).toBe(true);
  });
  it("rejects other hosts", () => {
    for (const h of [undefined, "", "evil.com", "evil.com:4317", "localhost.evil.com:4317", "127.0.0.1.nip.io:4317", "192.168.1.5:4317", "0.0.0.0:4317", "localhost:4317@evil.com"]) {
      expect(isAllowedHost(h)).toBe(false);
    }
  });
});

describe("isAllowedOrigin (cross-site WebSocket guard)", () => {
  it("accepts the server's own origin and the Vite dev origin", () => {
    for (const o of ["http://127.0.0.1:4317", "http://localhost:4317", "http://localhost:5317", "http://127.0.0.1:5317"]) expect(isAllowedOrigin(o, 4317)).toBe(true);
  });
  it("rejects missing, foreign, other-port and https/null origins", () => {
    for (const o of [undefined, "", "null", "https://evil.com", "http://evil.com:4317", "http://localhost:3000", "http://127.0.0.1:4318", "https://localhost:4317", "http://localhost:4317.evil.com"]) {
      expect(isAllowedOrigin(o, 4317)).toBe(false);
    }
  });
  it("follows the actual port", () => {
    expect(isAllowedOrigin("http://127.0.0.1:51234", 51234)).toBe(true);
    expect(isAllowedOrigin("http://127.0.0.1:4317", 51234)).toBe(false);
  });
});

describe("Claude command line", () => {
  it("isolates the CLI and maps model/effort/session", () => {
    const args = buildClaudeArgs({ model: "haiku", effort: "off", systemPrompt: "SYS", claudeSessionId: "u-1", resume: false });
    const flag = (name: string) => args[args.indexOf(name) + 1];
    expect(flag("--model")).toBe("haiku");
    expect(flag("--effort")).toBe(EFFORT_FLAG.off);
    expect(flag("--system-prompt")).toBe("SYS");
    expect(flag("--tools")).toBe("");
    expect(flag("--setting-sources")).toBe("");
    expect(flag("--session-id")).toBe("u-1");
    expect(args).toContain("--strict-mcp-config");
    expect(args).toContain("--disable-slash-commands");
    expect(args).not.toContain("--resume");
    const resumed = buildClaudeArgs({ model: "sonnet", effort: "high", systemPrompt: "SYS", claudeSessionId: "u-1", resume: true });
    expect(resumed[resumed.indexOf("--resume") + 1]).toBe("u-1");
    expect(resumed).not.toContain("--session-id");
  });

  it("drops a parent Claude Code session's env but keeps auth and proxy settings", () => {
    const env = childEnv({ PATH: "/bin", HOME: "/h", CLAUDECODE: "1", CLAUDE_EFFORT: "xhigh", CLAUDE_CODE_SESSION_ID: "x", CLAUDE_CODE_MESSAGING_TOKEN: "t", CLAUDE_CODE_ENTRYPOINT: "t3-code", T3CODE_THREAD_ID: "y", CLAUDE_CODE_OAUTH_TOKEN: "keep", HTTPS_PROXY: "keep", CLAUDE_CONFIG_DIR: "keep" });
    expect(env).toEqual({ PATH: "/bin", HOME: "/h", CLAUDE_CODE_OAUTH_TOKEN: "keep", HTTPS_PROXY: "keep", CLAUDE_CONFIG_DIR: "keep", CLAUDE_CODE_DISABLE_ADVISOR_TOOL: "1" });
  });
});

describe("parseClientMsg", () => {
  it("accepts valid messages and whitelists meta", () => {
    const r = parseClientMsg(JSON.stringify({ t: "message.send", sessionId: "s", text: "hi", meta: { kind: "sketch", image: "data:image/png;base64,iVBORw0KGgo=", extra: 1 } }));
    expect(r).toEqual({ ok: true, msg: { t: "message.send", sessionId: "s", text: "hi", meta: { kind: "sketch", image: "data:image/png;base64,iVBORw0KGgo=" } } });
    expect(parseClientMsg('{"t":"hello"}')).toEqual({ ok: true, msg: { t: "hello" } });
    // Tool picks come back in list order without repeats.
    expect(parseClientMsg('{"t":"prefs.set","more":["quiz","board","quiz"]}')).toEqual({ ok: true, msg: { t: "prefs.set", more: ["board", "quiz"] } });
    expect(parseClientMsg('{"t":"prefs.set","more":[]}')).toEqual({ ok: true, msg: { t: "prefs.set", more: [] } });
    // Interface notes ride along in meta; an empty list is dropped.
    const notes = ["[prediction] Before seeing it, the student predicted: it slows down"];
    expect(parseClientMsg(JSON.stringify({ t: "message.send", sessionId: "s", text: "ok", meta: { notes } }))).toEqual({ ok: true, msg: { t: "message.send", sessionId: "s", text: "ok", meta: { notes } } });
    expect(parseClientMsg(JSON.stringify({ t: "message.send", sessionId: "s", text: "ok", meta: { notes: [] } }))).toEqual({ ok: true, msg: { t: "message.send", sessionId: "s", text: "ok", meta: undefined } });
  });
  it("rejects bad input", () => {
    for (const raw of ["nope", "[]", '{"t":"x"}', '{"t":"session.create","model":"gpt"}', '{"t":"session.update","sessionId":"s","effort":"max"}', '{"t":"message.send","sessionId":"s","text":"  "}', '{"t":"message.send","sessionId":"s","text":"x","meta":{"image":"data:image/svg+xml;base64,AAAA"}}', '{"t":"session.open"}', '{"t":"prefs.set","more":["essay"]}', '{"t":"prefs.set","more":"board"}', '{"t":"prefs.set"}', '{"t":"message.send","sessionId":"s","text":"x","meta":{"notes":"one"}}', '{"t":"message.send","sessionId":"s","text":"x","meta":{"notes":[1]}}', JSON.stringify({ t: "message.send", sessionId: "s", text: "x", meta: { notes: Array(9).fill("n") } })]) {
      expect(parseClientMsg(raw).ok).toBe(false);
    }
  });
});

describe("makeTitle", () => {
  it("trims to ~48 chars at a word boundary and strips blocks", () => {
    expect(makeTitle("  Teach me   fractions ")).toBe("Teach me fractions");
    const t = makeTitle("I want to understand how photosynthesis converts light energy into chemical energy");
    expect(t.length).toBeLessThanOrEqual(49);
    expect(t.endsWith("…")).toBe(true);
    expect(t).toBe("I want to understand how photosynthesis converts…");
    expect(makeTitle("<quiz>\nQ: 1+1?\n</quiz>\nRecap")).toBe("Recap");
  });
});

describe("childEnv API key handling", () => {
  it("drops ANTHROPIC_API_KEY only when asked (subscription login present)", () => {
    const base = { ANTHROPIC_API_KEY: "sk-test", PATH: "/bin" };
    expect(childEnv(base, { dropApiKey: true }).ANTHROPIC_API_KEY).toBeUndefined();
    expect(childEnv(base).ANTHROPIC_API_KEY).toBe("sk-test");
    expect(childEnv(base, { dropApiKey: true }).PATH).toBe("/bin");
  });
});
