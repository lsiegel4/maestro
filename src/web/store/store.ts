// Global app state. Kept deliberately flat: messages are stored by id with a separate
// ordered id list, so a streaming delta replaces exactly one message object and every
// other message (and the id list) keeps its identity. Components select narrowly.

import { create } from "zustand";
import {
  DEFAULT_EFFORT,
  DEFAULT_MODEL,
  EFFORT_OPTIONS,
  MODEL_OPTIONS,
  type ChatMessage,
  type MessageMeta,
  type MessageStatus,
  type ProviderStatus,
  type ServerMsg,
  type SessionSummary,
} from "../../shared/protocol";
import { normalizePrefs, type LearningPref } from "../../shared/prefs";
import type { CardGroup, CardInfo, ReviewCard, ReviewOutcome, Situation, TalkTurn } from "../../shared/review";
import type { WaitState } from "../../shared/waiting";
import type { ConnState } from "../lib/socket";
import { load } from "../lib/storage";
import type { Settings } from "../lib/suggest";

export type Retry =
  | { t: "send"; sessionId: string; text: string; meta?: MessageMeta }
  | { t: "create"; firstMessage: string; settings: Settings; firstMeta?: MessageMeta };

export interface Notice {
  id: number;
  text: string;
  /** What "Try again" does, when offered. */
  retry?: Retry;
}

export interface Pending {
  text: string;
  meta?: MessageMeta;
}

/** One idea in the review on screen, from asking for its situation to the tutor's verdict. */
export interface Ask {
  situation?: Situation;
  /** What the student answered so far; "" is "I don't remember". */
  tries: string[];
  /** The answer being judged now. */
  sent?: string;
  nudge?: string;
  result?: { outcome: ReviewOutcome; say: string; due?: number; then?: { answer: string; got: boolean } };
  /** This is their first question about the idea, asked again. */
  lookBack?: { day: number; at: number };
  /** Talking a missed idea through; got: they worked it out. */
  talk?: { turns: TalkTurn[]; got: boolean };
  /** The tutor is writing the situation, judging an answer or replying in the talk. */
  waiting: boolean;
  failed?: string;
}

export interface State {
  conn: { state: ConnState; attempts: number; everOpen: boolean };
  /** null until the server reports them. */
  providers: ProviderStatus[] | null;
  checkingProviders: boolean;
  sessions: SessionSummary[];
  sessionsLoaded: boolean;
  currentId: string | null;
  /** session.create was sent; waiting for session.created. */
  creating: { firstMessage: string; settings: Settings; requestId: string; firstMeta?: MessageMeta } | null;
  /** session.open was sent; waiting for session.state. */
  loading: boolean;
  messageIds: string[];
  messages: Record<string, ChatMessage>;
  /** Optimistic student message, shown until the server echoes it. */
  pending: Pending | null;
  status: Record<string, { warm: boolean; busy: boolean; thinking?: boolean; activity?: string }>;
  notice: Notice | null;
  /** Settings for the next new session (start screen). */
  draft: Settings;
  /** Board chosen from a transcript chip; null follows the latest board. */
  boardPin: string | null;
  /** Bumped when a chip asks the board panel to show itself (expands it on narrow screens). */
  boardTick: number;
  skillsOpen: boolean;
  /** A mastery check is being answered: the message box and the board (it may hold hints) are hidden. */
  checking: boolean;
  /** Tools and techniques the student asked to see more of. */
  more: LearningPref[];
  /** Spaced review queue counts (null until the server reports them). */
  review: { due: number; total: number; nextDue: number | null; lookBack: boolean } | null;
  /** The cards of a review sitting in progress (null when not reviewing). */
  reviewCards: ReviewCard[] | null;
  /** The ideas of the review or practice on screen, by card id. */
  asks: Record<string, Ask>;
  /** The Cards screen shows in place of the start screen. */
  cardsOpen: boolean;
  /** Every card, paused and mastered topics (topicKey) and saved groups, for the Cards screen (null until loaded). */
  deck: { cards: CardInfo[]; paused: string[]; mastered: Record<string, number>; groups: CardGroup[] } | null;
  /** A practice round in progress (round tells rounds apart): practice never moves the review schedule. */
  practice: { cards: ReviewCard[]; rest: ReviewCard[]; round: number } | null;
  /** The "While you wait" screen shows in place of the start screen. */
  waitOpen: boolean;
  /** Questions while Claude Code works (null until the server reports them). */
  wait: WaitState | null;
  /** Predictions the student locked in before seeing a board, by board key. */
  predictions: Record<string, string>;
  /** Interface notes for the tutor (a prediction, board settings), sent with the next message. */
  notes: Record<string, string>;
  /** Bumped whenever a tutor reply in the current session finishes. */
  lastDone: { messageId: string; status: MessageStatus; n: number } | null;
}

