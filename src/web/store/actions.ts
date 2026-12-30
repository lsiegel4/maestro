// User actions and the bridge between the socket and the store.
// Streaming deltas are buffered and applied at most once per animation frame, so a fast
// token stream costs one small render per frame and never competes with typing.

import type { Attachment, ClientMsg, MessageMeta, ServerMsg } from "../../shared/protocol";
import { connection } from "../lib/socket";
import { VOICE_ERRORS, type VoiceLink, type VoiceMsg } from "../lib/speech";
import { load, save } from "../lib/storage";
import type { Settings } from "../lib/suggest";
import { lastMessage } from "./derive";
import { normalizePrefs, type LearningPref } from "../../shared/prefs";
import { REVIEW_BATCH, topicKey, type ReviewCard } from "../../shared/review";
import { applyDeltas, dispatch, makeNotice, MORE_KEY, SETTINGS_KEY, useStore, type Ask, type Pending, type Retry } from "./store";

const LAST_SESSION_KEY = "maestro.lastSession";

type Delta = Extract<ServerMsg, { t: "tutor.delta" }>;
let deltaBuf: Delta[] = [];
let flushQueued = false;

function flushDeltas(): void {
  if (deltaBuf.length === 0) return;
  const batch = deltaBuf;
  deltaBuf = [];
  useStore.setState((s) => applyDeltas(s, batch) ?? s);
}

function queueFlush(): void {
  if (flushQueued) return;
  flushQueued = true;
  const run = () => {
    flushQueued = false;
    flushDeltas();
  };
  if (typeof requestAnimationFrame === "function" && document.visibilityState === "visible") requestAnimationFrame(run);
  else setTimeout(run, 50);
}

let restoredSession = false;

function receive(msg: ServerMsg): void {
  if (msg.t === "folder.result") {
    folderWaiters.get(msg.requestId)?.(msg);
    folderWaiters.delete(msg.requestId);
    return;
  }
  if (msg.t === "voice.preparing" || msg.t === "voice.ready" || msg.t === "voice.text" || msg.t === "voice.end") {
    voiceListeners.get(msg.voiceId)?.(msg);
    return;
  }
  if (msg.t === "tutor.delta") {
    deltaBuf.push(msg);
    queueFlush();
    return;
  }
  // Keep ordering: anything after a delta sees the delta applied first.
  flushDeltas();
  dispatch(msg);

  if (msg.t === "sessions" && !restoredSession) {
    // Reopen the chat the student was in before a reload.
    restoredSession = true;
    const s = useStore.getState();
    const last = load<string | null>(LAST_SESSION_KEY, null);
    if (!s.currentId && !s.creating && last && msg.sessions.some((x) => x.id === last)) openSession(last);
  }
  if (msg.t === "review.cards") prepareIdeas(msg.cards.map((c) => c.id), false);
  if (msg.t === "session.created") rememberSession(useStore.getState().currentId);
  if (msg.t === "tutor.done" && queued) {
    const q = queued;
    queued = null;
    if (q.sessionId === useStore.getState().currentId) sendNow(q.sessionId, q.text, q.meta);
  }
}

function rememberSession(id: string | null): void {
  save(LAST_SESSION_KEY, id ?? undefined);
}

export function startConnection(): void {
  connection.start({
    onMessage: receive,
    onState(state, { attempts }) {
      // A folder answer or voice text can't arrive on a lost connection.
      if (state !== "open") {
        endFolderWaits();
        endVoice();
        loseReviewReplies();
      }
      useStore.setState((s) => {
        const conn = { state, attempts, everOpen: s.conn.everOpen || state === "open" };
        if (state !== "waiting" || !s.creating) return { conn };
        // Lost the connection before the new chat started: offer to try again.
        return {
          conn,
          creating: null,
          pending: null,
          notice: makeNotice("Lost the connection before the chat started.", { t: "create", ...s.creating }),
        };
      });
    },
    onOpen() {
      const s = useStore.getState();
      // The server keeps the student's tool picks in memory: tell it before anything else.
      connection.send({ t: "prefs.set", more: s.more });
      // Resync the open chat (we may have missed deltas while disconnected).
      if (s.currentId) connection.send({ t: "session.open", sessionId: s.currentId });
    },
  });
}

function send(msg: ClientMsg): boolean {
  const ok = connection.send(msg);
  if (!ok) useStore.setState({ notice: makeNotice("Not connected to Maestro right now. It reconnects on its own; try again in a moment.") });
  return ok;
}

// ---------------------------------------------------------------- sessions

