// Local persistence with Node's built-in SQLite (WAL mode). One file at ~/.maestro/maestro.db.
import { createRequire } from "node:module";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import type { ReviewCard } from "../shared/review.js";
import type { ChatMessage, Effort, MessageMeta, MessageStatus, ModelId, ProviderId, SessionSummary } from "../shared/protocol.js";

// node:sqlite prints an ExperimentalWarning when it loads. Hide that one warning only, then
// load the module lazily (a static import would emit before this filter is installed).
const originalEmitWarning = process.emitWarning;
process.emitWarning = function (this: unknown, warning: string | Error, ...rest: unknown[]) {
  const opt = rest[0];
  const type = typeof opt === "string" ? opt : (opt as { type?: string } | undefined)?.type;
  const text = typeof warning === "string" ? warning : warning?.message;
  if (type === "ExperimentalWarning" && /sqlite/i.test(text ?? "")) return;
  return (originalEmitWarning as (...a: unknown[]) => void).call(process, warning, ...rest);
} as typeof process.emitWarning;
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");

export interface SessionRow extends SessionSummary {
  /** UUID of the Claude Code conversation backing this session. */
  claudeSessionId: string;
  /** True once the CLI has stored a transcript for claudeSessionId (spawn with --resume). */
  claudeStarted: boolean;
}

interface RawSession {
  id: string;
  title: string;
  provider: string;
  model: string;
  effort: string;
  claude_session_id: string;
  claude_started: number;
  created_at: number;
  updated_at: number;
}

interface RawMessage {
  id: string;
  session_id: string;
  role: string;
  text: string;
  meta: string | null;
  status: string;
  error: string | null;
  created_at: number;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  effort TEXT NOT NULL,
  claude_session_id TEXT NOT NULL,
  claude_started INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  text TEXT NOT NULL,
  meta TEXT,
  status TEXT NOT NULL,
  error TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_by_session ON messages(session_id, created_at);
CREATE TABLE IF NOT EXISTS cards (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  topic TEXT NOT NULL,
  front TEXT NOT NULL,
  back TEXT NOT NULL,
  state TEXT NOT NULL,
  due INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (session_id, front)
);
CREATE INDEX IF NOT EXISTS cards_by_due ON cards(due);
`;

function toSession(r: RawSession): SessionRow {
  return {
    id: r.id,
    title: r.title,
    provider: r.provider as ProviderId,
    model: r.model as ModelId,
    effort: r.effort as Effort,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    claudeSessionId: r.claude_session_id,
    claudeStarted: r.claude_started === 1,
  };
}

function toMessage(r: RawMessage): ChatMessage {
  const m: ChatMessage = {
    id: r.id,
    sessionId: r.session_id,
    role: r.role as ChatMessage["role"],
    text: r.text,
    status: r.status as MessageStatus,
    createdAt: r.created_at,
  };
  if (r.meta) m.meta = JSON.parse(r.meta) as MessageMeta;
  if (r.error) m.error = r.error;
  return m;
}

export function toSummary(s: SessionRow): SessionSummary {
  const { claudeSessionId: _c, claudeStarted: _s, ...summary } = s;
  return summary;
}

export class Store {
  private db: DatabaseSyncType;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;");
    this.db.exec(SCHEMA);
    // Added after v1: the student's latest review rating (1 = forgot), for the tutor's summary.
    const cardCols = this.db.prepare("PRAGMA table_info(cards)").all() as { name: string }[];
    if (!cardCols.some((c) => c.name === "last_rating")) this.db.exec("ALTER TABLE cards ADD COLUMN last_rating INTEGER");
  }

  close(): void {
    this.db.close();
  }

  createSession(s: SessionRow): void {
    this.db
      .prepare(
        `INSERT INTO sessions (id, title, provider, model, effort, claude_session_id, claude_started, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(s.id, s.title, s.provider, s.model, s.effort, s.claudeSessionId, s.claudeStarted ? 1 : 0, s.createdAt, s.updatedAt);
  }

  getSession(id: string): SessionRow | undefined {
    const r = this.db.prepare("SELECT * FROM sessions WHERE id = ?").get(id) as RawSession | undefined;
    return r ? toSession(r) : undefined;
  }

  listSessions(): SessionRow[] {
    const rows = this.db.prepare("SELECT * FROM sessions ORDER BY updated_at DESC").all() as unknown as RawSession[];
    return rows.map(toSession);
  }