export const SETTINGS_KEY = "maestro.settings";
export const MORE_KEY = "maestro.more";

function initialDraft(): Settings {
  const saved = load<Partial<Settings>>(SETTINGS_KEY, {});
  const model = MODEL_OPTIONS.some((o) => o.id === saved.model) ? saved.model! : DEFAULT_MODEL;
  const effort = EFFORT_OPTIONS.some((o) => o.id === saved.effort) ? saved.effort! : DEFAULT_EFFORT;
  return { model, effort };
}

export function initialState(): State {
  return {
    conn: { state: "connecting", attempts: 0, everOpen: false },
    providers: null,
    checkingProviders: false,
    sessions: [],
    sessionsLoaded: false,
    currentId: null,
    creating: null,
    loading: false,
    messageIds: [],
    messages: {},
    pending: null,
    status: {},
    notice: null,
    draft: initialDraft(),
    boardPin: null,
    boardTick: 0,
    skillsOpen: false,
    checking: false,
    more: normalizePrefs(load<unknown>(MORE_KEY, [])),
    review: null,
    reviewCards: null,
    asks: {},
    cardsOpen: false,
    deck: null,
    practice: null,
    waitOpen: false,
    wait: null,
    predictions: {},
    notes: {},
    lastDone: null,
  };
}

export const useStore = create<State>()(() => initialState());

// ---------------------------------------------------------------- reducer helpers

const byRecent = (a: SessionSummary, b: SessionSummary) => b.updatedAt - a.updatedAt;

function upsertSession(list: SessionSummary[], s: SessionSummary): SessionSummary[] {
  const i = list.findIndex((x) => x.id === s.id);
  if (i < 0) return [s, ...list].sort(byRecent);
  const next = list.slice();
  next[i] = s;
  return next.sort(byRecent);
}

function sameMeta(a?: MessageMeta, b?: MessageMeta): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.kind === b.kind && a.display === b.display && a.image === b.image && a.ref === b.ref;
}

function sameMessage(a: ChatMessage, b: ChatMessage): boolean {
  return a.text === b.text && a.status === b.status && a.error === b.error && a.role === b.role && sameMeta(a.meta, b.meta);
}

/** Index a message list, reusing existing objects when unchanged (keeps memoized rows on resync). */
function indexMessages(list: ChatMessage[], prev: Record<string, ChatMessage>) {
  const messages: Record<string, ChatMessage> = {};
  const ids: string[] = [];
  for (const m of list) {
    const old = prev[m.id];
    messages[m.id] = old && sameMessage(old, m) ? old : m;
    ids.push(m.id);
  }
  return { ids, messages };
}

let noticeSeq = 0;
export function makeNotice(text: string, retry?: Retry): Notice {
  return { id: ++noticeSeq, text, retry };
}

type Delta = Extract<ServerMsg, { t: "tutor.delta" }>;

/** Apply a batch of deltas in one state update (one object per touched message). */
export function applyDeltas(s: State, deltas: Delta[]): Partial<State> | null {
  const add = new Map<string, string>();
  for (const d of deltas) {
    if (d.sessionId !== s.currentId) continue;
    add.set(d.messageId, (add.get(d.messageId) ?? "") + d.text);
  }
  if (add.size === 0) return null;
  const messages = { ...s.messages };
  let messageIds = s.messageIds;
  for (const [id, text] of add) {
    const m = messages[id];
    if (m) {
      messages[id] = { ...m, text: m.text + text };
    } else {
      // Delta before message.added: create the tutor message so nothing is lost.
      messages[id] = { id, sessionId: s.currentId!, role: "tutor", text, status: "streaming", createdAt: Date.now() };
      messageIds = [...messageIds, id];
    }
  }
  return { messages, messageIds };
}

function nextAsk(a: Ask, msg: Extract<ServerMsg, { t: "review.situation" | "review.nudge" | "review.result" | "review.reply" | "review.failed" }>): Ask {
  switch (msg.t) {
    case "review.situation":
      return { situation: msg.situation, lookBack: msg.lookBack, tries: [], waiting: false };
    case "review.failed":
      return { ...a, sent: undefined, waiting: false, failed: msg.message };
    case "review.reply":
      return { ...a, talk: { turns: [...(a.talk?.turns ?? []), { said: a.sent, reply: msg.say }], got: msg.got }, sent: undefined, waiting: false };
    case "review.nudge":
      return { situation: a.situation, lookBack: a.lookBack, tries: [...a.tries, a.sent ?? ""], nudge: msg.say, waiting: false };
    case "review.result":
      return {
        situation: a.situation,
        lookBack: a.lookBack,
        tries: [...a.tries, a.sent ?? ""],
        nudge: a.nudge,
        result: { outcome: msg.outcome, say: msg.say, due: msg.due, then: msg.then },
        waiting: false,
      };
  }
}