export function createSession(firstMessage: string, settings?: Settings, firstMeta?: MessageMeta): boolean {
  const s = useStore.getState();
  const use = settings ?? s.draft;
  const requestId = crypto.randomUUID();
  const ok = send({ t: "session.create", model: use.model, effort: use.effort, firstMessage, firstMeta, requestId });
  if (!ok) return false;
  useStore.setState({
    creating: { firstMessage, settings: use, requestId, firstMeta },
    currentId: null,
    loading: false,
    messageIds: [],
    messages: {},
    pending: { text: firstMessage, meta: firstMeta },
    notice: null,
    boardPin: null,
    notes: {},
  });
  return true;
}

export function openSession(id: string): void {
  const s = useStore.getState();
  if (s.currentId === id && !s.loading) return;
  useStore.setState({
    cardsOpen: false,
    waitOpen: false,
    practice: null,
    currentId: id,
    creating: null,
    loading: true,
    messageIds: [],
    messages: {},
    pending: null,
    notice: null,
    boardPin: null,
    notes: {},
  });
  rememberSession(id);
  connection.send({ t: "session.open", sessionId: id });
}

export function newChat(): void {
  useStore.setState({
    cardsOpen: false,
    waitOpen: false,
    practice: null,
    currentId: null,
    creating: null,
    loading: false,
    messageIds: [],
    messages: {},
    pending: null,
    notice: null,
    boardPin: null,
    notes: {},
  });
  rememberSession(null);
}

export function deleteSession(id: string): void {
  if (!send({ t: "session.delete", sessionId: id })) return;
  useStore.setState((s) => ({ sessions: s.sessions.filter((x) => x.id !== id) }));
  if (useStore.getState().currentId === id) newChat();
}

// ---------------------------------------------------------------- messages

/** A message submitted while the reply is still streaming (e.g. a quiz answered early);
 *  sent as soon as the reply finishes. */
let queued: (Pending & { sessionId: string }) | null = null;

function sendNow(sessionId: string, text: string, meta?: MessageMeta): boolean {
  const msg: ClientMsg = meta ? { t: "message.send", sessionId, text, meta } : { t: "message.send", sessionId, text };
  if (!send(msg)) {
    useStore.setState({ pending: null });
    return false;
  }
  useStore.setState({ pending: { text, meta }, notice: null });
  return true;
}

export function sendMessage(text: string, meta?: MessageMeta): boolean {
  const s = useStore.getState();
  if (!s.currentId || s.pending) return false;
  // Notes the interface collected since the last message (a prediction, board settings) ride along.
  const notes = Object.values(s.notes);
  if (notes.length) meta = { ...meta, notes };
  if (lastMessage(s)?.status === "streaming") {
    queued = { sessionId: s.currentId, text, meta };
    useStore.setState({ pending: { text, meta }, notice: null, notes: {} });
    return true;
  }
  const ok = sendNow(s.currentId, text, meta);
  if (ok && notes.length) useStore.setState({ notes: {} });
  return ok;
}

/** Sends attached PDFs' pages ahead of the message that names them. Null if not connected. */
export function uploadFiles(files: { id: string; name: string; pages: { text: string; image: string }[] }[]): Attachment[] | null {
  for (const f of files) {
    for (let i = 0; i < f.pages.length; i++) {
      const p = f.pages[i]!;
      if (!send({ t: "material.page", materialId: f.id, name: f.name, page: i + 1, pages: f.pages.length, text: p.text, image: p.image })) return null;
    }
  }
  return files.map((f) => ({ id: f.id, name: f.name, pages: f.pages.length }));
}

// ---------------------------------------------------------------- shared folders

export type FolderResult = Extract<ServerMsg, { t: "folder.result" }>;
const folderWaiters = new Map<string, (r: FolderResult | null) => void>();

function endFolderWaits(): void {
  for (const done of folderWaiters.values()) done(null);
  folderWaiters.clear();
}

function askFolder(msg: { t: "folder.pick" } | { t: "folder.check"; path: string }): Promise<FolderResult | null> {
  const requestId = crypto.randomUUID();
  return new Promise((resolve) => {
    folderWaiters.set(requestId, resolve);
    if (!send({ ...msg, requestId })) {
      folderWaiters.delete(requestId);
      resolve(null);
    }
  });
}

/** Opens the system's folder picker on this computer. Null if not connected. */
export const pickFolder = () => askFolder({ t: "folder.pick" });
/** Closes the folder picker the student gave up on; its pickFolder() then answers cancelled. */
export function cancelFolderPick(): void {
  connection.send({ t: "folder.cancel" });
}
/** Checks a folder path the student typed. Null if not connected. */
export const checkFolder = (path: string) => askFolder({ t: "folder.check", path });

