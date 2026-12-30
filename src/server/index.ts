// Maestro local server: serves the UI and a WebSocket at /ws that drives the user's own
// Claude Code CLI. Binds to 127.0.0.1 only.
import { realpathSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { pathToFileURL } from "node:url";
import { WebSocketServer, WebSocket } from "ws";
import type { ServerMsg } from "../shared/protocol.js";
import { dbPath, serverPort, workspaceDir } from "./config.js";
import { Store } from "./db.js";
import { createStaticHandler, defaultWebRoot } from "./http.js";
import { isAllowedHost, isAllowedOrigin } from "./security.js";
import { clearStaging } from "./materials.js";
import { createHookHandler, HOOK_PATH } from "./hook.js";
import { createToolHandler, TOOL_PATH } from "./pictures.js";
import { MaestroService } from "./service.js";
import { parseClientMsg } from "./validate.js";

export interface StartOptions {
  /** 0 picks a free port. Defaults to MAESTRO_PORT or 4317. */
  port?: number;
  webRoot?: string;
  log?: (line: string) => void;
}

export interface RunningServer {
  url: string;
  port: number;
  service: MaestroService;
  close(): Promise<void>;
}

const HOST = "127.0.0.1";

export async function startServer(opts: StartOptions = {}): Promise<RunningServer> {
  const log = opts.log ?? ((l: string) => console.log(l));
  const store = new Store(dbPath());
  const sockets = new Set<WebSocket>();
  const broadcast = (msg: ServerMsg) => {
    const data = JSON.stringify(msg);
    for (const ws of sockets) if (ws.readyState === WebSocket.OPEN) ws.send(data);
  };
  clearStaging();
  const service = new MaestroService({ store, workspace: workspaceDir(), broadcast, log });

  const serveStatic = createStaticHandler(opts.webRoot ?? defaultWebRoot());
  const serveTool = createToolHandler((key, article) => service.lookUpPicture(key, article), (key) => service.knowsToolKey(key));
  const serveHook = createHookHandler((ev) => service.onHook(ev));
  const server = createServer((req, res) => {
    const serve = req.url === HOOK_PATH ? serveHook : req.url?.startsWith(TOOL_PATH) ? serveTool : undefined;
    if (!serve) return serveStatic(req, res);
    serve(req, res).catch(() => res.destroy());
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });
  let port = opts.port ?? serverPort();

  server.on("upgrade", (req, socket, head) => {
    const path = (req.url ?? "").split("?")[0];
    const reject = (status: string) => {
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    };
    if (path !== "/ws") return reject("404 Not Found");
    // Another website (or a DNS-rebound hostname) must not reach the user's Claude account.
    if (!isAllowedHost(req.headers.host) || !isAllowedOrigin(req.headers.origin, port)) {
      log(`[maestro] rejected WebSocket from origin=${req.headers.origin ?? "-"} host=${req.headers.host ?? "-"}`);
      return reject("403 Forbidden");
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  wss.on("connection", (ws) => {
    sockets.add(ws);
    const reply = (msg: ServerMsg) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(msg));
    ws.on("message", (data, isBinary) => {
      if (isBinary) return reply({ t: "error", message: "Binary frames are not supported." });
      const parsed = parseClientMsg(data.toString());
      if (!parsed.ok) return reply({ t: "error", message: parsed.error });
      service.handle(parsed.msg, reply).catch((err: unknown) => {
        log(`[maestro] error handling ${parsed.msg.t}: ${err instanceof Error ? err.stack : String(err)}`);
        reply({ t: "error", message: "Something went wrong on the Maestro server.", sessionId: "sessionId" in parsed.msg ? parsed.msg.sessionId : undefined });
      });
    });
    ws.on("close", () => sockets.delete(ws));
    ws.on("error", () => sockets.delete(ws));
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, HOST, () => {
      server.off("error", reject);
      resolve();
    });
  });
  port = (server.address() as AddressInfo).port;
  const url = `http://${HOST}:${port}`;
  service.toolBase = url + TOOL_PATH;

  let closing: Promise<void> | undefined;
  const close = () =>
    (closing ??= (async () => {
      for (const ws of sockets) ws.terminate();
      wss.close();
      await new Promise<void>((r) => server.close(() => r()));
      await service.shutdown();
      store.close();
    })());

  return { url, port, service, close };
}

/** Starts the server, logs where it runs, and shuts down cleanly on Ctrl-C / SIGTERM. */
export async function runMain(opts: StartOptions = {}): Promise<RunningServer> {
  let running: RunningServer;
  try {
    running = await startServer(opts);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EADDRINUSE") {
      const port = opts.port ?? serverPort();
      console.error(`Port ${port} is already in use. Is Maestro already running at http://${HOST}:${port}? Otherwise set MAESTRO_PORT.`);
      process.exit(1);
    }
    throw err;
  }
  console.log(`Maestro is running at ${running.url}`);
  void running.service.providers().then(([p]) => {
    if (!p) return;
    console.log(p.problem ? `Claude Code: ${p.problem}` : `Claude Code ${p.version ?? ""} - signed in${p.plan ? ` (${p.plan})` : ""}`);
  });
  const stop = () => {
    void running.close().finally(() => process.exit(0));
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  return running;
}

function isMain(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isMain()) await runMain();
