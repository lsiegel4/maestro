// Sessions, turns and the pool of warm Claude Code processes. Transport-agnostic: the
// WebSocket layer hands in parsed ClientMsgs and a broadcast function.
import { randomUUID } from "node:crypto";
import { parseSegments, plainText } from "../shared/blocks.js";
import { selectVerdicts } from "../shared/mastery.js";
import { parseRememberCards, REVIEW_BATCH, type ReviewCard } from "../shared/review.js";
import {
  DEFAULT_EFFORT,
  DEFAULT_MODEL,
  DEFAULT_TITLE,
  type ChatMessage,
  type ClientMsg,
  type MessageMeta,
  type MessageStatus,
  type ProviderStatus,
  type ServerMsg,
  type SharedFolder,
} from "../shared/protocol.js";
import { Store, toSummary, type SessionRow } from "./db.js";
import type { LearningPref } from "../shared/prefs.js";
import { preferenceNote, TUTOR_SYSTEM_PROMPT } from "./tutor-prompt.js";
import { Waiting } from "./waiting.js";
import { installPlugin, pluginInstalled, removePlugin } from "./claude-plugin.js";
import type { HookEvent } from "./hook.js";
import type { WaitState } from "../shared/waiting.js";
import { newCardState } from "./review.js";
import { ReviewTutor } from "./review-tutor.js";
import { pickLookBack } from "./look-back.js";
import { collectHistory, historyNote } from "./history.js";
import { photoNote } from "../shared/photos.js";
import { findPicture, PICTURE_TOOL } from "./pictures.js";
import { PHOTO_DATA_URL, PNG_DATA_URL } from "./validate.js";
import { cancelFolderPick, checkFolder, describeFolderToolUse, folderNote, pickFolder, readableDirs, shareFolders, sharedFolders } from "./folders.js";
import { speechEngine } from "./speech-model.js";
import { VoiceHub } from "./voice.js";
import { attachMaterial, describeToolUse, materialNote, removeChatMaterials, savePage, type ChatMaterial } from "./materials.js";
import { childEnv, detectClaudeCode, INSTALL_HINT, startLogin, type ClaudeDetection, type LoginHandle } from "./providers/claude-code.js";
import { ClaudeProcess, type ClaudeProcessOptions, type ExitInfo, type UserContent } from "./providers/claude-process.js";
import { CRASH_MESSAGE, describeFailure, NOT_LOGGED_IN_MESSAGE, type FailureInfo, type StreamEvent, type TurnUsage } from "./providers/claude-stream.js";

export { DEFAULT_TITLE };
export const BUSY_MESSAGE = "The tutor is still answering. Wait or press Stop.";
const MAX_WARM = 3;
const IDLE_MS = 10 * 60_000;
const INTERRUPT_GRACE_MS = 3000;
const TITLE_MAX = 48;
/** Picture lookups per reply: a wrong one may be tried again, but not forever. */
const MAX_LOOKUPS = 3;

/** First line of plain text, cut at a word boundary near 48 chars. */
export function makeTitle(text: string): string {
  const flat = plainText(text).replace(/\s+/g, " ").trim();
  if (flat.length <= TITLE_MAX) return flat;
  const cut = flat.slice(0, TITLE_MAX + 1);
  const space = cut.lastIndexOf(" ");
  return (space > TITLE_MAX / 2 ? cut.slice(0, space) : flat.slice(0, TITLE_MAX)).replace(/[\s,.;:!?-]+$/, "") + "…";
}

interface Turn {
  proc: ClaudeProcess;
  tutor: ChatMessage;
  content: UserContent;
  sentAt: number;
  firstTokenAt?: number;
  sawInit: boolean;
  interruptRequested: boolean;
  interruptTimer?: NodeJS.Timeout;
  failure: FailureInfo;
  retried: boolean;
  usage?: TurnUsage;
  /** The model is reasoning before its first visible text. */
  thinking?: boolean;
  /** What the tutor is reading right now (shown to the student). */
  activity?: string;
  /** A tool ran since the last text: the next text starts a new paragraph. */
  afterTool?: boolean;
  /** Pictures looked up in this reply. */
  lookups?: number;
  /** Text received but not yet broadcast (deltas arriving in the same tick are coalesced). */
  pending: string;
  flushQueued: boolean;
}

interface Runtime {
  proc?: ClaudeProcess;
  turn?: Turn;
  lastUsed: number;
}

export interface ServiceOptions {
  store: Store;
  workspace: string;
  broadcast: (msg: ServerMsg) => void;
  log?: (line: string) => void;
  systemPrompt?: string;
}

type Reply = (msg: ServerMsg) => void;

export class MaestroService {
  private store: Store;
  private runtimes = new Map<string, Runtime>();
  /** The student's tool picks (from the browser), and per chat the picks it was last told about. */
  private more: LearningPref[] = [];
  private moreSent = new Map<string, string>();
  /** A started, unused process with a fresh Claude session id, adopted by the next new session
   *  with the same model/effort so the opening message skips process startup (~1s). */
  private spare?: { proc: ClaudeProcess; claudeSessionId: string; owner: { id: string | null } };
  private detection?: Promise<ClaudeDetection>;
  private bin?: string;
  private sweeper: NodeJS.Timeout;
  private env = childEnv(process.env, { dropApiKey: true });
  /** A Claude Code sign-in started from the UI, waiting for the user's browser. */
  private signIn?: LoginHandle;
  private signInFailed = false;
  private log: (line: string) => void;
  private systemPrompt: string;
  private voice: VoiceHub;
  private reviews: ReviewTutor;
  private waiting: Waiting;
  /** Maestro's plugin in the student's Claude Code. */
  private plugin: Pick<WaitState, "connected" | "connecting" | "problem"> = { connected: null, connecting: false };
  private unplugged = false;
  /** Where Claude Code reaches the picture tool ("http://127.0.0.1:4317/mcp/"), once the server listens. */
  toolBase?: string;
  /** Each tutor process's secret key for the tool, and the chat it works for (null: a spare). */
  private toolKeys = new Map<string, { id: string | null }>();

