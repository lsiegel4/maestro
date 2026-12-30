// WebSocket protocol between the local Maestro server and the browser UI.
// One socket per browser tab at ws://127.0.0.1:<port>/ws, JSON text frames.

import type { LearningPref } from "./prefs.js";
import type { CardGroup, CardInfo, ReviewCard, ReviewOutcome, Situation } from "./review.js";
import type { WaitState } from "./waiting.js";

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

/** Voice typing audio: what the browser sends and the speech model expects. */
export const VOICE_SAMPLE_RATE = 16_000;
/** Most base64 characters in one voice.audio (a little over a second of audio). */
export const MAX_VOICE_CHUNK = 48_000;

/** A folder on the student's computer (usually a code project) shared with a chat's tutor. */
export interface SharedFolder {
  /** Absolute path, as the server resolved it. */
  path: string;
  name: string;
}

/** Most pages read from one PDF, and most photos on one message. */
export const MAX_PDF_PAGES = 50;
export const MAX_PHOTOS = 4;
/** Most folders shared on one message. */
export const MAX_FOLDERS = 4;

/** Where a looked-up picture is from; the link names its author and license. */
export interface PictureSource {
  name: string;
  url: string;
}

export type MessageKind = "quiz-result" | "exercise-result" | "worked-result" | "teachback-result" | "mastery-result" | "choice" | "sketch";

export interface MessageMeta {
  kind?: MessageKind;
  /** What the student sees in the transcript instead of the raw text sent to the tutor. */
  display?: string;
  /** PNG data URL (student sketch on the board). */
  image?: string;
  /** Photos the student attached: JPEG/PNG/WebP data URLs, already shrunk in the browser. */
  images?: string[];
  /** On a tutor message: `images` are pictures the tutor looked up, and this says where each is from. */
  sources?: PictureSource[];
  /** PDFs the student attached. The tutor reads their pages from the chat's folder. */
  files?: Attachment[];
  /** Folders the student shared with this chat (the tutor may read them, never change them). */
  folders?: SharedFolder[];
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
  /** Open the system's folder picker on this computer (answered with folder.result). */
  | { t: "folder.pick"; requestId: string }
  /** Check a folder path the student typed (answered with folder.result). */
  | { t: "folder.check"; requestId: string; path: string }
  /** Close the folder picker the student gave up on (its folder.pick answers cancelled). */
  | { t: "folder.cancel" }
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
  /** Ask for the ideas due now, one sitting's worth (answered with review.cards). */
  | { t: "review.start" }
  /** Have the tutor write a new situation for each of these ideas (each answered with
   *  review.situation or review.failed). A look-back gets its old question, except in practice. */
  | { t: "review.prepare"; cardIds: string[]; practice: boolean }
  /** The student's answer to an idea's situation; empty text is "I don't remember". Answered with
   *  review.nudge (one more try), review.result or review.failed. practice: the schedule stays put. */
  | { t: "review.answer"; cardId: string; text: string; practice: boolean }
  /** Talk a missed idea through, for as long as the student likes. Without text the tutor opens; "" is
   *  "I'm not sure" (answered with review.reply or review.failed). Never moves the schedule. */
  | { t: "review.talk"; cardId: string; text?: string }
  /** The student left the review. */
  | { t: "review.end" }
  /** Questions while Claude Code works: ask for wait.state (then sent to every tab on each change). */
  | { t: "wait.open" }
  /** Add Maestro's plugin to the student's Claude Code, or take it out. */
  | { t: "wait.connect"; on: boolean }
  /** Whether Maestro may ask about this project. */
  | { t: "wait.project"; path: string; on: boolean }
  /** Empty text is "I'm not sure". */
  | { t: "wait.answer"; id: string; text: string }
  /** The student started typing: keep this question even if a new task begins. */
  | { t: "wait.hold"; id: string }
  /** Leave the talk here; the question stays up until wait.skip takes it away. */
  | { t: "wait.stop"; id: string }
  | { t: "wait.skip"; id: string }
  /** Bring this question's idea back in reviews. */
  | { t: "wait.keep"; id: string }
  /** Ask for every card, paused topics and saved groups (answered with cards.list). */
  | { t: "cards.list" }
  /** Fix a card's wording; its place in the review schedule stays. */
  | { t: "card.edit"; cardId: string; front: string; back: string }
  | { t: "card.delete"; cardId: string }
  /** "Done with this topic": its cards leave the warm-up review but are kept. paused: false brings them back. */
  | { t: "topic.pause"; topic: string; paused: boolean }
  /** Save topics the student picked as a group to practice together. */
  | { t: "group.save"; name: string; topics: string[] }
  | { t: "group.delete"; groupId: string }
  /** Voice typing: get the speech model ready (answered with voice.preparing, then voice.ready). */
  | { t: "voice.start"; voiceId: string }
  /** A piece of the student's speech: 16 kHz mono 16-bit little-endian PCM, base64. */
  | { t: "voice.audio"; voiceId: string; pcm: string }
  /** The mic is off: finish the last words, send the final voice.text, then voice.end. */
  | { t: "voice.stop"; voiceId: string };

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
  /** lookBack: one of the ideas due is a look-back (the student's first question about it, again). */
  | { t: "review.status"; due: number; total: number; nextDue: number | null; lookBack: boolean }
  | { t: "review.cards"; cards: ReviewCard[] }
  /** lookBack: this is the question they first answered at `at`, for the look-back on `day` (7, 30 or 90). */
  | { t: "review.situation"; cardId: string; situation: Situation; lookBack?: { day: number; at: number } }
  | { t: "review.nudge"; cardId: string; say: string }
  /** due: when the idea comes back (not set in practice). then: after a look-back, their first answer
   *  ("" is "I don't remember") and whether it was right. */
  | { t: "review.result"; cardId: string; outcome: ReviewOutcome; say: string; due?: number; then?: { answer: string; got: boolean } }
  /** The tutor couldn't write this idea's situation or judge its answer. */
  | { t: "review.failed"; cardId: string; message: string }
  /** got: they worked it out, and the talk is over. */
  | { t: "review.reply"; cardId: string; say: string; got: boolean }
  | { t: "wait.state"; wait: WaitState }
  /** Every card, oldest first; paused topics (as topicKey); when topics were mastered (topicKey to ms); saved
   *  groups. Sent to every tab after a change. */
  | { t: "cards.list"; cards: CardInfo[]; paused: string[]; mastered: Record<string, number>; groups: CardGroup[] }
  /** The folder the student picked or typed, or why not: cancelled, no picker on this system
   *  (type a path instead), or a problem with the folder. */
  | { t: "folder.result"; requestId: string; folder?: SharedFolder; cancelled?: boolean; noPicker?: boolean; error?: string }
  /** The speech model is downloading (first use only). Bytes. */
  | { t: "voice.preparing"; voiceId: string; done: number; total: number }
  /** The speech model is loaded: start sending audio. */
  | { t: "voice.ready"; voiceId: string }
  /** Everything heard so far in this voice session, including words still being worked out. */
  | { t: "voice.text"; voiceId: string; text: string }
  /** The voice session is over; with a message for the student if it failed. */
  | { t: "voice.end"; voiceId: string; error?: string }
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