// ---------------------------------------------------------------- voice typing

const voiceListeners = new Map<string, (msg: VoiceMsg) => void>();

function endVoice(): void {
  for (const [voiceId, fn] of [...voiceListeners]) fn({ t: "voice.end", voiceId, error: VOICE_ERRORS.offline });
  voiceListeners.clear();
}

/** Voice typing's line to the server (see lib/speech). */
export const voiceLink: VoiceLink = {
  send: (msg) => connection.send(msg),
  subscribe(voiceId, fn) {
    voiceListeners.set(voiceId, fn);
    return () => {
      if (voiceListeners.get(voiceId) === fn) voiceListeners.delete(voiceId);
    };
  },
};

/** Lock in the student's prediction for a board; the tutor hears it with their next message. */
export function predict(boardKey: string, title: string, prediction: string): void {
  const text = prediction.trim();
  if (!text) return;
  useStore.setState((s) => ({
    predictions: { ...s.predictions, [boardKey]: text },
    notes: { ...s.notes, [`predict:${boardKey}`]: `[prediction] Before seeing "${title}", the student predicted: ${text}` },
  }));
}

/** What the student set on an interactive board (sliders, dragged points); replaces the last note for it. */
export function noteBoardState(boardKey: string, title: string, summary: string): void {
  useStore.setState((s) => ({ notes: { ...s.notes, [`board:${boardKey}`]: `[board] On "${title}", the student set: ${summary}` } }));
}

export function interrupt(): void {
  const { currentId } = useStore.getState();
  if (currentId) connection.send({ t: "turn.interrupt", sessionId: currentId });
}

export function retry(r: Retry): void {
  useStore.setState({ notice: null });
  if (r.t === "create") createSession(r.firstMessage, r.settings, r.firstMeta);
  else if (useStore.getState().currentId === r.sessionId) sendMessage(r.text, r.meta);
}

/** Retry a failed tutor reply: the server replaces it by re-running the student's last message. */
export function retryLastTurn(): void {
  const { currentId } = useStore.getState();
  if (currentId) send({ t: "turn.retry", sessionId: currentId });
}

export function dismissNotice(): void {
  useStore.setState({ notice: null });
}

// ---------------------------------------------------------------- settings, providers, board

export function updateSettings(patch: Partial<Settings>): void {
  const s = useStore.getState();
  if (s.currentId) {
    const id = s.currentId;
    useStore.setState({ sessions: s.sessions.map((x) => (x.id === id ? { ...x, ...patch } : x)) });
    send({ t: "session.update", sessionId: id, ...patch });
    // Mid-chat changes apply to this chat only; new chats keep the start-screen default.
    return;
  }
  const draft = { ...s.draft, ...patch };
  useStore.setState({ draft });
  save(SETTINGS_KEY, draft);
}

/** Start Claude Code's own sign-in; Anthropic's page opens in the browser. */
export function signIn(): void {
  send({ t: "provider.login" });
}

export function refreshProviders(): void {
  if (send({ t: "providers.refresh" })) useStore.setState({ checkingProviders: true });
}

export function pinBoard(key: string | null): void {
  useStore.setState({ boardPin: key });
}

/** Show a board in the panel (from a transcript chip). */
export function showBoard(key: string | null): void {
  useStore.setState((s) => ({ boardPin: key, boardTick: s.boardTick + 1 }));
}

export function setSkillsOpen(open: boolean): void {
  useStore.setState({ skillsOpen: open });
}

// ---------------------------------------------------------------- learning picks