  constructor(private opts: ServiceOptions) {
    this.store = opts.store;
    this.log = opts.log ?? ((l) => console.log(l));
    this.systemPrompt = opts.systemPrompt ?? TUTOR_SYSTEM_PROMPT;
    this.voice = new VoiceHub(speechEngine, this.log);
    this.reviews = new ReviewTutor(this.store, (o) => this.startSideProcess(o), this.opts.broadcast, this.log);
    this.waiting = new Waiting(this.store, (o) => this.startSideProcess(o), () => this.waitChanged(), this.log);
    this.sweeper = setInterval(() => this.sweepIdle(), 60_000);
    this.sweeper.unref();
    void this.detect();
  }

  // ---- providers ----

  detect(force = false): Promise<ClaudeDetection> {
    if (force || !this.detection) {
      this.detection = detectClaudeCode(this.opts.workspace)
        .catch((err): ClaudeDetection => ({
          status: { id: "claude-code", label: "Claude Code", installed: false, loggedIn: false, models: [], problem: `Couldn't check Claude Code: ${String(err?.message ?? err)}` },
          env: this.env,
        }))
        .then((d) => {
          this.bin = d.bin;
          this.env = d.env;
          return d;
        });
    }
    return this.detection;
  }

  async providers(force = false): Promise<ProviderStatus[]> {
    const status = { ...(await this.detect(force)).status };
    if (this.signIn) {
      status.signingIn = true;
      if (this.signIn.url) status.signInUrl = this.signIn.url;
    } else if (this.signInFailed && !status.loggedIn && status.installed) {
      status.problem = "Sign-in didn't finish. Try again, or run `claude auth login` in a terminal and press Check again.";
    }
    return [status];
  }

  private async broadcastProviders(force = false): Promise<void> {
    this.opts.broadcast({ t: "providers", providers: await this.providers(force) });
  }

  /** Run Claude Code's own sign-in; the page in the user's browser is Anthropic's. */
  private async startSignIn(): Promise<void> {
    if (this.signIn) return;
    const det = await this.detect(true);
    if (!det.bin || det.status.loggedIn || this.signIn) return this.broadcastProviders();
    this.signInFailed = false;
    const run = startLogin(det.bin, this.opts.workspace, det.env, () => void this.broadcastProviders());
    this.signIn = run;
    this.log("[maestro] sign-in started: waiting for the browser");
    await this.broadcastProviders();
    const { code } = await run.done;
    if (this.signIn === run) this.signIn = undefined;
    const after = await this.detect(true);
    this.signInFailed = !after.status.loggedIn;
    this.log(`[maestro] sign-in ${after.status.loggedIn ? "finished" : `did not finish (exit ${code})`}`);
    await this.broadcastProviders();
    if (after.status.loggedIn) void this.ensureSpare();
  }

  // ---- dispatch ----

  async handle(msg: ClientMsg, reply: Reply): Promise<void> {
    switch (msg.t) {
      case "hello":
        reply({ t: "providers", providers: await this.providers() });
        reply({ t: "sessions", sessions: this.summaries() });
        reply(this.reviewStatus());
        reply({ t: "wait.state", wait: this.waitState() });
        void this.ensureSpare();
        return;
      case "providers.refresh":
        await this.broadcastProviders(true);
        return;
      case "provider.login":
        return this.startSignIn();
      case "session.create":
        return this.createSession(msg, reply);
      case "session.open":
        return this.openSession(msg.sessionId, reply);
      case "session.update":
        return this.updateSession(msg, reply);
      case "session.delete":
        return this.deleteSession(msg.sessionId);
      case "message.send":
        return this.sendMessage(msg.sessionId, msg.text, msg.meta, reply);
      case "material.page":
        try {
          savePage(msg.materialId, msg.name, msg.page, msg.pages, msg.text, msg.image);
        } catch (err) {
          this.log(`[maestro] couldn't save a page of an attached file: ${String((err as Error)?.message ?? err)}`);
          reply({ t: "error", message: `Couldn't save ${msg.name}. Try attaching it again.` });
        }
        return;
      case "folder.pick": {
        const picked = await pickFolder();
        if (!("path" in picked)) return reply({ t: "folder.result", requestId: msg.requestId, ...picked });
        return reply({ t: "folder.result", requestId: msg.requestId, ...checkFolder(picked.path) });
      }
      case "folder.check":
        return reply({ t: "folder.result", requestId: msg.requestId, ...checkFolder(msg.path) });
      case "folder.cancel":
        return cancelFolderPick();
      case "voice.start":
        return this.voice.start(msg.voiceId, reply);
      case "voice.audio":
        return this.voice.audio(msg.voiceId, msg.pcm);
      case "voice.stop":
        return this.voice.stop(msg.voiceId);
      case "turn.interrupt":
        return this.interrupt(msg.sessionId);
      case "turn.retry":
        return this.retryTurn(msg.sessionId, reply);
      case "prefs.set":
        this.more = msg.more;
        return;
      case "review.check":
        return reply(this.reviewStatus());
      case "review.start":
        return reply({ t: "review.cards", cards: this.nextSitting() });
      case "review.prepare":
        return this.reviews.prepare(msg.cardIds, msg.practice);
      case "review.answer":
        await this.reviews.answer(msg.cardId, msg.text, msg.practice);
        return this.opts.broadcast(this.reviewStatus());
      case "review.talk":
        return this.reviews.talk(msg.cardId, msg.text);
      case "review.end":
        return this.reviews.end();
      case "wait.open":
        reply({ t: "wait.state", wait: this.waitState() });
        return this.checkPlugin();
      case "wait.connect":
        return this.connectPlugin(msg.on);
      case "wait.project":
        return this.waiting.setProject(msg.path, msg.on);
      case "wait.answer":
        return this.waiting.answer(msg.id, msg.text);
      case "wait.hold":
        return this.waiting.hold(msg.id);
      case "wait.stop":
        return this.waiting.stop(msg.id);
      case "wait.skip":
        return this.waiting.skip(msg.id);
      case "wait.keep":
        this.waiting.keep(msg.id);
        return this.cardsChanged();
      case "cards.list":
        return reply(this.cardsList());
      case "card.edit":
        this.store.editCard(msg.cardId, msg.front, msg.back);
        this.reviews.forget(msg.cardId);
        return this.cardsChanged();
      case "card.delete":
        this.store.deleteCard(msg.cardId);
        return this.cardsChanged();
      case "topic.pause":
        this.store.setTopicPaused(msg.topic, msg.paused, Date.now());
        return this.cardsChanged();
      case "group.save":
        this.store.saveGroup({ id: randomUUID(), name: msg.name, topics: msg.topics, createdAt: Date.now() });
        return this.cardsChanged();
      case "group.delete":
        this.store.deleteGroup(msg.groupId);
        return this.cardsChanged();
    }
  }

