// Runs reviews: has Claude write a new situation for each idea, then judge the student's typed
// answer. One Claude Code process with no tools, started for a sitting and stopped after it.
// The app, not the tutor, decides when an idea comes back.

import { randomUUID } from "node:crypto";
import type { ServerMsg } from "../shared/protocol.js";
import { OUTCOME_RATING, type ReviewCard, type ReviewOutcome, type ReviewRating, type Situation, type TalkTurn } from "../shared/review.js";
import type { Store } from "./db.js";
import type { LookBack } from "./look-back.js";
import type { ClaudeProcess, ExitInfo } from "./providers/claude-process.js";
import { describeFailure, type FailureInfo, type StreamEvent } from "./providers/claude-stream.js";
import { gradeCard } from "./review.js";
import { markRequest, parseMark, parseSituations, REVIEW_SYSTEM_PROMPT, talkRequest, writeRequest } from "./review-prompt.js";

const IDLE_MS = 5 * 60_000;
/** Claude has gone quiet: give up on this request. */
const SILENT_MS = 45_000;
/** Earlier situations the tutor is told to stay away from. */
const MAX_USED = 8;
const UNCLEAR = "The tutor's reply didn't come through. Try again.";

type StartProcess = (opts: { systemPrompt: string; onEvent: (ev: StreamEvent) => void; onExit: (info: ExitInfo) => void }) => Promise<ClaudeProcess>;

/** A question the student has on screen, or is about to. */
interface Live {
  id: string;
  card: ReviewCard;
  situation: Situation;
  needs: string;
  /** The tries so far; "" is "I don't remember". */
  answers: string[];
  nudge?: string;
  /** Set when this is a look-back at their first review of the idea. */
  back?: LookBack;
}

interface Request {
  text: string;
  onText?: (text: string) => void;
  resolve: (text: string) => void;
  reject: (err: Error) => void;
  failure: FailureInfo;
  timer?: NodeJS.Timeout;
}

export class ReviewTutor {
  private live = new Map<string, Live>();
  /** Ideas missed in this sitting, which the student can talk through. */
  private missed = new Map<string, { q: Live; turns: TalkTurn[] }>();
  /** Cards being written for or marked right now, so a repeated click does nothing. */
  private busy = new Set<string>();
  private proc?: ClaudeProcess;
  private current?: Request;
  private queue: Promise<unknown> = Promise.resolve();
  private idle?: NodeJS.Timeout;

  constructor(
    private store: Store,
    private start: StartProcess,
    private send: (msg: ServerMsg) => void,
    private log: (line: string) => void,
  ) {}

  /** This sitting's look-back: the idea gets its first question again instead of a new one. */
  setLookBack(back: LookBack | undefined): void {
    for (const [id, q] of this.live) if (q.back && !this.busy.has(id)) this.live.delete(id);
    const card = back && this.store.reviewCard(back.cardId);
    if (card) this.live.set(card.id, { id: randomUUID(), card, situation: back.situation, needs: back.needs ?? card.back, answers: [], back });
  }

  /** Writes a situation for each card and sends each one as soon as it is ready, first card first. */
  async prepare(cardIds: string[], practice: boolean): Promise<void> {
    const todo: ReviewCard[] = [];
    for (const id of cardIds) {
      const ready = this.live.get(id);
      if (ready && !ready.answers.length && !(practice && ready.back)) {
        const lookBack = ready.back && { day: ready.back.day, at: ready.back.at };
        this.send({ t: "review.situation", cardId: id, situation: ready.situation, lookBack });
        continue;
      }
      const card = this.store.reviewCard(id);
      if (card && !this.busy.has(id)) todo.push(card);
    }
    if (!todo.length) return;
    for (const c of todo) this.busy.add(c.id);
    const started = performance.now();
    const sent = new Set<number>();
    const pick = (text: string) => {
      for (const [n, w] of parseSituations(text)) {
        const card = todo[n - 1];
        if (!card || sent.has(n)) continue;
        sent.add(n);
        this.busy.delete(card.id);
        this.live.set(card.id, { id: randomUUID(), card, ...w, answers: [] });
        this.log(`[review] situation ${sent.size}/${todo.length} after ${Math.round(performance.now() - started)}ms`);
        this.send({ t: "review.situation", cardId: card.id, situation: w.situation });
      }
    };
    let problem = UNCLEAR;
    try {
      pick(await this.ask(writeRequest(todo.map((card) => ({ card, used: this.store.usedSituations(card.id, MAX_USED) }))), pick));
    } catch (err) {
      problem = (err as Error).message;
    }
    todo.forEach((card, i) => {
      if (sent.has(i + 1)) return;
      this.busy.delete(card.id);
      this.send({ t: "review.failed", cardId: card.id, message: problem });
    });
  }

