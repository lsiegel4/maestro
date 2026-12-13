// Manual end-to-end check against the real Claude Code CLI (uses your Claude plan; ~5 short Haiku turns).
//   npx tsx src/server/e2e.ts
// Starts the server on a spare port with a throwaway MAESTRO_HOME, creates a Haiku session, sends two
// messages, sends a sketch, interrupts a long reply, restarts the server, resumes, and checks memory.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { WebSocket } from "ws";
import type { ChatMessage, ClientMsg, ServerMsg, SessionSummary } from "../shared/protocol.js";

const HOME = join(tmpdir(), "maestro-e2e");
const results: string[] = [];
let failures = 0;
const check = (ok: boolean, label: string) => {
  if (!ok) failures++;
  results.push(`${ok ? "PASS" : "FAIL"}  ${label}`);
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
};

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });
}

function startServer(port: number): Promise<ChildProcess> {
  const child = spawn(process.execPath, ["--import", "tsx", "src/server/index.ts"], {
    env: { ...process.env, MAESTRO_HOME: HOME, MAESTRO_PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stderr!.on("data", (d) => process.stderr.write(`  [server:err] ${d}`));
  return new Promise((resolve, reject) => {
    child.stdout!.on("data", (d: Buffer) => {
      for (const line of d.toString().split("\n").filter(Boolean)) console.log(`  [server] ${line}`);
      if (d.toString().includes("Maestro is running")) resolve(child);
    });
    child.on("exit", (code) => reject(new Error(`server exited early (${code})`)));
  });
}

function stopServer(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    child.once("exit", () => resolve());
    child.kill("SIGTERM");
  });
}

class Client {
  ws: WebSocket;
  inbox: ServerMsg[] = [];
  private waiters: Array<() => void> = [];
  constructor(url: string, origin: string) {
    this.ws = new WebSocket(url, { origin });
    this.ws.on("message", (d) => {
      this.inbox.push(JSON.parse(d.toString()) as ServerMsg);
      for (const w of this.waiters.splice(0)) w();
    });
  }
  open(): Promise<void> {
    return new Promise((res, rej) => {
      this.ws.once("open", () => res());
      this.ws.once("error", rej);
    });
  }
  send(msg: ClientMsg) {
    this.ws.send(JSON.stringify(msg));
  }
  /** Waits for (and removes) the first message matching pred. */
  async next<T extends ServerMsg>(pred: (m: ServerMsg) => m is T, timeoutMs?: number): Promise<T>;
  async next(pred: (m: ServerMsg) => boolean, timeoutMs?: number): Promise<ServerMsg>;
  async next(pred: (m: ServerMsg) => boolean, timeoutMs = 60_000): Promise<ServerMsg> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const i = this.inbox.findIndex(pred);
      if (i >= 0) return this.inbox.splice(i, 1)[0]!;
      const left = deadline - Date.now();
      if (left <= 0) throw new Error("timed out waiting for server message");
      await new Promise<void>((r) => {
        const t = setTimeout(r, left);
        this.waiters.push(() => (clearTimeout(t), r()));
      });
    }
  }
  close() {
    this.ws.close();
  }
}

type Done = Extract<ServerMsg, { t: "tutor.done" }>;
const isT = <K extends ServerMsg["t"]>(t: K) => (m: ServerMsg): m is Extract<ServerMsg, { t: K }> => m.t === t;

/** Sends a message and collects the streamed tutor reply. */
async function turn(c: Client, sessionId: string, text: string, opts: { meta?: ChatMessage["meta"] } = {}) {
  c.send({ t: "message.send", sessionId, text, meta: opts.meta });
  await c.next((m) => m.t === "message.added" && m.message.role === "user");
  const added = await c.next((m): m is Extract<ServerMsg, { t: "message.added" }> => m.t === "message.added" && m.message.role === "tutor");
  const id = added.message.id;
  let text2 = "";
  let deltas = 0;
  for (;;) {
    const m = await c.next((m) => (m.t === "tutor.delta" && m.messageId === id) || (m.t === "tutor.done" && m.messageId === id) || m.t === "error");
    if (m.t === "error") throw new Error(`server error: ${m.message}`);
    if (m.t === "tutor.delta") {
      text2 += m.text;
      deltas++;
      continue;
    }
    const done = m as Done;
    return { text: text2, deltas, done };
  }
}

function redPng(): string {
  const crcT = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcT[(c ^ x) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(32, 0);
  ihdr.writeUInt32BE(32, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: 32 }, () => [220, 30, 30]).flat())]);
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.concat(Array(32).fill(row)))), chunk("IEND", Buffer.alloc(0))]);
  return "data:image/png;base64," + png.toString("base64");
}

const fmt = (d: Done) => `ttft=${d.timing?.ttftMs ?? "-"}ms total=${d.timing?.totalMs ?? "-"}ms`;
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 140);

