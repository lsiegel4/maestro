// Learning while Claude Code works. Maestro's Claude Code plugin reports when the student sends a
// prompt and when Claude is done (see hook.ts). In a project they said yes to, Maestro writes one question
// from the conversation and shows it within seconds. While they think, a second Claude checks it against
// the project, so that the reply to their answer can put right what the question got wrong. The two talk it
// through until the student gets it or stops; Claude Code finishing doesn't end it.

import { randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { WaitProject, WaitQuestion, WaitState } from "../shared/waiting.js";
import type { Store } from "./db.js";
import { checkFolder } from "./folders.js";
import { lastMessage, type HookEvent } from "./hook.js";
import { newCardState } from "./review.js";
import { Talk, type StartProcess } from "./talk.js";
import {
  afterRequest,
  askRequest,
  checkRequest,
  parseAfter,
  parseAsk,
  parseCheck,
  parseMark,
  parseQuiet,
  parseText,
  talkRequest,
  MAX_BEFORE,
  WAIT_CHECK_PROMPT,
  WAIT_JUDGE_PROMPT,
  WAIT_WRITE_PROMPT,
  type WaitContext,
  type Written,
} from "./wait-prompt.js";

/** How long a started Claude Code waits for the next prompt. */
export const SPARE_MS = 30 * 60_000;
const HOUR = 60 * 60_000;
export const MAX_PER_HOUR = 6;
/** Earlier questions in the project that the writer is told not to repeat. */
const MAX_ASKED = 8;
/** Claude Code doesn't always say it stopped (it was closed, or crashed). */
const STUCK_MS = 2 * HOUR;
const UNCLEAR = "The reply didn't come through. Try again.";

/** How long an early answer waits for the check of its question. */
const CHECK_WAIT_MS = 4_000;

/** One Claude Code conversation, by its session id. */
interface Terminal {
  working: boolean;
  since: number;
  /** Claude's last message: what a prompt like "yes, do it" is about. Kept when the conversation is
   *  closed, since it can be picked up again. */
  last: string;
}

interface Live extends WaitQuestion {
  terminal: string;
  path: string;
  /** What the question was written from. */
  context: WaitContext;
  /** What a good answer gets at, and the idea to keep: they arrive just after the question. */
  written: Promise<Written | undefined>;
  needs: string;
  idea: string;
  /** Settles when the question has been checked. */
  checked?: Promise<void>;
  /** What the check found wrong with the question. */
  note?: string;
  /** Claude's report on the task, once done. */
  report?: string;
  /** The student has started typing: don't take the question away. */
  held: boolean;
}

interface Job {
  terminal: string;
  project: WaitProject;
  phase: "writing" | "quiet";
  talk?: Talk;
}

/** The project a folder belongs to: the git repository around it, else the folder itself. For a
 *  worktree, `path` and `name` are the main repository's (one yes covers them all); `dir` is what to read. */
export function projectOf(cwd: string): { dir: string; path: string; name: string } {
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    try {
      const git = join(dir, ".git");
      if (statSync(git).isDirectory()) return { dir, path: dir, name: basename(dir) };
      const main = /^gitdir:\s*(.+?)[\\/]\.git[\\/]worktrees[\\/]/m.exec(readFileSync(git, "utf8"))?.[1];
      const path = main ? resolve(dir, main) : dir;
      return { dir, path, name: basename(path) };
    } catch {
      // No .git here: look one folder up.
    }
    if (dirname(dir) === dir) return { dir: resolve(cwd), path: resolve(cwd), name: basename(resolve(cwd)) };
  }
}

export class Waiting {
  private terminals = new Map<string, Terminal>();
  private job?: Job;
  private question?: Live;
  private newProject?: WaitProject;
  private asked: number[] = [];
  /** A started writer, ready for the next prompt. */
  private spare?: { talk: Talk; timer: NodeJS.Timeout };

  constructor(
    private store: Store,
    private start: StartProcess,
    private changed: () => void,
    private log: (line: string) => void,
  ) {}

  state(): Pick<WaitState, "projects" | "working" | "ask" | "question"> {
    const q = this.question;
    return {
      projects: this.store.waitProjects(),
      working: this.job && { project: this.job.project, phase: this.job.phase },
      ask: this.newProject,
      question: q && { id: q.id, project: q.project, text: q.text, turns: q.turns, sent: q.sent, result: q.result, done: q.done, after: q.after, failed: q.failed },
    };
  }