  private summaries() {
    return this.store.listSessions().map(toSummary);
  }

  private broadcastSessions(): void {
    this.opts.broadcast({ t: "sessions", sessions: this.summaries() });
  }

  private runtime(sessionId: string): Runtime {
    let rt = this.runtimes.get(sessionId);
    if (!rt) this.runtimes.set(sessionId, (rt = { lastUsed: Date.now() }));
    return rt;
  }

  private emitStatus(sessionId: string): void {
    const rt = this.runtimes.get(sessionId);
    this.opts.broadcast({ t: "session.status", sessionId, warm: !!rt?.proc?.alive, busy: !!rt?.turn, thinking: rt?.turn?.thinking, activity: rt?.turn?.activity });
  }

  // ---- sessions ----

  private async createSession(msg: Extract<ClientMsg, { t: "session.create" }>, reply: Reply): Promise<void> {
    const now = Date.now();
    const first = msg.firstMessage?.trim() ?? "";
    const firstMeta = msg.firstMeta;
    const hasFirst = !!(first || firstMeta?.images?.length || firstMeta?.files?.length || firstMeta?.folders?.length);
    const model = msg.model ?? DEFAULT_MODEL;
    const effort = msg.effort ?? DEFAULT_EFFORT;
    // The spare has no file tools; a chat that starts with a PDF or a folder needs a process that does.
    const spare = firstMeta?.files?.length || firstMeta?.folders?.length ? undefined : this.takeSpare(model, effort);
    const row: SessionRow = {
      id: randomUUID(),
      title: hasFirst ? makeTitle(first || firstMeta?.files?.[0]?.name || firstMeta?.folders?.[0]?.name || "") || DEFAULT_TITLE : DEFAULT_TITLE,
      provider: "claude-code",
      model,
      effort,
      createdAt: now,
      updatedAt: now,
      claudeSessionId: spare?.claudeSessionId ?? randomUUID(),
      claudeStarted: false,
    };
    this.store.createSession(row);
    if (spare) {
      spare.owner.id = row.id;
      this.evictFor(row.id);
      this.runtime(row.id).proc = spare.proc;
    }
    void this.ensureSpare(model, effort);
    this.opts.broadcast({ t: "session.created", session: toSummary(row), requestId: msg.requestId });
    this.broadcastSessions();
    // With a first message the tab gets it as message.added. An empty snapshot sent before the
    // message is saved would look to the browser like the message never arrived.
    if (hasFirst) return this.sendMessage(row.id, first, firstMeta, reply);
    reply({ t: "session.state", session: toSummary(row), messages: [] });
    await this.prewarm(row.id);
  }

  private async openSession(sessionId: string, reply: Reply): Promise<void> {
    const row = this.store.getSession(sessionId);
    if (!row) return reply({ t: "error", message: "That session no longer exists.", sessionId });
    const messages = this.store.listMessages(sessionId);
    const turn = this.runtimes.get(sessionId)?.turn;
    if (turn && !messages.some((m) => m.id === turn.tutor.id)) {
      // Text still queued for the next delta broadcast is left out so it isn't shown twice.
      messages.push({ ...turn.tutor, text: turn.tutor.text.slice(0, turn.tutor.text.length - turn.pending.length) });
    }
    reply({ t: "session.state", session: toSummary(row), messages });
    const rt = this.runtimes.get(sessionId);
    reply({ t: "session.status", sessionId, warm: !!rt?.proc?.alive, busy: !!rt?.turn, thinking: rt?.turn?.thinking, activity: rt?.turn?.activity });
    await this.prewarm(sessionId);
  }

