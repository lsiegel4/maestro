import { describe, expect, it } from "vitest";
import { isAllowedHost, isAllowedOrigin } from "./security.js";
import { buildClaudeArgs, childEnv, EFFORT_FLAG, SECRET_FILES } from "./providers/claude-code.js";
import { parseClientMsg } from "./validate.js";
import { MAX_VOICE_CHUNK } from "../shared/protocol.js";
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
    expect(args).not.toContain("--add-dir");
  });

  it("gives a chat with student files or folders read-only tools confined to them, secrets denied", () => {
    const args = buildClaudeArgs({ model: "haiku", effort: "off", systemPrompt: "SYS", claudeSessionId: "u-1", resume: false, readDirs: ["/m/s1", "/Users/me/code/app"] });
    const flag = (name: string) => args[args.indexOf(name) + 1];
    expect(flag("--tools")).toBe("Read,Grep,Glob");
    const at = args.indexOf("--add-dir");
    expect(args.slice(at + 1, at + 3)).toEqual(["/m/s1", "/Users/me/code/app"]);
    expect(flag("--permission-prompts")).toBe("none");
    expect(args).toContain("--restricted");
    expect(flag("--setting-sources")).toBe("");
    // The deny rules follow --disallowedTools up to the next flag.
    const deny = args.indexOf("--disallowedTools");
    const rules = args.slice(deny + 1, args.findIndex((a, i) => i > deny && a.startsWith("--")));
    expect(rules).toEqual(SECRET_FILES);
    for (const r of ["Read(**/.env)", "Read(**/.env.*)", "Read(**/*.pem)", "Read(**/id_rsa*)", "Read(**/.git/**)", "Read(**/.ssh/**)"]) expect(rules).toContain(r);
    // No file tools at all without folders.
    const none = buildClaudeArgs({ model: "haiku", effort: "off", systemPrompt: "SYS", claudeSessionId: "u-1", resume: false, readDirs: [] });
    expect(none[none.indexOf("--tools") + 1]).toBe("");
    expect(none).not.toContain("--disallowedTools");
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

  it("accepts photos, attached PDFs and their pages", () => {
    const jpeg = "data:image/jpeg;base64,/9j/4AAQ";
    const file = { id: "0b6f6a52-2d1e-4b7e-9c1a-3e7d2f9c1a00", name: "notes.pdf", pages: 3 };
    const only = parseClientMsg(JSON.stringify({ t: "message.send", sessionId: "s", text: "", meta: { images: [jpeg], files: [file] } }));
    expect(only).toEqual({ ok: true, msg: { t: "message.send", sessionId: "s", text: "", meta: { images: [jpeg], files: [file] } } });
    const page = { t: "material.page", materialId: file.id, name: "notes.pdf", page: 2, pages: 3, text: "Problem 3", image: jpeg };
    expect(parseClientMsg(JSON.stringify(page))).toEqual({ ok: true, msg: page });
    const create = parseClientMsg(JSON.stringify({ t: "session.create", firstMessage: "", firstMeta: { files: [file] } }));
    expect(create.ok && create.msg.t === "session.create" && create.msg.firstMeta).toEqual({ files: [file] });
  });

  it("rejects bad photos, files and pages", () => {
    const jpeg = "data:image/jpeg;base64,/9j/4AAQ";
    const file = { id: "0b6f6a52-2d1e-4b7e", name: "notes.pdf", pages: 3 };
    const page = { t: "material.page", materialId: file.id, name: "notes.pdf", page: 1, pages: 3, text: "", image: jpeg };
    for (const v of [
      { t: "message.send", sessionId: "s", text: "x", meta: { images: ["data:image/gif;base64,R0lG"] } },
      { t: "message.send", sessionId: "s", text: "x", meta: { images: Array(5).fill(jpeg) } },
      { t: "message.send", sessionId: "s", text: "x", meta: { files: [{ ...file, id: "../../etc" }] } },
      { t: "message.send", sessionId: "s", text: "x", meta: { files: [{ ...file, pages: 51 }] } },
      { t: "message.send", sessionId: "s", text: "x", meta: { files: [{ ...file, name: " " }] } },
      { ...page, materialId: "../../x/abcdefgh" },
      { ...page, page: 4 },
      { ...page, image: "data:image/png;base64,iVBORw0KGgo=" },
      { ...page, pages: 0 },
    ]) {
      expect(parseClientMsg(JSON.stringify(v)).ok).toBe(false);
    }
  });

  it("accepts shared folders and folder requests, rejecting bad ones", () => {
    const folder = { path: "/Users/me/code/app", name: "app" };
    const only = parseClientMsg(JSON.stringify({ t: "message.send", sessionId: "s", text: "", meta: { folders: [{ ...folder, extra: 1 }] } }));
    expect(only).toEqual({ ok: true, msg: { t: "message.send", sessionId: "s", text: "", meta: { folders: [folder] } } });
    expect(parseClientMsg('{"t":"folder.pick","requestId":"r1"}')).toEqual({ ok: true, msg: { t: "folder.pick", requestId: "r1" } });
    expect(parseClientMsg('{"t":"folder.cancel"}')).toEqual({ ok: true, msg: { t: "folder.cancel" } });
    expect(parseClientMsg('{"t":"folder.check","requestId":"r1","path":"~/code"}')).toEqual({ ok: true, msg: { t: "folder.check", requestId: "r1", path: "~/code" } });
    for (const v of [
      { t: "message.send", sessionId: "s", text: "x", meta: { folders: Array(5).fill(folder) } },
      { t: "message.send", sessionId: "s", text: "x", meta: { folders: [{ ...folder, path: " " }] } },
      { t: "message.send", sessionId: "s", text: "x", meta: { folders: [{ ...folder, path: "x".repeat(1025) }] } },
      { t: "message.send", sessionId: "s", text: "x", meta: { folders: [{ path: folder.path }] } },
      { t: "folder.pick" },
      { t: "folder.check", requestId: "r1" },
    ]) {
      expect(parseClientMsg(JSON.stringify(v)).ok).toBe(false);
    }
  });
});

