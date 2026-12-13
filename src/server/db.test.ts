import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { dbPath } from "./config.js";
import { Store, toSummary, type SessionRow } from "./db.js";

let home: string;
let store: Store;
const prevHome = process.env.MAESTRO_HOME;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "maestro-test-"));
  process.env.MAESTRO_HOME = home;
  store = new Store(dbPath());
});

afterEach(() => {
  store.close();
  rmSync(home, { recursive: true, force: true });
  if (prevHome === undefined) delete process.env.MAESTRO_HOME;
  else process.env.MAESTRO_HOME = prevHome;
});

const session = (id: string, updatedAt: number): SessionRow => ({
  id, title: "New session", provider: "claude-code", model: "haiku", effort: "off",
  createdAt: 1000, updatedAt, claudeSessionId: `claude-${id}`, claudeStarted: false,
});

describe("Store", () => {
  it("uses MAESTRO_HOME and WAL mode", () => {
    expect(dbPath()).toBe(join(home, "maestro.db"));
    const raw = (store as unknown as { db: { prepare(s: string): { get(): unknown } } }).db.prepare("PRAGMA journal_mode").get();
    expect(raw).toMatchObject({ journal_mode: "wal" });
  });

  it("round-trips sessions and messages", () => {
    store.createSession(session("a", 2000));
    store.createSession(session("b", 3000));
    expect(store.listSessions().map((s) => s.id)).toEqual(["b", "a"]);

    store.updateSession("a", { title: "Fractions", model: "sonnet", effort: "medium", claudeStarted: true, updatedAt: 4000 });
    const a = store.getSession("a")!;
    expect(a).toMatchObject({ title: "Fractions", model: "sonnet", effort: "medium", claudeStarted: true, updatedAt: 4000, claudeSessionId: "claude-a" });
    expect(toSummary(a)).not.toHaveProperty("claudeSessionId");
    expect(store.listSessions()[0]!.id).toBe("a");

    store.saveMessage({ id: "m1", sessionId: "a", role: "user", text: "hi", status: "done", createdAt: 5000, meta: { kind: "sketch", image: "data:image/png;base64,AAAA", display: "my sketch" } });
    store.saveMessage({ id: "m2", sessionId: "a", role: "tutor", text: "partial", status: "interrupted", createdAt: 5000 });
    store.saveMessage({ id: "m3", sessionId: "a", role: "tutor", text: "", status: "error", error: "Not signed in", createdAt: 6000 });
    // Upsert: a later save of the same id updates it.
    store.saveMessage({ id: "m2", sessionId: "a", role: "tutor", text: "partial text", status: "interrupted", createdAt: 5000 });

    const msgs = store.listMessages("a");
    expect(msgs.map((m) => m.id)).toEqual(["m1", "m2", "m3"]);
    expect(msgs[0]).toEqual({ id: "m1", sessionId: "a", role: "user", text: "hi", status: "done", createdAt: 5000, meta: { kind: "sketch", image: "data:image/png;base64,AAAA", display: "my sketch" } });
    expect(msgs[1]).toEqual({ id: "m2", sessionId: "a", role: "tutor", text: "partial text", status: "interrupted", createdAt: 5000 });
    expect(msgs[2]!.error).toBe("Not signed in");

    store.deleteSession("a");
    expect(store.getSession("a")).toBeUndefined();
    expect(store.listMessages("a")).toEqual([]);
    expect(store.listSessions().map((s) => s.id)).toEqual(["b"]);
  });

  it("persists across reopen", () => {
    store.createSession(session("c", 1));
    store.close();
    store = new Store(dbPath());
    expect(store.getSession("c")?.claudeSessionId).toBe("claude-c");
  });
});
