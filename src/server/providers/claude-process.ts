// One persistent `claude -p` stream-json child process for one Maestro session.
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { ClaudeStreamParser, type StreamEvent } from "./claude-stream.js";
import { buildClaudeArgs, type ClaudeArgsOptions } from "./claude-code.js";

export type UserContent =
  | string
  | Array<
      | { type: "text"; text: string }
      | { type: "image"; source: { type: "base64"; media_type: "image/png" | "image/jpeg" | "image/webp"; data: string } }
    >;

export interface ExitInfo {
  code: number | null;
  signal: NodeJS.Signals | null;
  /** Last few KB of stderr, for error messages. */
  stderr: string;
  /** Set when the process could not be started at all (e.g. ENOENT). */
  spawnError?: string;
}

export interface ClaudeProcessOptions extends ClaudeArgsOptions {
  bin: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  onEvent: (ev: StreamEvent) => void;
  onExit: (info: ExitInfo) => void;
}

const STDERR_TAIL = 4096;

export class ClaudeProcess {
  readonly model: ClaudeArgsOptions["model"];
  readonly effort: ClaudeArgsOptions["effort"];
  readonly resume: boolean;
  /** Folders this process may read (fixed at launch). */
  readonly readDirs: string[];
  private child: ChildProcess;
  private parser = new ClaudeStreamParser();
  private stderrTail = "";
  private exited = false;
  private exitWaiters: Array<() => void> = [];
  private killTimers: NodeJS.Timeout[] = [];

  constructor(private opts: ClaudeProcessOptions) {
    this.model = opts.model;
    this.effort = opts.effort;
    this.resume = opts.resume;
    this.readDirs = opts.readDirs ?? [];
    this.child = spawn(opts.bin, buildClaudeArgs(opts), {
      cwd: opts.cwd,
      env: opts.env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    this.child.stdout!.setEncoding("utf8");
    this.child.stderr!.setEncoding("utf8");
    this.child.stdout!.on("data", (chunk: string) => {
      for (const ev of this.parser.feed(chunk)) opts.onEvent(ev);
    });
    this.child.stderr!.on("data", (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-STDERR_TAIL);
    });
    // Writing to a dead process must not crash the server.
    this.child.stdin!.on("error", () => {});
    this.child.on("error", (err) => this.finish({ code: null, signal: null, stderr: this.stderrTail, spawnError: err.message }));
    this.child.on("exit", (code, signal) => this.finish({ code, signal, stderr: this.stderrTail }));
  }

  get alive(): boolean {
    return !this.exited;
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  get stderr(): string {
    return this.stderrTail;
  }

  private finish(info: ExitInfo): void {
    if (this.exited) return;
    this.exited = true;
    for (const t of this.killTimers) clearTimeout(t);
    this.opts.onExit(info);
    for (const w of this.exitWaiters.splice(0)) w();
  }

  private write(obj: unknown): boolean {
    if (this.exited || !this.child.stdin || this.child.stdin.destroyed) return false;
    this.child.stdin.write(JSON.stringify(obj) + "\n");
    return true;
  }

  send(content: UserContent): boolean {
    return this.write({ type: "user", message: { role: "user", content } });
  }

  /** Asks the CLI to stop the current turn (same control request the Agent SDK uses). */
  interrupt(): boolean {
    return this.write({ type: "control_request", request_id: `interrupt-${randomUUID()}`, request: { subtype: "interrupt" } });
  }

  /** Graceful: close stdin so the CLI finishes and exits; escalate if it lingers. */
  stop(): Promise<void> {
    if (this.exited) return Promise.resolve();
    const done = new Promise<void>((r) => this.exitWaiters.push(r));
    this.child.stdin?.end();
    this.killTimers.push(setTimeout(() => this.kill(), 2000).unref());
    return done;
  }

  /** Immediate: SIGTERM, then SIGKILL if needed. */
  kill(): Promise<void> {
    if (this.exited) return Promise.resolve();
    const done = new Promise<void>((r) => this.exitWaiters.push(r));
    this.child.kill("SIGTERM");
    this.killTimers.push(setTimeout(() => !this.exited && this.child.kill("SIGKILL"), 3000).unref());
    return done;
  }
}
