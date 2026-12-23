// Claude Code provider: find the user's own `claude` binary, check version and login,
// and build the isolated command line Maestro runs it with. We never read or touch the
// user's credentials; the CLI does its own auth.
import { execFile, spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { PICTURE_TOOL, TOOL_SERVER } from "../pictures.js";
import { MODEL_OPTIONS, type Effort, type ModelId, type ProviderStatus } from "../../shared/protocol.js";

const IS_WINDOWS = process.platform === "win32";
const BIN_NAME = IS_WINDOWS ? "claude.exe" : "claude";

export const INSTALL_HINT = IS_WINDOWS
  ? "Install Claude Code: run `irm https://claude.ai/install.ps1 | iex` in PowerShell, then press Check again."
  : "Install Claude Code: run `curl -fsSL https://claude.ai/install.sh | bash` in a terminal, then press Check again.";
export const LOGIN_HINT = "Or sign in from a terminal: run `claude auth login`, then press Check again.";

/**
 * Reasoning effort per UI level. The current Claude models (Haiku/Sonnet/Opus 5.5) always use
 * adaptive thinking: the CLI refuses to turn thinking off for them ("rejects_disabled_thinking"),
 * so `--effort` is the only lever. "off" uses the lowest effort; the model then rarely thinks.
 */
export const EFFORT_FLAG: Record<Effort, string> = { off: "low", low: "medium", medium: "high", high: "xhigh" };

function isExecutable(path: string): boolean {
  try {
    accessSync(path, IS_WINDOWS ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** PATH first, then the usual install locations (GUI launches often have a minimal PATH). */
export function findClaudeBinary(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const dirs = (env.PATH ?? "").split(delimiter).filter(Boolean);
  const home = homedir();
  const fallbacks = [
    join(home, ".local", "bin", BIN_NAME),
    join(home, ".claude", "local", BIN_NAME),
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude",
  ];
  for (const candidate of [...dirs.map((d) => join(d, BIN_NAME)), ...fallbacks]) {
    if (isExecutable(candidate)) return candidate;
  }
  return undefined;
}

/**
 * Environment for the child: drop variables that a parent Claude Code session exports
 * (running Maestro from inside Claude Code would otherwise leak its effort, session ids,
 * messaging socket and entrypoint into ours). Keeps auth/proxy/provider settings untouched.
 */
const INHERITED_SESSION_VARS =
  /^(CLAUDECODE|CLAUDE_CODE_ENTRYPOINT|CLAUDE_CODE_SESSION_\w+|CLAUDE_CODE_CHILD_\w+|CLAUDE_CODE_MESSAGING_\w+|CLAUDE_CODE_TASK_LIST_ID|CLAUDE_CODE_EXECPATH|CLAUDE_CODE_EFFORT_LEVEL|CLAUDE_CODE_DISABLE_THINKING|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_AGENT_SDK_VERSION|MAX_THINKING_TOKENS|T3CODE_\w+)$/;

export function childEnv(base: NodeJS.ProcessEnv = process.env, opts: { dropApiKey?: boolean } = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) if (!INHERITED_SESSION_VARS.test(k)) env[k] = v;
  // Claude Code prefers ANTHROPIC_API_KEY over the subscription login. When the user has a
  // subscription login, a stray (often stale) key in their shell would silently bill the key or
  // fail with "Invalid API key", so it is left out.
  if (opts.dropApiKey) delete env.ANTHROPIC_API_KEY;
  // The server-side "advisor" tool would let the tutor consult Opus mid-reply: slower and costly.
  env.CLAUDE_CODE_DISABLE_ADVISOR_TOOL = "1";
  return env;
}

export interface ClaudeArgsOptions {
  model: ModelId;
  effort: Effort;
  systemPrompt: string;
  claudeSessionId: string;
  /** Continue an existing CLI conversation (--resume) instead of starting it (--session-id). */
  resume: boolean;
  /** Folders the tutor may read and search: the chat's attached files and the folders the student
   *  shared. Empty or unset: no file tools at all. */
  readDirs?: string[];
  /** Address of Maestro's own picture tool for this process (see pictures.ts). */
  toolUrl?: string;
}

/** Files the tutor may never read in a shared folder, even when asked: keys, tokens, passwords and
 *  git's internals (a remote's URL can hold a token). Grep and Glob skip them too. */
export const SECRET_FILES = [
  "**/.env",
  "**/.env.*",
  "**/*.pem",
  "**/*.key",
  "**/*.p12",
  "**/*.pfx",
  "**/*.keystore",
  "**/*.jks",
  "**/id_rsa*",
  "**/id_dsa*",
  "**/id_ecdsa*",
  "**/id_ed25519*",
  "**/.npmrc",
  "**/.pypirc",
  "**/.netrc",
  "**/.git-credentials",
  "**/.htpasswd",
  "**/credentials.json",
  "**/.credentials.json",
  "**/*.tfstate",
  "**/.git/**",
  "**/.ssh/**",
  "**/.aws/**",
  "**/.gnupg/**",
  "**/.docker/**",
  "**/.kube/**",
  "**/.claude/**",
].map((p) => `Read(${p})`);

/** Persistent stream-json process, isolated from the user's settings, hooks, plugins, MCP and tools.
 *  Its only tool, unless it may read files, is Maestro's own picture lookup. */
export function buildClaudeArgs(o: ClaudeArgsOptions): string[] {
  return [
    "-p",
    "--input-format", "stream-json",
    "--output-format", "stream-json",
    "--include-partial-messages",
    "--verbose",
    "--model", o.model,
    "--effort", EFFORT_FLAG[o.effort],
    "--system-prompt", o.systemPrompt,
    // Re-render the prompt on every request so resumed sessions pick up prompt updates.
    "--system-prompt-snapshot", "off",
    // Read-only file tools only for a chat with student files or shared folders, confined to those
    // (and the empty workspace); anything that would need permission is denied, never asked.
    ...(o.readDirs?.length
      ? ["--tools", "Read,Grep,Glob", "--restricted", "--permission-prompts", "none", "--add-dir", ...o.readDirs, "--disallowedTools", ...SECRET_FILES]
      : ["--tools", ""]),
    ...(o.toolUrl
      ? ["--mcp-config", JSON.stringify({ mcpServers: { [TOOL_SERVER]: { type: "http", url: o.toolUrl } } }), "--allowedTools", PICTURE_TOOL]
      : []),
    "--strict-mcp-config",
    "--disable-slash-commands",
    "--setting-sources", "",
    ...(o.resume ? ["--resume", o.claudeSessionId] : ["--session-id", o.claudeSessionId]),
  ];
}

// ---- detection ----

function run(bin: string, args: string[], cwd: string, env = childEnv()): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(bin, args, { cwd, env, timeout: 15_000, maxBuffer: 1 << 20, windowsHide: true }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as NodeJS.ErrnoException & { code?: unknown }).code === "number" ? ((err as any).code as number) : 1) : 0;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

export interface ClaudeDetection {
  status: ProviderStatus;
  bin?: string;
  /** Environment for every Claude Code child process (see childEnv). */
  env: NodeJS.ProcessEnv;
}

export async function detectClaudeCode(cwd: string): Promise<ClaudeDetection> {
  const status: ProviderStatus = { id: "claude-code", label: "Claude Code", installed: false, loggedIn: false, models: MODEL_OPTIONS };
  const bin = findClaudeBinary();
  const subscriptionEnv = childEnv(process.env, { dropApiKey: true });
  if (!bin) return { status: { ...status, problem: INSTALL_HINT }, env: subscriptionEnv };

  // Check the subscription login with any API key out of the way.
  const [version, auth] = await Promise.all([run(bin, ["--version"], cwd), run(bin, ["auth", "status"], cwd, subscriptionEnv)]);
  status.installed = version.code === 0 || auth.stdout.trim().startsWith("{");
  if (!status.installed) return { status: { ...status, problem: INSTALL_HINT }, env: subscriptionEnv };
  const v = /^\s*(\d+\.\d+\.\d+\S*)/.exec(version.stdout);
  if (v) status.version = v[1];

  // `claude auth status` prints JSON (and exits 1 when logged out). Only keep what the UI
  // needs: never forward the email or organization name.
  try {
    const info = JSON.parse(auth.stdout) as { loggedIn?: boolean; subscriptionType?: string | null };
    status.loggedIn = info.loggedIn === true;
    if (info.subscriptionType) status.plan = String(info.subscriptionType);
  } catch {
    status.loggedIn = false;
  }
  if (status.loggedIn) return { status: { ...status, billing: "subscription" }, bin, env: subscriptionEnv };
  // No subscription login: a user who runs Claude Code on an API key keeps using it.
  if (process.env.ANTHROPIC_API_KEY) return { status: { ...status, loggedIn: true, billing: "api-key" }, bin, env: childEnv() };
  return { status: { ...status, problem: LOGIN_HINT }, bin, env: subscriptionEnv };
}

export interface LoginHandle {
  /** Anthropic's sign-in URL as printed by the CLI (set once it appears). */
  url?: string;
  done: Promise<{ code: number | null }>;
  cancel(): void;
}

/**
 * Runs Claude Code's own `claude auth login --claudeai`: the CLI opens Anthropic's sign-in page
 * in the browser and receives the result itself. Maestro never sees credentials or codes; stdin
 * stays closed, so the "paste code" fallback is left to the terminal.
 */
export function startLogin(bin: string, cwd: string, env: NodeJS.ProcessEnv, onUrl: (url: string) => void, timeoutMs = 5 * 60_000): LoginHandle {
  const child = spawn(bin, ["auth", "login", "--claudeai"], { cwd, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  const handle: LoginHandle = {
    done: new Promise((resolve) => {
      child.on("exit", (code) => resolve({ code }));
      child.on("error", () => resolve({ code: 1 }));
    }),
    cancel: () => void child.kill(),
  };
  let out = "";
  const scan = (d: Buffer) => {
    out += d.toString();
    const m = /https:\/\/claude\.ai\/oauth\/authorize\S+/.exec(out);
    if (m && !handle.url) onUrl((handle.url = m[0]));
  };
  child.stdout.on("data", scan);
  child.stderr.on("data", scan);
  const timer = setTimeout(() => child.kill(), timeoutMs);
  void handle.done.then(() => clearTimeout(timer));
  return handle;
}
