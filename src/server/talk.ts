// A short conversation with one Claude Code process: send a request, get the whole reply.

import type { ClaudeProcess, ExitInfo } from "./providers/claude-process.js";
import { describeFailure, type FailureInfo, type StreamEvent } from "./providers/claude-stream.js";

/** Claude has gone quiet: give up on this request. */
const SILENT_MS = 60_000;

export interface TalkOptions {
  systemPrompt: string;
  readDirs?: string[];
}
export type StartProcess = (opts: TalkOptions & { onEvent: (ev: StreamEvent) => void; onExit: (info: ExitInfo) => void }) => Promise<ClaudeProcess>;

export class Talk {
  private proc?: Promise<ClaudeProcess>;
  private ended = false;
  private current?: { text: string; onText?: (soFar: string) => void; failure: FailureInfo; resolve: (text: string) => void; reject: (err: Error) => void; timer?: NodeJS.Timeout };

  constructor(
    private start: StartProcess,
    private opts: TalkOptions,
  ) {}

  /** Starts Claude Code now, so the first request doesn't wait for it. */
  warm(): Promise<ClaudeProcess> {
    return (this.proc ??= this.start({
      ...this.opts,
      onEvent: (ev) => this.onEvent(ev),
      onExit: (info) => this.fail(describeFailure({ ...this.current?.failure, text: this.current?.failure.text || info.spawnError || info.stderr })),
    }));
  }

  /** One request at a time. onText gets the reply so far. */
  async ask(text: string, onText?: (soFar: string) => void): Promise<string> {
    const proc = await this.warm();
    if (this.ended) {
      void proc.kill();
      throw new Error("Stopped.");
    }
    return new Promise<string>((resolve, reject) => {
      this.current = { text: "", onText, failure: {}, resolve, reject };
      this.watch();
      if (!proc.send(text)) this.fail("Claude Code isn't answering.");
    });
  }

  end(): void {
    if (this.ended) return;
    this.ended = true;
    this.fail("Stopped.");
    void this.proc?.then((p) => p.kill()).catch(() => {});
  }

  private watch(): void {
    const r = this.current!;
    clearTimeout(r.timer);
    r.timer = setTimeout(() => {
      this.fail("Claude is taking too long. Try again.");
      this.end();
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
    } else if (ev.kind === "api-error") Object.assign(r.failure, { code: ev.code, text: ev.text });
    else if (ev.kind === "rate-limit") {
      if (ev.resetsAt && ev.status !== "allowed") r.failure.resetsAt = ev.resetsAt;
    } else if (ev.kind === "result") {
      if (ev.isError) return this.fail(describeFailure({ ...r.failure, text: r.failure.text || ev.text }));
      this.current = undefined;
      clearTimeout(r.timer);
      r.resolve(r.text);
    }
  }
}