  onHook(ev: HookEvent): void {
    const t = this.terminals.get(ev.session) ?? { working: false, since: 0, last: "" };
    this.terminals.set(ev.session, t);
    if (ev.kind === "prompt") {
      // Something sent while Claude is still working adds to the same task.
      const same = t.working && Date.now() - t.since < STUCK_MS;
      if (same) return;
      t.working = true;
      t.since = Date.now();
      // Notes Claude Code sends itself (a background task finished) aren't the student's.
      if (!ev.text.trim().startsWith("<")) this.onPrompt(ev, t);
      return;
    }
    t.working = false;
    if (ev.kind === "done" && ev.text) t.last = ev.text.slice(-MAX_BEFORE);
    if (this.job?.terminal === ev.session) this.stopJob();
    const q = this.question;
    if (q?.terminal === ev.session && !q.done) {
      q.done = true;
      if (ev.kind === "done") q.report = ev.text;
      void this.compare(q);
    }
    this.changed();
  }

  private onPrompt(ev: HookEvent, t: Terminal): void {
    const { dir, path, name } = projectOf(ev.cwd);
    if ("error" in checkFolder(dir) || "error" in checkFolder(path)) return;
    const known = this.store.waitProjects().find((p) => p.path === path);
    if (!known) {
      this.newProject = { path, name, on: false };
      return this.changed();
    }
    if (!known.on) return;
    if (this.job?.phase === "quiet") this.stopJob();
    if (this.job) return;
    const q = this.question;
    if (q && !q.result && q.held) return;
    const now = Date.now();
    this.asked = this.asked.filter((at) => now - at < HOUR);
    if (this.asked.length >= MAX_PER_HOUR) return;
    t.last ||= lastMessage(ev.transcript).slice(-MAX_BEFORE);
    this.job = { terminal: ev.session, project: known, phase: "writing" };
    this.changed();
    void this.write(this.job, { dir, before: t.last, prompt: ev.text });
  }

  private stopJob(): void {
    this.job?.talk?.end();
    this.job = undefined;
  }

  /** The next prompt's writer, started ahead of time. */
  private keepSpare(): void {
    this.dropSpare();
    const talk = new Talk(this.start, { systemPrompt: WAIT_WRITE_PROMPT });
    talk.warm().catch(() => {}); // asking reports it
    const timer = setTimeout(() => this.dropSpare(), SPARE_MS);
    timer.unref();
    this.spare = { talk, timer };
  }

  private dropSpare(): void {
    clearTimeout(this.spare?.timer);
    this.spare?.talk.end();
    this.spare = undefined;
  }

  private async write(job: Job, c: WaitContext): Promise<void> {
    const started = performance.now();
    if (!this.spare) this.keepSpare();
    const talk = this.spare!.talk;
    clearTimeout(this.spare!.timer);
    this.spare = undefined;
    job.talk = talk;
    let live: Live | undefined;
    let offered = false;
    const written = talk
      .ask(askRequest(c, this.store.waitAsked(job.project.path, MAX_ASKED)), (soFar) => {
        const text = offered || this.job !== job ? undefined : parseText(soFar);
        if (!text) return;
        offered = true;
        this.log(`[waiting] question ready after ${Math.round(performance.now() - started)}ms`);
        live = this.show(job, c, text, written);
      })
      .then((reply) => {
        const q = parseAsk(reply);
        if (!q) this.log(`[waiting] quiet: ${parseQuiet(reply)}`);
        return q;
      })
      .catch((err: Error) => {
        if (live || this.job === job) this.log(`[waiting] no question: ${err.message}`);
        return undefined;
      });
    const q = await written;
    talk.end();
    this.keepSpare();
    if (live && q) {
      live.needs = q.needs;
      live.idea = q.idea;
      this.save(live);
      live.checked = this.check(live, c, q);
      return;
    }
    if (live && this.question === live) this.question = undefined; // cut off: it can't be judged
    if (this.job === job) job.phase = "quiet";
    this.changed();
  }

  private show(job: Job, context: WaitContext, text: string, written: Promise<Written | undefined>): Live | undefined {
    const old = this.question;
    // They started on the last one just now.
    if (old && !old.result && old.held) return undefined;
    this.job = undefined;
    this.asked.push(Date.now());
    this.question = { id: randomUUID(), terminal: job.terminal, path: job.project.path, project: job.project.name, context, text, written, needs: "", idea: "", turns: [], done: false, held: false };
    this.changed();
    return this.question;
  }

