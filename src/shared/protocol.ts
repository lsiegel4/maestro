// WebSocket protocol between the local Maestro server and the browser UI.
// One socket per browser tab at ws://127.0.0.1:<port>/ws, JSON text frames.

import type { LearningPref } from "./prefs.js";
import type { ReviewCard, ReviewRating } from "./review.js";

export type ProviderId = "claude-code";
export type ModelId = "haiku" | "sonnet" | "opus";
export type Effort = "off" | "low" | "medium" | "high";

export interface ModelOption {
  id: ModelId;
  label: string;
  /** One short line shown in the picker, e.g. "Fastest replies". */
  note: string;
}

export interface ProviderStatus {
  id: ProviderId;
  label: string;
  installed: boolean;
  loggedIn: boolean;
  version?: string;
  /** e.g. "pro", "max". Absent when unknown. */
  plan?: string;
  /** Human-readable next step when not usable, e.g. how to install or log in. */
  problem?: string;
  /** "subscription" (Claude plan login) or "api-key" (ANTHROPIC_API_KEY, billed per token). */
  billing?: "subscription" | "api-key";
  /** A sign-in started from Maestro is waiting for the user to finish in their browser. */
  signingIn?: boolean;
  /** Anthropic's sign-in page for the pending sign-in, in case the browser didn't open. */
  signInUrl?: string;
  models: ModelOption[];
}

export interface SessionSummary {
  id: string;
  title: string;
  provider: ProviderId;
  model: ModelId;
  effort: Effort;
  createdAt: number;
  updatedAt: number;
}

/** A PDF the student added to a chat. Its pages are uploaded first, one material.page each. */
export interface Attachment {
  id: string;
  name: string;
  pages: number;
}

/** Most pages read from one PDF, and most photos on one message. */
export const MAX_PDF_PAGES = 50;
export const MAX_PHOTOS = 4;

export type MessageKind = "quiz-result" | "exercise-result" | "worked-result" | "teachback-result" | "choice" | "sketch";

export interface MessageMeta {
  kind?: MessageKind;
  /** What the student sees in the transcript instead of the raw text sent to the tutor. */
  display?: string;
  /** PNG data URL (student sketch on the board). */
  image?: string;
  /** Photos the student attached: JPEG/PNG/WebP data URLs, already shrunk in the browser. */
  images?: string[];
  /** PDFs the student attached. The tutor reads their pages from the chat's folder. */
  files?: Attachment[];
  /** For block results: "<tutorMessageId>:<blockIndex>" of the block answered. */
  ref?: string;
  /** Interface notes for the tutor only (a prediction, what the student set on the board).
   *  Sent along with the text, never shown in the transcript. */
  notes?: string[];
}

export type MessageStatus = "streaming" | "done" | "error" | "interrupted";

export interface ChatMessage {
  id: string;
  sessionId: string;
  role: "user" | "tutor";
  /** Raw text. For tutor messages this includes teaching blocks (docs/teaching-blocks.md). */
  text: string;
  meta?: MessageMeta;
  status: MessageStatus;
  error?: string;
  createdAt: number;
}

export interface TurnTiming {
  /** ms from send to first visible token. */
  ttftMs?: number;
  totalMs?: number;
}

// ---- client -> server ----
export type ClientMsg =
  | { t: "hello" }
  | { t: "providers.refresh" }
  /** Start Claude Code's own sign-in (opens Anthropic's page in the browser). */
  | { t: "provider.login" }
  | { t: "session.create"; model?: ModelId; effort?: Effort; firstMessage?: string; firstMeta?: MessageMeta; /** Echoed in session.created so the requesting tab can tell its session apart. */ requestId?: string }
  | { t: "session.open"; sessionId: string }
  | { t: "session.update"; sessionId: string; model?: ModelId; effort?: Effort; title?: string }
  | { t: "session.delete"; sessionId: string }
  | { t: "message.send"; sessionId: string; text: string; meta?: MessageMeta }
  /** One page of an attached PDF (sent before the message that names it in meta.files).
   *  text: the page's text layer; image: a JPEG data URL of the rendered page. */
  | { t: "material.page"; materialId: string; name: string; page: number; pages: number; text: string; image: string }
  | { t: "turn.interrupt"; sessionId: string }
  /** Re-run the last student message after a failed or interrupted reply (replaces that reply). */
  | { t: "turn.retry"; sessionId: string }
  /** Tools and techniques the student wants to see more of (a tilt, not a filter). Sent on connect and on change. */
  | { t: "prefs.set"; more: LearningPref[] }
  /** Ask for review.status (due counts change with the clock, not only with events). */
  | { t: "review.check" }
  /** Ask for the cards due now (answered with review.cards). */
  | { t: "review.start" }
  | { t: "review.grade"; cardId: string; rating: ReviewRating };

// ---- server -> client ----
export type ServerMsg =
  | { t: "providers"; providers: ProviderStatus[] }
  | { t: "sessions"; sessions: SessionSummary[] }
  | { t: "session.created"; session: SessionSummary; requestId?: string }
  | { t: "session.state"; session: SessionSummary; messages: ChatMessage[] }
  | { t: "session.status"; sessionId: string; warm: boolean; busy: boolean; /** The model is reasoning (hidden) before its first visible word. */ thinking?: boolean; /** What the tutor is reading, e.g. "Reading notes.pdf, page 4". */ activity?: string }
  | { t: "message.added"; message: ChatMessage }
  | { t: "message.removed"; sessionId: string; messageId: string }
  | { t: "tutor.delta"; sessionId: string; messageId: string; text: string }
  | { t: "tutor.done"; sessionId: string; messageId: string; status: MessageStatus; error?: string; timing?: TurnTiming }
  | { t: "review.status"; due: number; total: number; nextDue: number | null }
  | { t: "review.cards"; cards: ReviewCard[] }
  | { t: "error"; message: string; sessionId?: string };

export const DEFAULT_TITLE = "New session";
export const DEFAULT_MODEL: ModelId = "sonnet";
export const DEFAULT_EFFORT: Effort = "off";

export const MODEL_OPTIONS: ModelOption[] = [
  { id: "haiku", label: "Haiku", note: "Fastest. Good for drills and vocab." },
  { id: "sonnet", label: "Sonnet", note: "Recommended. Fast with strong reasoning." },
  { id: "opus", label: "Opus", note: "Slower. For hard proofs and tricky code." },
];

export const EFFORT_OPTIONS: { id: Effort; label: string; note: string }[] = [
  { id: "off", label: "Instant", note: "Least thinking. Replies usually start within a second." },
  { id: "low", label: "Light", note: "A little thinking before hard questions." },
  { id: "medium", label: "Careful", note: "Thinks first. Better for multi-step math." },
  { id: "high", label: "Deep", note: "Slowest. Hard proofs, debugging." },
];