  private updateSession(msg: Extract<ClientMsg, { t: "session.update" }>, reply: Reply): void {
    const row = this.store.getSession(msg.sessionId);
    if (!row) return reply({ t: "error", message: "That session no longer exists.", sessionId: msg.sessionId });
    const title = msg.title?.replace(/\s+/g, " ").trim();
    const patch = {
      title: title || undefined,
      model: msg.model && msg.model !== row.model ? msg.model : undefined,
      effort: msg.effort && msg.effort !== row.effort ? msg.effort : undefined,
    };
    this.store.updateSession(row.id, patch);
    this.broadcastSessions();
    // New model/effort needs a new process (--resume keeps the conversation). If a turn is
    // running, finishTurn() applies it afterwards.
    const rt = this.runtimes.get(row.id);
    if ((patch.model || patch.effort) && rt?.proc?.alive && !rt.turn) this.ensureProcess(this.store.getSession(row.id)!);
  }

  private deleteSession(sessionId: string): void {
    const rt = this.runtimes.get(sessionId);
    if (rt) {
      if (rt.turn) clearTimeout(rt.turn.interruptTimer);
      rt.turn = undefined;
      void rt.proc?.kill();
      this.runtimes.delete(sessionId);
    }
    this.moreSent.delete(sessionId);
    this.store.deleteSession(sessionId);
    removeChatMaterials(sessionId);
    this.broadcastSessions();
    this.opts.broadcast(this.reviewStatus());
  }

  private reviewStatus(): ServerMsg {
    const now = Date.now();
    const counts = this.store.reviewCounts(now);
    const back = pickLookBack(this.store.firstReviews(), now);
    // A look-back may come before the idea itself is due.
    if (back && !this.store.isDue(back.cardId, now)) counts.due++;
    return { t: "review.status", ...counts, lookBack: !!back };
  }

  /** The next few ideas to review; a look-back takes the last spot. */
  private nextSitting(): ReviewCard[] {
    const now = Date.now();
    const back = pickLookBack(this.store.firstReviews(), now);
    this.reviews.setLookBack(back);
    const due = this.store.dueCards(now, REVIEW_BATCH);
    const card = back && this.store.reviewCard(back.cardId);
    return card ? [...due.filter((c) => c.id !== card.id).slice(0, REVIEW_BATCH - 1), card] : due;
  }

  private cardsList(): ServerMsg {
    return { t: "cards.list", cards: this.store.allCards(), paused: this.store.pausedTopics(), mastered: this.store.masteredTopics(), groups: this.store.groups() };
  }

  // ---- questions while Claude Code works ----

  onHook(ev: HookEvent): void {
    // Claude Code windows that were open when the student disconnected still have the plugin.
    if (this.unplugged) return;
    this.plugin = { ...this.plugin, connected: true };
    this.waiting.onHook(ev);
  }

  private waitState(): WaitState {
    return { ...this.plugin, ...this.waiting.state() };
  }

  private waitChanged(): void {
    this.opts.broadcast({ t: "wait.state", wait: this.waitState() });
  }

  private async checkPlugin(): Promise<void> {
    const { bin, env } = await this.detect();
    if (!bin || this.plugin.connecting) return;
    try {
      const installed = await pluginInstalled({ bin, env });
      if (this.plugin.connecting) return;
      // Hearing from the plugin counts for more than the list (it can be loaded for one session only).
      this.plugin = { ...this.plugin, connected: installed || !!this.plugin.connected };
    } catch (err) {
      this.log(`[waiting] couldn't list Claude Code's plugins: ${(err as Error).message}`);
      this.plugin = { ...this.plugin, connected: this.plugin.connected ?? false };
    }
    this.waitChanged();
  }

  private async connectPlugin(on: boolean): Promise<void> {
    const { bin, env } = await this.detect();
    if (!bin || this.plugin.connecting) return;
    this.plugin = { ...this.plugin, connecting: true, problem: undefined };
    this.waitChanged();
    let problem: string | undefined;
    try {
      await (on ? installPlugin : removePlugin)({ bin, env });
    } catch (err) {
      problem = `Claude Code said: ${(err as Error).message}`;
    }
    if (!problem) this.unplugged = !on;
    this.plugin = { connected: problem ? !on : on, connecting: false, problem };
    this.waitChanged();
  }

  /** Every tab sees the change; the warm-up counts may have moved too. */
  private cardsChanged(): void {
    this.opts.broadcast(this.cardsList());
    this.opts.broadcast(this.reviewStatus());
  }

  /** Files the recall cards from a finished reply's <remember> blocks into the review queue. */
  private saveCards(sessionId: string, text: string, title: string): void {
    const now = Date.now();
    let added = 0;
    for (const seg of parseSegments(text, true)) {
      if (seg.kind !== "block" || seg.tag !== "remember" || !seg.closed || seg.truncated) continue;
      const topic = (typeof seg.attrs.topic === "string" ? seg.attrs.topic.trim().slice(0, 120) : "") || title;
      for (const c of parseRememberCards(seg.body)) {
        if (this.store.addCard({ id: randomUUID(), sessionId, topic, ...c, ...newCardState(now), createdAt: now })) {
          added++;
          // Studying a topic again brings it back from "done".
          this.store.setTopicPaused(topic, false, now);
        }
      }
    }
    if (added) this.opts.broadcast(this.reviewStatus());
  }