/** Pure: how a server message changes state. Returns null when nothing changes. */
export function reduce(s: State, msg: ServerMsg): Partial<State> | null {
  switch (msg.t) {
    case "providers":
      return { providers: msg.providers, checkingProviders: false };

    case "sessions":
      return { sessions: msg.sessions.slice().sort(byRecent), sessionsLoaded: true };

    case "session.created": {
      const sessions = upsertSession(s.sessions, msg.session);
      // Only the tab that asked adopts the new session (session.created goes to every tab).
      if (!s.creating || msg.requestId !== s.creating.requestId) return { sessions };
      return { sessions, currentId: msg.session.id, creating: null, loading: false, messageIds: [], messages: {}, boardPin: null };
    }

    case "session.state": {
      const sessions = upsertSession(s.sessions, msg.session);
      if (msg.session.id !== s.currentId) return { sessions };
      const { ids, messages } = indexMessages(msg.messages, s.messages);
      const patch: Partial<State> = { sessions, messageIds: ids, messages, loading: false };
      if (s.pending) {
        // After a reconnect: if the server never got the pending message, offer to resend it.
        const lastUser = [...msg.messages].reverse().find((m) => m.role === "user");
        const arrived = lastUser?.text === s.pending.text;
        patch.pending = null;
        if (!arrived) {
          patch.notice = makeNotice("Your last message didn't reach Maestro.", {
            t: "send",
            sessionId: msg.session.id,
            text: s.pending.text,
            meta: s.pending.meta,
          });
        }
      }
      return patch;
    }

    case "session.status":
      return { status: { ...s.status, [msg.sessionId]: { warm: msg.warm, busy: msg.busy, thinking: msg.thinking, activity: msg.activity } } };

    case "message.added": {
      const m = msg.message;
      if (m.sessionId !== s.currentId) return null;
      const exists = m.id in s.messages;
      return {
        messages: { ...s.messages, [m.id]: m },
        messageIds: exists ? s.messageIds : [...s.messageIds, m.id],
        pending: m.role === "user" ? null : s.pending,
      };
    }

    case "message.removed": {
      if (msg.sessionId !== s.currentId || !(msg.messageId in s.messages)) return null;
      const messages = { ...s.messages };
      delete messages[msg.messageId];
      return { messages, messageIds: s.messageIds.filter((id) => id !== msg.messageId) };
    }

    case "tutor.delta":
      return applyDeltas(s, [msg]);

    case "tutor.done": {
      if (msg.sessionId !== s.currentId) return null;
      const m = s.messages[msg.messageId];
      if (!m) return null;
      const next: ChatMessage = { ...m, status: msg.status, error: msg.error ?? m.error };
      return {
        messages: { ...s.messages, [m.id]: next },
        lastDone: { messageId: m.id, status: msg.status, n: (s.lastDone?.n ?? 0) + 1 },
      };
    }

    case "review.status":
      return { review: { due: msg.due, total: msg.total, nextDue: msg.nextDue, lookBack: msg.lookBack } };

    case "review.cards":
      return { reviewCards: msg.cards, asks: {} };

    case "review.situation":
    case "review.nudge":
    case "review.result":
    case "review.reply":
    case "review.failed": {
      const a = s.asks[msg.cardId];
      if (!a) return null; // another tab's review
      return { asks: { ...s.asks, [msg.cardId]: nextAsk(a, msg) } };
    }

    case "wait.state":
      return { wait: msg.wait };

    case "cards.list":
      return { deck: { cards: msg.cards, paused: msg.paused, mastered: msg.mastered, groups: msg.groups } };

    case "folder.result":
    case "voice.preparing":
    case "voice.ready":
    case "voice.text":
    case "voice.end":
      return null; // answered in actions (pickFolder, checkFolder, voiceLink)

    case "error": {
      if (msg.sessionId && msg.sessionId !== s.currentId && !s.creating) return null;
      const patch: Partial<State> = { loading: false, checkingProviders: false };
      let retry: Retry | undefined;
      if (s.creating) {
        retry = { t: "create", ...s.creating };
        patch.creating = null;
        patch.pending = null;
      } else if (s.pending && s.currentId) {
        retry = { t: "send", sessionId: s.currentId, text: s.pending.text, meta: s.pending.meta };
        patch.pending = null;
      }
      patch.notice = makeNotice(msg.message, retry);
      return patch;
    }
  }
}

/** Apply a server message to the store. */
export function dispatch(msg: ServerMsg): void {
  useStore.setState((s) => reduce(s, msg) ?? s);
}