  /** The student's typed answer, or "" when they don't remember. Practice never moves the schedule. */
  async answer(cardId: string, text: string, practice: boolean): Promise<void> {
    if (this.busy.has(cardId)) return;
    const q = this.live.get(cardId);
    // The server restarted since the question was written: ask a new one.
    if (!q) return this.prepare([cardId], practice);
    const said = text.trim();
    const answers = [...q.answers, said];
    const last = answers.length > 1;

    if (!said && !last) {
      // Give them back their own words and let them connect it.
      const say = `Earlier, you worked this out: “${q.card.back}” Where is that happening here?`;
      Object.assign(q, { answers, nudge: say });
      this.save(q, practice);
      return this.send({ t: "review.nudge", cardId, say });
    }

    let mark = { got: false, say: "Leave it for now. It will come back in a new situation." };
    if (said) {
      this.busy.add(cardId);
      try {
        const parsed = parseMark(await this.ask(markRequest({ card: q.card, situation: q.situation, needs: q.needs, answers, nudge: q.nudge })));
        if (!parsed) throw new Error(UNCLEAR);
        mark = parsed;
      } catch (err) {
        return this.send({ t: "review.failed", cardId, message: (err as Error).message });
      } finally {
        this.busy.delete(cardId);
      }
    }
    q.answers = answers;
    if (!mark.got && !last) {
      q.nudge = mark.say;
      this.save(q, practice);
      return this.send({ t: "review.nudge", cardId, say: mark.say });
    }
    const outcome: ReviewOutcome = !mark.got ? "missed" : !last ? "got" : q.answers[0] ? "nudged" : "forgot";
    this.save(q, practice, outcome);
    this.live.delete(cardId);
    if (outcome === "missed") this.missed.set(cardId, { q, turns: [] });
    const due = practice ? undefined : this.schedule(cardId, OUTCOME_RATING[outcome]);
    const then = q.back && { answer: q.back.answer, got: q.back.outcome === "got" };
    this.send({ t: "review.result", cardId, outcome, say: mark.say, due, then });
  }

  /** Talks a missed idea through: the student's words, or nothing to have the tutor open. */
  async talk(cardId: string, text?: string): Promise<void> {
    if (this.busy.has(cardId)) return;
    const m = this.missed.get(cardId);
    if (!m) return this.send({ t: "review.failed", cardId, message: "Maestro restarted, so this one can't be talked through any more. It comes back in a later review." });
    const said = text?.trim();
    this.busy.add(cardId);
    try {
      const mark = parseMark(await this.ask(talkRequest(m.q, m.turns, said)));
      if (!mark) throw new Error(UNCLEAR);
      m.turns.push({ said, reply: mark.say });
      this.send({ t: "review.reply", cardId, say: mark.say, got: mark.got && said !== undefined });
    } catch (err) {
      this.send({ t: "review.failed", cardId, message: (err as Error).message });
    } finally {
      this.busy.delete(cardId);
    }
  }

  private schedule(cardId: string, rating: ReviewRating): number | undefined {
    const state = this.store.cardState(cardId);
    if (!state) return undefined;
    const next = gradeCard(state, rating, Date.now());
    this.store.updateCard(cardId, next.state, next.due, rating);
    return next.due;
  }

  private save(q: Live, practice: boolean, outcome?: ReviewOutcome): void {
    this.store.saveReview({ id: q.id, cardId: q.card.id, at: Date.now(), situation: q.situation, answers: q.answers, nudge: q.nudge, outcome, practice, needs: q.needs, lookBack: q.back?.day });
  }

  /** The card's wording changed: a question already written for it is out of date. */
  forget(cardId: string): void {
    this.live.delete(cardId);
    this.missed.delete(cardId);
  }

  /** The sitting is over: questions nobody answered are kept for the next one. */
  end(): Promise<void> {
    clearTimeout(this.idle);
    const proc = this.proc;
    this.proc = undefined;
    this.fail("The review was closed.");
    return proc?.kill() ?? Promise.resolve();
  }

  // ---- Claude ----

  /** One request at a time; the next waits its turn. */
  private ask(text: string, onText?: (text: string) => void): Promise<string> {
    const run = this.queue.then(() => this.run(text, onText));
    this.queue = run.catch(() => {});
    return run;
  }

  private async run(text: string, onText?: (text: string) => void): Promise<string> {
    clearTimeout(this.idle);
    if (!this.proc?.alive) {
      const proc: ClaudeProcess = await this.start({
        systemPrompt: REVIEW_SYSTEM_PROMPT,
        onEvent: (ev) => this.proc === proc && this.onEvent(ev),
        onExit: (info) => {
          if (this.proc !== proc) return;
          this.proc = undefined;
          this.fail(describeFailure({ ...this.current?.failure, text: this.current?.failure.text || info.spawnError || info.stderr }));
        },
      });
      this.proc = proc;
    }
    const proc = this.proc;
    return new Promise<string>((resolve, reject) => {
      this.current = { text: "", onText, resolve, reject, failure: {} };
      this.watch();
      if (!proc.send(text)) this.fail(UNCLEAR);
    }).finally(() => {
      this.idle = setTimeout(() => void this.end(), IDLE_MS);
      this.idle.unref();
    });
  }

  private watch(): void {
    const r = this.current;
    if (!r) return;
    clearTimeout(r.timer);
    r.timer = setTimeout(() => {
      const proc = this.proc;
      this.proc = undefined;
      void proc?.kill();
      this.fail("Claude is taking too long. Try again.");
    }, SILENT_MS);
  }

  private fail(message: string): void {
    const r = this.current;
    this.current = undefined;
    clearTimeout(r?.timer);
    r?.reject(new Error(message));
  }

  private onEvent(ev: StreamEvent): void {
    const r = this.current;
    if (!r) return;
    this.watch();
    if (ev.kind === "text") {
      r.text += ev.text;
      r.onText?.(r.text);
    } else if (ev.kind === "api-error") {
      r.failure.code = ev.code;
      r.failure.text = ev.text;
    } else if (ev.kind === "rate-limit") {
      if (ev.resetsAt && ev.status !== "allowed") r.failure.resetsAt = ev.resetsAt;
    } else if (ev.kind === "result") {
      if (ev.isError) return this.fail(describeFailure({ ...r.failure, text: r.failure.text || ev.text }));
      this.current = undefined;
      clearTimeout(r.timer);
      r.resolve(r.text);
    }
  }
}
