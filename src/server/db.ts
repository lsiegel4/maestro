// Local persistence with Node's built-in SQLite (WAL mode). One file at ~/.maestro/maestro.db.
import { createRequire } from "node:module";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import type { FirstReview } from "./look-back.js";
import { topicKey, type CardGroup, type CardInfo, type ReviewCard, type ReviewOutcome, type Situation } from "../shared/review.js";
import type { WaitOutcome, WaitProject } from "../shared/waiting.js";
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

/** One time an idea came back: what the student was asked and what they typed. */
export interface ReviewRow {
  id: string;
  cardId: string;
  at: number;
  situation: Situation;
  /** What a right answer must say. */
  needs: string;
  /** Their tries, first one first; "" is "I don't remember". */
  answers: string[];
  nudge?: string;
  /** Unset when they left before finishing. */
  outcome?: ReviewOutcome;
  practice: boolean;
  /** Set on a look-back: 7, 30 or 90. */
  lookBack?: number;
}

/** A question asked while Claude Code worked in the project at `path`. */
export interface SavedWaitQuestion {
  id: string;
  path: string;
  at: number;
  question: string;
  needs: string;
  idea: string;
  answers: string[];
  outcome?: WaitOutcome;
  after?: string;
}

/** Cards outlive the chat that made it: deleting the chat only clears session_id. */
const cardsTable = (name: string) => `CREATE TABLE IF NOT EXISTS ${name} (
  id TEXT PRIMARY KEY,
  session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  topic TEXT NOT NULL,
  front TEXT NOT NULL,
  back TEXT NOT NULL,
  state TEXT NOT NULL,
  due INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  last_rating INTEGER,
  UNIQUE (session_id, front)
);`;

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
${cardsTable("cards")}
CREATE INDEX IF NOT EXISTS cards_by_due ON cards(due);
-- Every review the student answered: the situation (JSON) and their own words (JSON array). Kept so a
-- situation never repeats, and to show students later how they used to think.
CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  at INTEGER NOT NULL,
  situation TEXT NOT NULL,
  answers TEXT NOT NULL,
  nudge TEXT,
  outcome TEXT,
  practice INTEGER NOT NULL,
  needs TEXT,
  look_back INTEGER
);
CREATE INDEX IF NOT EXISTS reviews_by_card ON reviews(card_id, at);
-- Topics the student is done with (topicKey): their cards stay but leave the warm-up review.
CREATE TABLE IF NOT EXISTS paused_topics (
  topic TEXT PRIMARY KEY,
  paused_at INTEGER NOT NULL
);
-- Topics whose mastery check the student passed (topicKey), and when.
CREATE TABLE IF NOT EXISTS mastered_topics (
  topic TEXT PRIMARY KEY,
  mastered_at INTEGER NOT NULL
);
-- Projects Claude Code was used in, and whether Maestro may read them to ask questions (allowed = 1).
CREATE TABLE IF NOT EXISTS wait_projects (
  path TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  allowed INTEGER NOT NULL,
  added_at INTEGER NOT NULL
);
-- Questions asked while Claude Code worked, so none repeats; answers is a JSON array.
CREATE TABLE IF NOT EXISTS wait_questions (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  at INTEGER NOT NULL,
  question TEXT NOT NULL,
  needs TEXT NOT NULL,
  idea TEXT NOT NULL,
  answers TEXT NOT NULL,
  outcome TEXT,
  after TEXT
);
-- Topics saved to practice together; topics is a JSON array of names.
CREATE TABLE IF NOT EXISTS card_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  topics TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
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
    // Added with look-backs: what a right answer needs, and which look-back a review was.
    const reviewCols = this.db.prepare("PRAGMA table_info(reviews)").all() as { name: string }[];
    if (!reviewCols.some((c) => c.name === "look_back")) this.db.exec("ALTER TABLE reviews ADD COLUMN needs TEXT; ALTER TABLE reviews ADD COLUMN look_back INTEGER;");
    // Before cards outlived their chat, deleting a chat deleted its cards (ON DELETE CASCADE).
    const keys = this.db.prepare("PRAGMA foreign_key_list(cards)").all() as { on_delete: string }[];
    if (keys.some((k) => k.on_delete === "CASCADE")) this.rebuildCards();
  }

  /** SQLite can't change a foreign key in place: copy the cards into a table with the new one. */
  private rebuildCards(): void {
    this.db.exec("PRAGMA foreign_keys = OFF");
    try {
      this.db.exec("BEGIN");
      this.db.exec(cardsTable("cards_new"));
      this.db.exec(
        `INSERT INTO cards_new (id, session_id, topic, front, back, state, due, created_at, last_rating)
         SELECT id, session_id, topic, front, back, state, due, created_at, last_rating FROM cards`,
      );
      this.db.exec("DROP TABLE cards");
      this.db.exec("ALTER TABLE cards_new RENAME TO cards");
      this.db.exec("CREATE INDEX IF NOT EXISTS cards_by_due ON cards(due)");
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    } finally {
      this.db.exec("PRAGMA foreign_keys = ON");
    }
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

  /** Deletes the chat and its messages; its cards stay (see cardsTable). */
  deleteSession(id: string): void {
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
  /** sessionId is null for an idea that didn't come from a chat. */
  addCard(c: ReviewCard & { sessionId: string | null; state: string; due: number; createdAt: number }): boolean {
    const r = this.db
      .prepare(
        `INSERT INTO cards (id, session_id, topic, front, back, state, due, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(session_id, front) DO NOTHING`,
      )
      .run(c.id, c.sessionId, c.topic, c.front, c.back, c.state, c.due, c.createdAt);
    return Number(r.changes) > 0;
  }

  /** Cards due by `now`, most overdue first, leaving out paused topics. */
  dueCards(now: number, limit: number): ReviewCard[] {
    const paused = this.pausedSet();
    const rows = this.db.prepare("SELECT id, topic, front, back FROM cards WHERE due <= ? ORDER BY due").all(now) as unknown as ReviewCard[];
    return rows.filter((c) => !paused.has(topicKey(c.topic))).slice(0, limit);
  }

  reviewCard(id: string): ReviewCard | undefined {
    return this.db.prepare("SELECT id, topic, front, back FROM cards WHERE id = ?").get(id) as unknown as ReviewCard | undefined;
  }

  /** Written after each try, so a first answer is kept even if they leave halfway. */
  saveReview(r: ReviewRow): void {
    if (!this.reviewCard(r.cardId)) return; // deleted in another tab meanwhile
    this.db
      .prepare(
        `INSERT INTO reviews (id, card_id, at, situation, answers, nudge, outcome, practice, needs, look_back) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET answers = excluded.answers, nudge = excluded.nudge, outcome = excluded.outcome`,
      )
      .run(r.id, r.cardId, r.at, JSON.stringify(r.situation), JSON.stringify(r.answers), r.nudge ?? null, r.outcome ?? null, r.practice ? 1 : 0, r.needs, r.lookBack ?? null);
  }

  isDue(cardId: string, now: number): boolean {
    return !!this.db.prepare("SELECT 1 FROM cards WHERE id = ? AND due <= ?").get(cardId, now);
  }

  /** What the student was asked about this card before, latest first. */
  usedSituations(cardId: string, limit: number): string[] {
    const rows = this.db.prepare("SELECT situation FROM reviews WHERE card_id = ? AND look_back IS NULL ORDER BY at DESC, rowid DESC LIMIT ?").all(cardId, limit) as { situation: string }[];
    return rows.map((r) => (JSON.parse(r.situation) as Situation).text);
  }

  /** Each idea's first review (not practice), for look-backs. Paused topics are left out. */
  firstReviews(): FirstReview[] {
    const paused = this.pausedSet();
    // SQLite takes the other columns from the row that has the smallest `at`.
    const rows = this.db
      .prepare(
        `SELECT r.card_id, MIN(r.at) AS at, r.situation, r.needs, r.answers, r.outcome, c.topic,
           (SELECT MAX(look_back) FROM reviews l WHERE l.card_id = r.card_id AND l.look_back IS NOT NULL AND l.outcome IS NOT NULL) AS last_day,
           (SELECT MAX(at) FROM reviews l WHERE l.card_id = r.card_id AND l.look_back IS NOT NULL AND l.outcome IS NOT NULL) AS last_at
         FROM reviews r JOIN cards c ON c.id = r.card_id
         WHERE r.practice = 0 AND r.look_back IS NULL GROUP BY r.card_id`,
      )
      .all() as { card_id: string; at: number; situation: string; needs: string | null; answers: string; outcome: ReviewOutcome | null; topic: string; last_day: number | null; last_at: number | null }[];
    return rows
      .filter((r) => !paused.has(topicKey(r.topic)))
      .map((r) => ({
        cardId: r.card_id,
        at: r.at,
        situation: JSON.parse(r.situation) as Situation,
        needs: r.needs ?? undefined,
        answer: (JSON.parse(r.answers) as string[])[0] ?? "",
        outcome: r.outcome ?? undefined,
        lastDay: r.last_day ?? undefined,
        lastAt: r.last_at ?? undefined,
      }));
  }

  cardState(id: string): string | undefined {
    const r = this.db.prepare("SELECT state FROM cards WHERE id = ?").get(id) as { state: string } | undefined;
    return r?.state;
  }

  updateCard(id: string, state: string, due: number, rating?: number): void {
    this.db.prepare("UPDATE cards SET state = ?, due = ?, last_rating = ? WHERE id = ?").run(state, due, rating ?? null, id);
  }

  /** Cards the student didn't remember or got wrong at their latest review, oldest first (not paused topics). */
  forgottenCards(): { sessionId: string | null; topic: string; front: string }[] {
    const paused = this.pausedSet();
    const rows = this.db
      .prepare("SELECT session_id AS sessionId, topic, front FROM cards WHERE last_rating = 1 ORDER BY created_at")
      .all() as unknown as { sessionId: string | null; topic: string; front: string }[];
    return rows.filter((c) => !paused.has(topicKey(c.topic)));
  }

  /** The warm-up queue: paused topics don't count. */
  reviewCounts(now: number): { due: number; total: number; nextDue: number | null } {
    const paused = this.pausedSet();
    const rows = this.db.prepare("SELECT topic, due FROM cards").all() as { topic: string; due: number }[];
    let due = 0;
    let total = 0;
    let nextDue: number | null = null;
    for (const r of rows) {
      if (paused.has(topicKey(r.topic))) continue;
      total++;
      if (r.due <= now) due++;
      else if (nextDue === null || r.due < nextDue) nextDue = r.due;
    }
    return { due, total, nextDue };
  }

  /** Every card for the Cards screen, oldest first. */
  allCards(): CardInfo[] {
    const rows = this.db
      .prepare("SELECT id, topic, front, back, due, last_rating FROM cards ORDER BY created_at, rowid")
      .all() as { id: string; topic: string; front: string; back: string; due: number; last_rating: number | null }[];
    return rows.map((r) => ({ id: r.id, topic: r.topic, front: r.front, back: r.back, due: r.due, forgot: r.last_rating === 1 }));
  }

  /** New wording; the schedule stays. False if the chat already has a card with that question. */
  editCard(id: string, front: string, back: string): boolean {
    try {
      this.db.prepare("UPDATE cards SET front = ?, back = ? WHERE id = ?").run(front, back, id);
      return true;
    } catch {
      return false;
    }
  }

  deleteCard(id: string): void {
    this.db.prepare("DELETE FROM cards WHERE id = ?").run(id);
  }

  /** Paused topics, as topicKey. */
  pausedTopics(): string[] {
    return (this.db.prepare("SELECT topic FROM paused_topics ORDER BY paused_at").all() as { topic: string }[]).map((r) => r.topic);
  }

  private pausedSet(): Set<string> {
    return new Set(this.pausedTopics());
  }

  setTopicPaused(topic: string, paused: boolean, now: number): void {
    if (paused) this.db.prepare("INSERT OR IGNORE INTO paused_topics (topic, paused_at) VALUES (?, ?)").run(topicKey(topic), now);
    else this.db.prepare("DELETE FROM paused_topics WHERE topic = ?").run(topicKey(topic));
  }

  /** The student passed the topic's mastery check. Its cards stay in review. Cards may carry a
   *  slightly different topic name than the check: a chat with only one card topic means that one. */
  setTopicMastered(topic: string, sessionId: string, now: number): void {
    const own = (this.db.prepare("SELECT DISTINCT topic FROM cards WHERE session_id = ?").all(sessionId) as { topic: string }[]).map((r) => topicKey(r.topic));
    const names = new Set(own);
    const key = !names.has(topicKey(topic)) && names.size === 1 ? own[0]! : topicKey(topic);
    this.db.prepare("INSERT OR REPLACE INTO mastered_topics (topic, mastered_at) VALUES (?, ?)").run(key, now);
  }

  masteredTopics(): Record<string, number> {
    const rows = this.db.prepare("SELECT topic, mastered_at AS at FROM mastered_topics").all() as { topic: string; at: number }[];
    return Object.fromEntries(rows.map((r) => [r.topic, r.at]));
  }

  groups(): CardGroup[] {
    const rows = this.db.prepare("SELECT id, name, topics FROM card_groups ORDER BY created_at, rowid").all() as { id: string; name: string; topics: string }[];
    return rows.map((r) => ({ id: r.id, name: r.name, topics: JSON.parse(r.topics) as string[] }));
  }

  saveGroup(g: CardGroup & { createdAt: number }): void {
    this.db.prepare("INSERT INTO card_groups (id, name, topics, created_at) VALUES (?, ?, ?, ?)").run(g.id, g.name, JSON.stringify(g.topics), g.createdAt);
  }

  deleteGroup(id: string): void {
    this.db.prepare("DELETE FROM card_groups WHERE id = ?").run(id);
  }

  waitProjects(): WaitProject[] {
    const rows = this.db.prepare("SELECT path, name, allowed FROM wait_projects ORDER BY added_at").all() as { path: string; name: string; allowed: number }[];
    return rows.map((r) => ({ path: r.path, name: r.name, on: r.allowed === 1 }));
  }

  saveWaitProject(p: WaitProject): void {
    this.db
      .prepare("INSERT INTO wait_projects (path, name, allowed, added_at) VALUES (?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET allowed = excluded.allowed")
      .run(p.path, p.name, p.on ? 1 : 0, Date.now());
  }

  saveWaitQuestion(q: SavedWaitQuestion): void {
    this.db
      .prepare(
        `INSERT INTO wait_questions (id, path, at, question, needs, idea, answers, outcome, after) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET answers = excluded.answers, outcome = excluded.outcome, after = excluded.after`,
      )
      .run(q.id, q.path, q.at, q.question, q.needs, q.idea, JSON.stringify(q.answers), q.outcome ?? null, q.after ?? null);
  }

  /** The latest questions asked in a project. */
  waitAsked(path: string, limit: number): string[] {
    const rows = this.db.prepare("SELECT question FROM wait_questions WHERE path = ? ORDER BY at DESC, rowid DESC LIMIT ?").all(path, limit) as { question: string }[];
    return rows.map((r) => r.question);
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