  /** Reads the project while they think. Nothing on screen changes: what it finds goes to the judge. */
  private async check(q: Live, c: WaitContext, written: Written): Promise<void> {
    const talk = new Talk(this.start, { systemPrompt: WAIT_CHECK_PROMPT, readDirs: [c.dir] });
    try {
      q.note = parseCheck(await talk.ask(checkRequest(c, written)));
      if (q.note) this.log("[waiting] the check found something to put right");
    } catch (err) {
      this.log(`[waiting] couldn't check the question: ${(err as Error).message}`);
    } finally {
      talk.end();
    }
  }

  // ---- the student ----

  setProject(path: string, on: boolean): void {
    const known = this.newProject?.path === path ? this.newProject : this.store.waitProjects().find((p) => p.path === path);
    if (!known) return;
    this.store.saveWaitProject({ ...known, on });
    if (this.newProject === known) this.newProject = undefined;
    if (on) this.keepSpare();
    else if (this.job?.project.path === path) this.stopJob();
    this.changed();
  }

  private find(id: string): Live | undefined {
    return this.question?.id === id ? this.question : undefined;
  }

  hold(id: string): void {
    const q = this.find(id);
    if (q) q.held = true;
  }

  skip(id: string): void {
    if (!this.find(id)) return;
    this.question = undefined;
    this.changed();
  }

  /** The student's answer, or "" when they're not sure. */
  async answer(id: string, text: string): Promise<void> {
    const q = this.find(id);
    if (!q || q.result || q.sent !== undefined) return;
    const said = text.trim();
    Object.assign(q, { sent: said, failed: undefined, held: true });
    this.changed();
    if (!(await q.written)) return;
    await Promise.race([q.checked, new Promise((r) => setTimeout(r, CHECK_WAIT_MS))]);
    if (this.over(q)) return;
    const mark = parseMark(await this.judge(talkRequest(q, said), q));
    if (this.over(q)) return;
    q.sent = undefined;
    if (!mark) q.failed ??= UNCLEAR;
    else {
      q.turns = [...q.turns, { said, reply: mark.say }];
      if (mark.got) q.result = { outcome: q.turns.length > 1 ? "nudged" : "got", idea: q.idea, kept: false };
      this.save(q);
    }
    this.changed();
    void this.compare(q);
  }

  /** The student stopped, or left the question, while Maestro was thinking. */
  private over(q: Live): boolean {
    return !!q.result || this.question !== q;
  }

  /** The student leaves it there. */
  stop(id: string): void {
    const q = this.find(id);
    if (!q || q.result || !q.turns.length) return;
    q.result = { outcome: "stopped", kept: false };
    q.sent = q.failed = undefined;
    this.save(q);
    this.changed();
    void this.compare(q);
  }

  /** Puts the question's idea in the student's reviews, under the project's name. */
  keep(id: string): void {
    const q = this.find(id);
    if (!q?.result || q.result.kept) return;
    const now = Date.now();
    this.store.addCard({ id: randomUUID(), sessionId: null, topic: q.project, front: q.text, back: q.idea, ...newCardState(now), createdAt: now });
    q.result = { ...q.result, kept: true };
    this.changed();
  }

  /** Once the talk is over and Claude is done: what happened, next to what they said. */
  private async compare(q: Live): Promise<void> {
    if (!q.result || !q.report || q.after !== undefined) return;
    const report = q.report;
    q.report = undefined;
    q.after = parseAfter(await this.judge(afterRequest(q, report)));
    if (!q.after) return;
    this.save(q);
    this.changed();
  }

  private async judge(request: string, q?: Live): Promise<string> {
    const talk = new Talk(this.start, { systemPrompt: WAIT_JUDGE_PROMPT });
    try {
      return await talk.ask(request);
    } catch (err) {
      if (q) q.failed = (err as Error).message;
      return "";
    } finally {
      talk.end();
    }
  }

  private save(q: Live): void {
    this.store.saveWaitQuestion({ id: q.id, path: q.path, at: Date.now(), question: q.text, needs: q.needs, idea: q.idea, answers: q.turns.map((t) => t.said), outcome: q.result?.outcome, after: q.after });
  }

  end(): void {
    this.stopJob();
    this.dropSpare();
  }
}