/** Star or unstar a tool the student wants to see more of. Applies from their next message. */
export function toggleMore(id: LearningPref): void {
  const cur = useStore.getState().more;
  const more = normalizePrefs(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
  useStore.setState({ more });
  save(MORE_KEY, more);
  connection.send({ t: "prefs.set", more });
}

// ---------------------------------------------------------------- spaced review

/** Due counts change with the clock: ask again whenever the start screen shows. */
export function checkReview(): void {
  connection.send({ t: "review.check" });
}

export function startReview(): void {
  send({ t: "review.start" });
}

/** Have the tutor write new situations for these ideas. */
export function prepareIdeas(cardIds: string[], practice: boolean): void {
  if (!cardIds.length || !send({ t: "review.prepare", cardIds, practice })) return;
  const fresh = Object.fromEntries(cardIds.map((id): [string, Ask] => [id, { tries: [], waiting: true }]));
  useStore.setState((s) => ({ asks: { ...s.asks, ...fresh } }));
}

/** The student's answer to an idea's situation; "" is "I don't remember". */
export function answerIdea(cardId: string, text: string, practice: boolean): void {
  if (!send({ t: "review.answer", cardId, text, practice })) return;
  useStore.setState((s) => {
    const a = s.asks[cardId];
    return a ? { asks: { ...s.asks, [cardId]: { ...a, sent: text, waiting: true, failed: undefined } } } : {};
  });
}

/** Talk a missed idea through; without text, the tutor opens. "" is "I'm not sure". */
export function talkIdea(cardId: string, text?: string): void {
  if (!send({ t: "review.talk", cardId, text })) return;
  useStore.setState((s) => {
    const a = s.asks[cardId];
    return a ? { asks: { ...s.asks, [cardId]: { ...a, sent: text, waiting: true, failed: undefined } } } : {};
  });
}

/** A reply that was on its way can't arrive on a lost connection: offer to try again. */
function loseReviewReplies(): void {
  const { asks } = useStore.getState();
  if (!Object.values(asks).some((a) => a.waiting)) return;
  const lost = (a: Ask): Ask => (a.waiting ? { ...a, sent: undefined, waiting: false, failed: "Lost the connection to Maestro. Try again." } : a);
  useStore.setState({ asks: Object.fromEntries(Object.entries(asks).map(([id, a]) => [id, lost(a)])) });
}

/** The student asks for the mastery check from the skill map. */
export function askMastery(): void {
  setSkillsOpen(false);
  sendMessage("[mastery check] The student asks to take the mastery check now.", { kind: "choice", display: "I'd like to take the mastery check." });
}

export function endReview(): void {
  useStore.setState({ reviewCards: null, asks: {} });
  connection.send({ t: "review.end" });
  checkReview();
}

// ---------------------------------------------------------------- cards screen

export function openCards(): void {
  newChat();
  useStore.setState({ cardsOpen: true, reviewCards: null });
  send({ t: "cards.list" });
}

/** The "While you wait" screen: questions about what Claude Code is working on. */
export function openWait(): void {
  newChat();
  useStore.setState({ waitOpen: true, reviewCards: null });
  send({ t: "wait.open" });
}

export const connectClaudeCode = (on: boolean): boolean => send({ t: "wait.connect", on });
export const askAboutProject = (path: string, on: boolean): boolean => send({ t: "wait.project", path, on });
export const answerWait = (id: string, text: string): boolean => send({ t: "wait.answer", id, text });
export const holdWait = (id: string): boolean => connection.send({ t: "wait.hold", id });
export const stopWait = (id: string): boolean => send({ t: "wait.stop", id });
export const skipWait = (id: string): boolean => send({ t: "wait.skip", id });
export const keepWaitIdea = (id: string): boolean => send({ t: "wait.keep", id });

type Deck = NonNullable<ReturnType<typeof useStore.getState>["deck"]>;

/** Show a change at once; the server then sends the new list to every tab. */
function patchDeck(fn: (d: Deck) => Partial<Deck>): void {
  useStore.setState((s) => (s.deck ? { deck: { ...s.deck, ...fn(s.deck) } } : {}));
}

export function editCard(cardId: string, front: string, back: string): void {
  if (!send({ t: "card.edit", cardId, front, back })) return;
  patchDeck((d) => ({ cards: d.cards.map((c) => (c.id === cardId ? { ...c, front, back } : c)) }));
}

export function deleteCard(cardId: string): void {
  if (!send({ t: "card.delete", cardId })) return;
  patchDeck((d) => ({ cards: d.cards.filter((c) => c.id !== cardId) }));
}

export function pauseTopic(topic: string, paused: boolean): void {
  if (!send({ t: "topic.pause", topic, paused })) return;
  const key = topicKey(topic);
  patchDeck((d) => ({ paused: paused ? [...d.paused, key] : d.paused.filter((k) => k !== key) }));
}

export function saveGroup(name: string, topics: string[]): void {
  send({ t: "group.save", name, topics });
}

export function deleteGroup(groupId: string): void {
  if (!send({ t: "group.delete", groupId })) return;
  patchDeck((d) => ({ groups: d.groups.filter((g) => g.id !== groupId) }));
}

/** Practice in shuffled order, one sitting at a time. */
export function startPractice(cards: ReviewCard[]): void {
  const order = cards.slice();
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  if (!order.length) return;
  const cardsNow = order.slice(0, REVIEW_BATCH);
  useStore.setState((s) => ({ practice: { cards: cardsNow, rest: order.slice(REVIEW_BATCH), round: (s.practice?.round ?? 0) + 1 }, asks: {} }));
  prepareIdeas(cardsNow.map((c) => c.id), true);
}

export function endPractice(): void {
  useStore.setState({ practice: null, asks: {} });
  connection.send({ t: "review.end" });
}