  updateSession(id: string, patch: Partial<Pick<SessionRow, "title" | "model" | "effort" | "claudeStarted" | "updatedAt">>): void {
    const cols: string[] = [];
    const vals: (string | number)[] = [];
    if (patch.title !== undefined) cols.push("title = ?"), vals.push(patch.title);
    if (patch.model !== undefined) cols.push("model = ?"), vals.push(patch.model);
    if (patch.effort !== undefined) cols.push("effort = ?"), vals.push(patch.effort);
    if (patch.claudeStarted !== undefined) cols.push("claude_started = ?"), vals.push(patch.claudeStarted ? 1 : 0);
    if (patch.updatedAt !== undefined) cols.push("updated_at = ?"), vals.push(patch.updatedAt);
    if (cols.length === 0) return;
    this.db.prepare(`UPDATE sessions SET ${cols.join(", ")} WHERE id = ?`).run(...vals, id);
  }

  deleteSession(id: string): void {
    this.db.prepare("DELETE FROM cards WHERE session_id = ?").run(id);
    this.db.prepare("DELETE FROM messages WHERE session_id = ?").run(id);
    this.db.prepare("DELETE FROM sessions WHERE id = ?").run(id);
  }

  /** Inserts or replaces a message (tutor messages are written once the turn settles). */
  saveMessage(m: ChatMessage): void {
    this.db
      .prepare(
        `INSERT INTO messages (id, session_id, role, text, meta, status, error, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET text = excluded.text, meta = excluded.meta, status = excluded.status, error = excluded.error`,
      )
      .run(m.id, m.sessionId, m.role, m.text, m.meta ? JSON.stringify(m.meta) : null, m.status, m.error ?? null, m.createdAt);
  }

  deleteMessage(id: string): void {
    this.db.prepare("DELETE FROM messages WHERE id = ?").run(id);
  }

  // ---- review cards ----

  /** Adds a card unless this chat already has one with the same question. Returns true if added. */
  addCard(c: ReviewCard & { sessionId: string; state: string; due: number; createdAt: number }): boolean {
    const r = this.db
      .prepare(
        `INSERT INTO cards (id, session_id, topic, front, back, state, due, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(session_id, front) DO NOTHING`,
      )
      .run(c.id, c.sessionId, c.topic, c.front, c.back, c.state, c.due, c.createdAt);
    return Number(r.changes) > 0;
  }

  /** Cards due by `now`, most overdue first. */
  dueCards(now: number, limit: number): ReviewCard[] {
    return this.db
      .prepare("SELECT id, topic, front, back FROM cards WHERE due <= ? ORDER BY due LIMIT ?")
      .all(now, limit) as unknown as ReviewCard[];
  }

  cardState(id: string): string | undefined {
    const r = this.db.prepare("SELECT state FROM cards WHERE id = ?").get(id) as { state: string } | undefined;
    return r?.state;
  }

  updateCard(id: string, state: string, due: number, rating?: number): void {
    this.db.prepare("UPDATE cards SET state = ?, due = ?, last_rating = ? WHERE id = ?").run(state, due, rating ?? null, id);
  }

  /** Cards the student marked "Forgot" at their latest review, oldest first. */
  forgottenCards(): { sessionId: string; topic: string; front: string }[] {
    return this.db
      .prepare("SELECT session_id AS sessionId, topic, front FROM cards WHERE last_rating = 1 ORDER BY created_at")
      .all() as unknown as { sessionId: string; topic: string; front: string }[];
  }

  reviewCounts(now: number): { due: number; total: number; nextDue: number | null } {
    const r = this.db
      .prepare("SELECT COUNT(*) AS total, SUM(due <= ?) AS due, MIN(CASE WHEN due > ? THEN due END) AS next FROM cards")
      .get(now, now) as { total: number; due: number | null; next: number | null };
    return { due: Number(r.due ?? 0), total: Number(r.total), nextDue: r.next == null ? null : Number(r.next) };
  }

  userMessageCount(sessionId: string): number {
    const r = this.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE session_id = ? AND role = 'user'").get(sessionId) as { n: number };
    return Number(r.n);
  }

  /** Tutor replies that contain a skill map, oldest first. */
  skillMapTexts(): { sessionId: string; text: string }[] {
    return this.db
      .prepare("SELECT session_id AS sessionId, text FROM messages WHERE role = 'tutor' AND text LIKE '%<skills%' ORDER BY created_at, rowid")
      .all() as unknown as { sessionId: string; text: string }[];
  }

  listMessages(sessionId: string): ChatMessage[] {
    const rows = this.db
      .prepare("SELECT * FROM messages WHERE session_id = ? ORDER BY created_at, rowid")
      .all(sessionId) as unknown as RawMessage[];
    return rows.map(toMessage);
  }
}