async function main() {
  rmSync(HOME, { recursive: true, force: true }); // fresh DB (the workspace path stays stable)
  mkdirSync(HOME, { recursive: true });
  const port = await freePort();
  const url = `ws://127.0.0.1:${port}/ws`;
  const origin = `http://127.0.0.1:${port}`;
  console.log(`MAESTRO_HOME=${HOME} port=${port}`);
  let server = await startServer(port);

  // Security: a foreign origin is refused.
  const evil = new WebSocket(url, { origin: "https://evil.example" });
  const evilResult = await new Promise<string>((r) => {
    evil.on("open", () => r("open"));
    evil.on("unexpected-response", (_req, res) => r(String(res.statusCode)));
    evil.on("error", () => r("error"));
  });
  check(evilResult === "403", `foreign Origin rejected (${evilResult})`);

  let c = new Client(url, origin);
  await c.open();
  c.send({ t: "hello" });
  const prov = await c.next(isT("providers"));
  const p = prov.providers[0]!;
  check(p.installed && p.loggedIn, `provider: installed=${p.installed} loggedIn=${p.loggedIn} version=${p.version} plan=${p.plan}${p.problem ? ` problem=${p.problem}` : ""}`);
  check(!JSON.stringify(prov).includes("@"), "provider status carries no email");
  await c.next(isT("sessions"));

  c.send({ t: "session.create", model: "haiku", effort: "off" });
  const created = await c.next(isT("session.created"));
  const sid = created.session.id;
  await c.next(isT("session.state"));
  const warm = await c.next((m) => m.t === "session.status" && m.sessionId === sid && m.warm);
  check(!!warm, "session pre-warmed after create");
  await new Promise((r) => setTimeout(r, 2000)); // the user reads/types; process finishes booting

  const t1 = await turn(c, sid, "Short test, one sentence replies please. My name is Ada and my favorite number is 42. Greet me by name.");
  check(t1.done.status === "done" && t1.text.length > 0, `turn 1 ${fmt(t1.done)} deltas=${t1.deltas} | ${oneLine(t1.text)}`);
  const t2 = await turn(c, sid, "Is 1/2 + 1/4 equal to 2/6? One sentence.");
  check(t2.done.status === "done" && t2.text.length > 0, `turn 2 ${fmt(t2.done)} deltas=${t2.deltas} | ${oneLine(t2.text)}`);
  const sessions = c.inbox.filter(isT("sessions")).at(-1)?.sessions as SessionSummary[] | undefined;
  check(!!sessions?.find((s) => s.id === sid && s.title.startsWith("Short test")), `title from first message: "${sessions?.find((s) => s.id === sid)?.title}"`);

  const t3 = await turn(c, sid, "What color is my sketch? Answer with one word.", { meta: { kind: "sketch", image: redPng(), display: "(sketch)" } });
  check(t3.done.status === "done" && /red/i.test(t3.text), `image turn ${fmt(t3.done)} | ${oneLine(t3.text)}`);

  // Busy guard + interrupt.
  const longAsk = "Write a very long numbered list: the numbers 1 to 300, each on its own line with a fraction equal to one half.";
  c.send({ t: "message.send", sessionId: sid, text: longAsk });
  c.send({ t: "message.send", sessionId: sid, text: "second message while busy" });
  const busy = await c.next((m) => m.t === "error" && m.sessionId === sid, 10_000);
  check(busy.t === "error" && /still answering/.test(busy.message), `busy guard: "${busy.t === "error" ? busy.message : ""}"`);
  // Re-collect the long turn's stream (it was sent above), then interrupt after the first delta.
  await c.next((m) => m.t === "message.added" && m.message.role === "user");
  const tutorAdded = await c.next((m): m is Extract<ServerMsg, { t: "message.added" }> => m.t === "message.added" && m.message.role === "tutor");
  const firstDelta = await c.next((m) => m.t === "tutor.delta" && m.messageId === tutorAdded.message.id);
  const interruptAt = performance.now();
  c.send({ t: "turn.interrupt", sessionId: sid });
  const t4done = (await c.next((m) => m.t === "tutor.done" && m.messageId === tutorAdded.message.id)) as Done;
  const stopMs = Math.round(performance.now() - interruptAt);
  check(t4done.status === "interrupted", `interrupt -> status=${t4done.status} in ${stopMs}ms (first delta "${oneLine(firstDelta.t === "tutor.delta" ? firstDelta.text : "")}")`);

  // Restart the server: processes die, the session must resume from the CLI transcript.
  c.close();
  await stopServer(server);
  server = await startServer(port);
  c = new Client(url, origin);
  await c.open();
  c.send({ t: "hello" });
  const s2 = await c.next(isT("sessions"));
  check(s2.sessions.some((s) => s.id === sid), "session listed after restart");
  c.send({ t: "session.open", sessionId: sid });
  const state = await c.next(isT("session.state"));
  const statuses = state.messages.map((m) => `${m.role[0]}:${m.status}`).join(" ");
  const interrupted = state.messages.find((m) => m.status === "interrupted");
  check(state.messages.length === 8 && !!interrupted && interrupted.text.length > 0, `history persisted: ${state.messages.length} messages [${statuses}], partial text kept (${interrupted?.text.length ?? 0} chars)`);
  check(!!state.messages.find((m) => m.meta?.image), "sketch image persisted in meta");
  await c.next((m) => m.t === "session.status" && m.sessionId === sid && m.warm, 10_000);
  await new Promise((r) => setTimeout(r, 2000));
  const t5 = await turn(c, sid, "No question back this time: what is my name and my favorite number? One line.");
  check(t5.done.status === "done" && /ada/i.test(t5.text) && /42/.test(t5.text), `resumed memory ${fmt(t5.done)} | ${oneLine(t5.text)}`);

  c.close();
  await stopServer(server);
  console.log("\n" + results.join("\n"));
  console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
  process.exit(failures ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