describe("voice typing messages", () => {
  it("accepts start, audio and stop", () => {
    expect(parseClientMsg('{"t":"voice.start","voiceId":"v1"}')).toEqual({ ok: true, msg: { t: "voice.start", voiceId: "v1" } });
    expect(parseClientMsg('{"t":"voice.stop","voiceId":"v1","x":1}')).toEqual({ ok: true, msg: { t: "voice.stop", voiceId: "v1" } });
    expect(parseClientMsg('{"t":"voice.audio","voiceId":"v1","pcm":"AQD+/w=="}')).toEqual({ ok: true, msg: { t: "voice.audio", voiceId: "v1", pcm: "AQD+/w==" } });
  });

  it("rejects missing ids, non-base64 audio and oversized pieces", () => {
    for (const v of [
      { t: "voice.start" },
      { t: "voice.stop", voiceId: "" },
      { t: "voice.audio", voiceId: "v1" },
      { t: "voice.audio", voiceId: "v1", pcm: "not base64!" },
      { t: "voice.audio", voiceId: "v1", pcm: "A".repeat(MAX_VOICE_CHUNK + 4) },
      { t: "voice.audio", voiceId: "x".repeat(101), pcm: "AQA=" },
    ]) {
      expect(parseClientMsg(JSON.stringify(v)).ok).toBe(false);
    }
  });
});

describe("cards screen messages", () => {
  const ok = (v: object) => parseClientMsg(JSON.stringify(v));
  it("accepts list, edit, delete, pause and groups, trimming text and repeated topics", () => {
    expect(ok({ t: "cards.list" })).toEqual({ ok: true, msg: { t: "cards.list" } });
    expect(ok({ t: "card.edit", cardId: "c1", front: " Why? ", back: "Because." })).toEqual({ ok: true, msg: { t: "card.edit", cardId: "c1", front: "Why?", back: "Because." } });
    expect(ok({ t: "card.delete", cardId: "c1" })).toEqual({ ok: true, msg: { t: "card.delete", cardId: "c1" } });
    expect(ok({ t: "topic.pause", topic: "Recursion", paused: true })).toEqual({ ok: true, msg: { t: "topic.pause", topic: "Recursion", paused: true } });
    expect(ok({ t: "group.save", name: " Exam 1 ", topics: ["Recursion", " recursion", "Big-O"] })).toEqual({ ok: true, msg: { t: "group.save", name: "Exam 1", topics: ["Recursion", "Big-O"] } });
    expect(ok({ t: "group.delete", groupId: "g1" })).toEqual({ ok: true, msg: { t: "group.delete", groupId: "g1" } });
  });

  it("rejects blank or oversized text, bad flags and empty groups", () => {
    for (const v of [
      { t: "card.edit", cardId: "c1", front: "  ", back: "A" },
      { t: "card.edit", cardId: "c1", front: "Q", back: "A".repeat(501) },
      { t: "card.edit", front: "Q", back: "A" },
      { t: "card.delete", cardId: "" },
      { t: "topic.pause", topic: "Recursion", paused: "yes" },
      { t: "topic.pause", topic: "", paused: true },
      { t: "group.save", name: "G", topics: [] },
      { t: "group.save", name: "", topics: ["A"] },
      { t: "group.save", name: "G", topics: ["A", 3] },
      { t: "group.save", name: "G", topics: Array.from({ length: 51 }, (_, i) => `T${i}`) },
      { t: "group.delete" },
    ]) {
      expect(ok(v).ok).toBe(false);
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

describe("review messages", () => {
  const parse = (m: unknown) => parseClientMsg(JSON.stringify(m));
  it("takes one sitting of cards and an answer that may be empty", () => {
    expect(parse({ t: "review.prepare", cardIds: ["a", "b", "a"], practice: false })).toEqual({ ok: true, msg: { t: "review.prepare", cardIds: ["a", "b"], practice: false } });
    expect(parse({ t: "review.prepare", cardIds: ["a"] }).ok).toBe(false);
    expect(parse({ t: "review.prepare", cardIds: [], practice: false }).ok).toBe(false);
    expect(parse({ t: "review.prepare", cardIds: ["a", "b", "c", "d"], practice: false }).ok).toBe(false);
    expect(parse({ t: "review.answer", cardId: "a", text: "", practice: false }).ok).toBe(true);
    expect(parse({ t: "review.answer", cardId: "a", text: "x" }).ok).toBe(false);
    expect(parse({ t: "review.answer", cardId: "a", text: "x".repeat(4001), practice: true }).ok).toBe(false);
  });
});