  /** A reply that passed the student's mastery check finishes the topic. */
  private saveMastery(sessionId: string, messageId: string, title: string): void {
    const v = selectVerdicts(this.store.listMessages(sessionId), (m) => parseSegments(m.text, true)).findLast((x) => x.messageId === messageId);
    if (!v?.mastered) return;
    this.store.setTopicMastered(v.topic || title, sessionId, Date.now());
    this.cardsChanged();
  }

  // ---- processes ----

  private async prewarm(sessionId: string): Promise<void> {
    const det = await this.detect();
    const row = this.store.getSession(sessionId);
    if (!row || !det.bin || !det.status.loggedIn) return;
    const rt = this.runtime(sessionId);
    if (!rt.proc?.alive) this.ensureProcess(row);
    rt.lastUsed = Date.now();
  }

  /** Returns a live process matching the session's model/effort and file access, spawning one if
   *  needed. Tools and folders are fixed when the CLI starts, so a chat's first attached file or
   *  shared folder swaps its process for one that can read it (resuming the same conversation). */
  private ensureProcess(row: SessionRow): ClaudeProcess {
    const rt = this.runtime(row.id);
    rt.lastUsed = Date.now();
    const readDirs = readableDirs(row.id);
    const sameDirs = rt.proc?.readDirs.length === readDirs.length && readDirs.every((d, i) => rt.proc!.readDirs[i] === d);
    if (rt.proc?.alive && rt.proc.model === row.model && rt.proc.effort === row.effort && sameDirs) return rt.proc;
    if (rt.proc?.alive) void rt.proc.stop();
    rt.proc = undefined;
    this.evictFor(row.id);

    const tool = this.toolFor({ id: row.id });
    const proc: ClaudeProcess = new ClaudeProcess({
      bin: this.bin!,
      cwd: this.opts.workspace,
      env: this.env,
      toolUrl: tool.url,
      model: row.model,
      effort: row.effort,
      systemPrompt: this.systemPrompt,
      claudeSessionId: row.claudeSessionId,
      resume: row.claudeStarted,
      readDirs,
      onEvent: (ev) => this.onEvent(row.id, proc, ev),
      onExit: (info) => {
        tool.release();
        this.onExit(row.id, proc, info);
      },
    });
    rt.proc = proc;
    this.emitStatus(row.id);
    return proc;
  }

  /** Start a spare process for the next new session (no-op if a matching one is warm). */
  private async ensureSpare(model = DEFAULT_MODEL, effort = DEFAULT_EFFORT): Promise<void> {
    const det = await this.detect();
    if (!det.bin || !det.status.loggedIn) return;
    const cur = this.spare;
    if (cur?.proc.alive && cur.proc.model === model && cur.proc.effort === effort) return;
    if (cur) void cur.proc.stop();
    const owner = { id: null as string | null };
    const claudeSessionId = randomUUID();
    const tool = this.toolFor(owner);
    const proc: ClaudeProcess = new ClaudeProcess({
      bin: this.bin!,
      cwd: this.opts.workspace,
      env: this.env,
      toolUrl: tool.url,
      model,
      effort,
      systemPrompt: this.systemPrompt,
      claudeSessionId,
      resume: false,
      // Until adopted there is no turn, so events are ignored; afterwards they route to the owner.
      onEvent: (ev) => owner.id && this.onEvent(owner.id, proc, ev),
      onExit: (info) => {
        tool.release();
        if (owner.id) this.onExit(owner.id, proc, info);
        else if (this.spare?.proc === proc) this.spare = undefined;
      },
    });
    this.spare = { proc, claudeSessionId, owner };
  }

  /** A process outside any chat, with its own instructions: for reviews and for questions while Claude
   *  Code works. It has no tools, or may only read `readDirs`. */
  private async startSideProcess(o: Pick<ClaudeProcessOptions, "systemPrompt" | "readDirs" | "onEvent" | "onExit">): Promise<ClaudeProcess> {
    let det = await this.detect();
    if (!det.bin || !det.status.loggedIn) det = await this.detect(true);
    if (!det.bin || !det.status.loggedIn) throw new Error(det.bin ? NOT_LOGGED_IN_MESSAGE : (det.status.problem ?? INSTALL_HINT));
    return new ClaudeProcess({ bin: det.bin, cwd: this.opts.workspace, env: det.env, model: DEFAULT_MODEL, effort: DEFAULT_EFFORT, claudeSessionId: randomUUID(), resume: false, ...o });
  }

  private takeSpare(model: string, effort: string) {
    const s = this.spare;
    if (!s || !s.proc.alive || s.proc.model !== model || s.proc.effort !== effort) return undefined;
    this.spare = undefined;
    return s;
  }

  /** Keep at most MAX_WARM processes: stop the least recently used idle ones. */
  private evictFor(sessionId: string): void {
    const warm = [...this.runtimes.entries()].filter(([id, rt]) => id !== sessionId && rt.proc?.alive);
    let excess = warm.length + 1 - MAX_WARM;
    if (excess <= 0) return;
    for (const [id, rt] of warm.filter(([, rt]) => !rt.turn).sort((a, b) => a[1].lastUsed - b[1].lastUsed)) {
      if (excess-- <= 0) break;
      void rt.proc!.stop();
      rt.proc = undefined;
      this.emitStatus(id);
    }
  }

  private sweepIdle(): void {
    const now = Date.now();
    for (const [id, rt] of this.runtimes) {
      if (rt.proc?.alive && !rt.turn && now - rt.lastUsed > IDLE_MS) {
        void rt.proc.stop();
        rt.proc = undefined;
        this.emitStatus(id);
      }
    }
  }

  // ---- pictures ----

  private toolFor(owner: { id: string | null }) {
    const key = randomUUID();
    this.toolKeys.set(key, owner);
    return { url: this.toolBase && this.toolBase + key, release: () => void this.toolKeys.delete(key) };
  }

  knowsToolKey(key: string): boolean {
    return this.toolKeys.has(key);
  }

  /** The tutor's picture tool: finds the picture, adds it to the reply being written as the chat's
   *  next photo, and shows it to the tutor so it can pin it and mark it up. */
  async lookUpPicture(key: string, article: string): Promise<({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[]> {
    const text = (t: string) => [{ type: "text" as const, text: t }];
    const sessionId = this.toolKeys.get(key)?.id;
    const turn = sessionId ? this.runtimes.get(sessionId)?.turn : undefined;
    if (!sessionId || !turn) return text("Pictures can only be looked up while replying.");
    turn.lookups = (turn.lookups ?? 0) + 1;
    if (turn.lookups > MAX_LOOKUPS) return text("No more pictures for this reply. Carry on without one.");
    const found = await findPicture(article);
    if (this.runtimes.get(sessionId)?.turn !== turn) return text("The reply was stopped.");
    if ("problem" in found) return text(found.problem);

    const meta = (turn.tutor.meta ??= {});
    const before = this.photosBefore(sessionId, false) + (meta.images?.length ?? 0);
    meta.images = [...(meta.images ?? []), found.dataUrl];
    meta.sources = [...(meta.sources ?? []), found.source];
    // The browser needs the picture before the board that pins it.
    this.flush(sessionId, turn);
    this.opts.broadcast({ t: "message.added", message: { ...turn.tutor, meta: { ...meta } } });
    const [, mimeType, data] = PHOTO_DATA_URL.exec(found.dataUrl)!;
    return [...text(`${photoNote([found.dataUrl], before)} It is the main picture of the Wikipedia article "${found.article}".`), { type: "image", data: data!, mimeType: mimeType! }];
  }

  // ---- turns ----

  /** Replace a failed or interrupted last reply by running the student's last message again. */
  private async retryTurn(sessionId: string, reply: Reply): Promise<void> {
    if (this.runtimes.get(sessionId)?.turn) return reply({ t: "error", message: BUSY_MESSAGE, sessionId });
    const messages = this.store.listMessages(sessionId);
    const last = messages.at(-1);
    const user = messages.findLast((m) => m.role === "user");
    if (!last || last.role !== "tutor" || (last.status !== "error" && last.status !== "interrupted") || !user) {
      return reply({ t: "error", message: "There is no failed reply to try again.", sessionId });
    }
    this.store.deleteMessage(last.id);
    this.opts.broadcast({ t: "message.removed", sessionId, messageId: last.id });
    await this.sendMessage(sessionId, user.text, user.meta, reply, { reuseUser: true });
  }

  private async sendMessage(sessionId: string, text: string, meta: MessageMeta | undefined, reply: Reply, opts: { reuseUser?: boolean } = {}): Promise<void> {
    if (!this.store.getSession(sessionId)) return reply({ t: "error", message: "That session no longer exists.", sessionId });
    if (this.runtimes.get(sessionId)?.turn) return reply({ t: "error", message: BUSY_MESSAGE, sessionId });

    let det = await this.detect();
    if (!det.bin) det = await this.detect(true);
    if (!det.bin) return reply({ t: "error", message: det.status.problem ?? INSTALL_HINT, sessionId });

    // Re-check after the await: no awaits from here until the turn is registered.
    const row = this.store.getSession(sessionId);
    if (!row) return reply({ t: "error", message: "That session no longer exists.", sessionId });
    const rt = this.runtime(sessionId);
    if (rt.turn) return reply({ t: "error", message: BUSY_MESSAGE, sessionId });

    // The student's tool picks ride along only when they changed since this chat last heard them.
    const moreKey = this.more.join(",");
    const note = moreKey !== (this.moreSent.get(sessionId) ?? "") ? preferenceNote(this.more) : "";
    // Attached PDFs move from the upload area into this chat's folder; the tutor gets a note.
    const attached: ChatMaterial[] = [];
    for (const f of meta?.files ?? []) {
      const m = attachMaterial(sessionId, f);
      if (!m) return reply({ t: "error", message: `Couldn't add ${f.name}: some of its pages didn't arrive. Attach it again.`, sessionId });
      attached.push(m);
    }
    // Shared folders are checked again here (they may have moved) and added to the chat's list.
    const folders: SharedFolder[] = [];
    for (const f of meta?.folders ?? []) {
      const checked = checkFolder(f.path);
      if ("error" in checked) return reply({ t: "error", message: `Couldn't share ${f.name}: ${checked.error}`, sessionId });
      folders.push(checked.folder);
    }
    if (folders.length) shareFolders(sessionId, folders);

    // A new chat's first message carries what the student learned in earlier chats.
    const firstTurn = this.store.userMessageCount(sessionId) === (opts.reuseUser ? 1 : 0);
    const history = firstTurn ? historyNote(collectHistory(this.store, sessionId), Date.now()) : "";
    // Interface notes (a prediction, board settings), the picks and the history go to the tutor, not the transcript.
    const photos = meta?.images?.length ? photoNote(meta.images, this.photosBefore(sessionId, !!opts.reuseUser)) : "";
    const extra = [...(meta?.notes ?? []), note, history, photos, materialNote(attached), folderNote(folders)].filter(Boolean).join("\n");
    const sent = extra ? (text.trim() ? `${text}\n\n${extra}` : extra) : text;

    let content: UserContent = sent;
    const images: Exclude<UserContent, string> = [];
    for (const url of meta?.images ?? []) {
      const m = PHOTO_DATA_URL.exec(url);
      if (m) images.push({ type: "image", source: { type: "base64", media_type: m[1] as "image/jpeg" | "image/png" | "image/webp", data: m[2]! } });
    }
    const png = meta?.image ? PNG_DATA_URL.exec(meta.image) : null;
    if (png) images.push({ type: "image", source: { type: "base64", media_type: "image/png", data: png[1]! } });
    if (images.length) {
      content = images;
      if (sent.trim()) content.push({ type: "text", text: sent });
    }

    const now = Date.now();
    if (!opts.reuseUser) {
      const user: ChatMessage = { id: randomUUID(), sessionId, role: "user", text, status: "done", createdAt: now };
      if (meta) user.meta = meta;
      this.store.saveMessage(user);
      const title = row.title === DEFAULT_TITLE ? makeTitle(meta?.display ?? (text || meta?.files?.[0]?.name || meta?.folders?.[0]?.name || "")) || undefined : undefined;
      this.store.updateSession(sessionId, { updatedAt: now, title });
      this.opts.broadcast({ t: "message.added", message: user });
      this.broadcastSessions();
    }

    const tutor: ChatMessage = { id: randomUUID(), sessionId, role: "tutor", text: "", status: "streaming", createdAt: now + 1 };
    this.opts.broadcast({ t: "message.added", message: { ...tutor } });

    const proc = this.ensureProcess(row);
    const turn: Turn = { proc, tutor, content, sentAt: performance.now(), sawInit: false, interruptRequested: false, failure: {}, retried: false, pending: "", flushQueued: false };
    rt.turn = turn;
    this.moreSent.set(sessionId, moreKey);
    this.emitStatus(sessionId);
    if (!proc.send(content)) this.finishTurn(sessionId, "error", CRASH_MESSAGE);
  }

  /** Photos in the chat so far, the student's and looked-up ones. A retry is already saved: leave out the message being sent again. */
  private photosBefore(sessionId: string, retry: boolean): number {
    const sent = this.store.listMessages(sessionId);
    if (retry) sent.pop();
    return sent.reduce((n, m) => n + (m.meta?.images?.length ?? 0), 0);
  }

  private interrupt(sessionId: string): void {
    const rt = this.runtimes.get(sessionId);
    const turn = rt?.turn;
    if (!rt || !turn || turn.interruptRequested) return;
    turn.interruptRequested = true;
    const sent = turn.proc.interrupt();
    // Fallback: if the CLI doesn't end the turn quickly, kill it; the next process resumes.
    turn.interruptTimer = setTimeout(() => {
      if (rt.turn === turn) void turn.proc.kill();
    }, sent ? INTERRUPT_GRACE_MS : 0);
  }

  private flush(sessionId: string, turn: Turn): void {
    turn.flushQueued = false;
    if (!turn.pending) return;
    const text = turn.pending;
    turn.pending = "";
    this.opts.broadcast({ t: "tutor.delta", sessionId, messageId: turn.tutor.id, text });
  }

  private onEvent(sessionId: string, proc: ClaudeProcess, ev: StreamEvent): void {
    const turn = this.runtimes.get(sessionId)?.turn;
    if (!turn || turn.proc !== proc) return;
    switch (ev.kind) {
      case "init":
        turn.sawInit = true;
        if (!proc.resume) this.markStarted(sessionId, true);
        return;
      case "thinking":
        if (turn.firstTokenAt === undefined && !turn.thinking) {
          turn.thinking = true;
          this.emitStatus(sessionId);
        }
        return;
      case "tool":
        // Not which picture: its name may be what the student is about to be asked.
        turn.activity =
          ev.name === PICTURE_TOOL
            ? "Looking for a picture"
            : (describeFolderToolUse(sharedFolders(sessionId), ev.name, ev.input) ?? describeToolUse(sessionId, ev.name, ev.input));
        turn.afterTool = true;
        this.emitStatus(sessionId);
        return;
      case "text": {
        turn.thinking = false;
        turn.firstTokenAt ??= performance.now();
        // Text after a tool call is a new message from the model: keep it a separate paragraph.
        const gap = turn.afterTool && turn.tutor.text.trim() && !turn.tutor.text.endsWith("\n\n") ? "\n\n" : "";
        turn.afterTool = false;
        const text = gap + ev.text;
        turn.tutor.text += text;
        turn.pending += text;
        if (turn.activity) {
          turn.activity = undefined;
          this.emitStatus(sessionId);
        }
        if (!turn.flushQueued) {
          turn.flushQueued = true;
          setImmediate(() => this.flush(sessionId, turn));
        }
        return;
      }
      case "api-error":
        turn.failure.code = ev.code;
        turn.failure.text = ev.text;
        return;
      case "rate-limit":
        if (ev.resetsAt && ev.status !== "allowed") turn.failure.resetsAt = ev.resetsAt;
        return;
      case "result": {
        turn.usage = ev.usage;
        if (ev.isError && !turn.sawInit && !turn.retried && /No conversation found/i.test(proc.stderr)) {
          // We thought the CLI had a transcript but it doesn't: start it fresh with --session-id.
          this.markStarted(sessionId, false);
          return this.retry(sessionId, turn);
        }
        if (!ev.isError) return this.finishTurn(sessionId, "done");
        if (turn.interruptRequested) return this.finishTurn(sessionId, "interrupted");
        return this.finishTurn(sessionId, "error", describeFailure({ ...turn.failure, text: turn.failure.text || ev.text || proc.stderr }));
      }
      default:
        return;
    }
  }

  private onExit(sessionId: string, proc: ClaudeProcess, info: ExitInfo): void {
    const rt = this.runtimes.get(sessionId);
    if (!rt) return;
    const wasCurrent = rt.proc === proc;
    if (wasCurrent) rt.proc = undefined;
    if (/already in use/i.test(info.stderr)) this.markStarted(sessionId, true);

    const turn = rt.turn;
    if (turn && turn.proc === proc) {
      if (!turn.retried && !turn.interruptRequested && /already in use|No conversation found/i.test(info.stderr)) {
        if (/No conversation found/i.test(info.stderr)) this.markStarted(sessionId, false);
        this.retry(sessionId, turn);
      } else if (turn.interruptRequested) {
        this.finishTurn(sessionId, "interrupted");
        void this.prewarm(sessionId);
      } else {
        const error = info.spawnError
          ? `Couldn't start Claude Code (${info.spawnError}).`
          : turn.failure.code || turn.failure.text
            ? describeFailure(turn.failure)
            : CRASH_MESSAGE;
        this.log(`[maestro] claude exited mid-turn (code=${info.code} signal=${info.signal}) ${info.stderr.trim().split("\n").pop() ?? ""}`);
        this.finishTurn(sessionId, "error", error);
      }
    } else if (wasCurrent && info.code !== 0 && info.signal === null && info.stderr.trim()) {
      this.log(`[maestro] claude exited (code=${info.code}): ${info.stderr.trim().split("\n").pop()}`);
    }
    if (wasCurrent) this.emitStatus(sessionId);
  }

  private markStarted(sessionId: string, started: boolean): void {
    const row = this.store.getSession(sessionId);
    if (row && row.claudeStarted !== started) this.store.updateSession(sessionId, { claudeStarted: started });
  }

  /** Re-run the turn once on a fresh process (after fixing --resume vs --session-id). */
  private retry(sessionId: string, turn: Turn): void {
    const rt = this.runtime(sessionId);
    const row = this.store.getSession(sessionId);
    turn.retried = true;
    if (rt.proc === turn.proc) rt.proc = undefined;
    void turn.proc.kill();
    if (!row) return this.finishTurn(sessionId, "error", CRASH_MESSAGE);
    turn.proc = this.ensureProcess(row);
    turn.failure = {};
    if (!turn.proc.send(turn.content)) this.finishTurn(sessionId, "error", CRASH_MESSAGE);
  }

  private finishTurn(sessionId: string, status: MessageStatus, error?: string): void {
    const rt = this.runtimes.get(sessionId);
    const turn = rt?.turn;
    if (!rt || !turn) return;
    clearTimeout(turn.interruptTimer);
    this.flush(sessionId, turn);
    rt.turn = undefined;
    rt.lastUsed = Date.now();

    turn.tutor.status = status;
    if (error) turn.tutor.error = error;
    const saved = this.store.getSession(sessionId);
    if (saved) {
      this.store.saveMessage(turn.tutor);
      this.store.updateSession(sessionId, { updatedAt: Date.now() });
      this.saveCards(sessionId, turn.tutor.text, saved.title);
      if (status === "done" && turn.tutor.text.includes("<verdict")) this.saveMastery(sessionId, turn.tutor.id, saved.title);
    }
    const end = performance.now();
    const timing = { ttftMs: turn.firstTokenAt ? Math.round(turn.firstTokenAt - turn.sentAt) : undefined, totalMs: Math.round(end - turn.sentAt) };
    this.opts.broadcast({ t: "tutor.done", sessionId, messageId: turn.tutor.id, status, error, timing });
    this.emitStatus(sessionId);
    if (error === NOT_LOGGED_IN_MESSAGE) void this.providers(true).then((providers) => this.opts.broadcast({ t: "providers", providers }));

    const u = turn.usage;
    const tokens = u ? ` in=${(u.inputTokens ?? 0) + (u.cacheReadTokens ?? 0) + (u.cacheCreationTokens ?? 0)} out=${u.outputTokens ?? 0} think=${u.thinkingTokens ?? 0}` : "";
    this.log(
      `[turn] ${sessionId.slice(0, 8)} ${turn.proc.model}/${turn.proc.effort} ${status} ttft=${timing.ttftMs ?? "-"}ms total=${timing.totalMs}ms${tokens}${error ? ` error="${error}"` : ""}`,
    );

    // Apply a model/effort change requested mid-turn (pre-warms the replacement).
    const row = this.store.getSession(sessionId);
    if (row && rt.proc?.alive && (rt.proc.model !== row.model || rt.proc.effort !== row.effort)) this.ensureProcess(row);
  }

  async shutdown(): Promise<void> {
    clearInterval(this.sweeper);
    this.signIn?.cancel();
    this.voice.shutdown();
    void this.reviews.end();
    this.waiting.end();
    const procs = [...this.runtimes.values(), { proc: this.spare?.proc }].map((rt) => rt.proc).filter((p): p is ClaudeProcess => !!p?.alive);
    await Promise.race([Promise.all(procs.map((p) => p.kill())), new Promise((r) => setTimeout(r, 4000))]);
  }
}
