// WebSocket client with automatic reconnect (exponential backoff with jitter).
// The socket implementation is swappable so the dev mock (?mock) can stand in for the
// real server without touching the global WebSocket (Vite's HMR uses it).

import type { ClientMsg, ServerMsg } from "../../shared/protocol";

export interface SocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(): void;
  onopen: ((ev: unknown) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
}

export type ConnState = "connecting" | "open" | "waiting";

export interface ConnectionHandlers {
  onMessage(msg: ServerMsg): void;
  onState(state: ConnState, info: { attempts: number }): void;
  /** Called on every successful (re)connect, after `hello` was sent. */
  onOpen(): void;
}

type SocketFactory = (url: string) => SocketLike;

let socketFactory: SocketFactory = (url) => new WebSocket(url) as unknown as SocketLike;

export function setSocketFactory(factory: SocketFactory): void {
  socketFactory = factory;
}

const OPEN = 1;
const BASE_DELAY = 300;
const MAX_DELAY = 8000;

export class Connection {
  private ws: SocketLike | null = null;
  private attempts = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private handlers: ConnectionHandlers | null = null;

  start(handlers: ConnectionHandlers): void {
    this.handlers = handlers;
    this.open();
    // Reconnect right away when the network or the tab comes back.
    window.addEventListener("online", () => this.retryNow());
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") this.retryNow();
    });
  }

  get isOpen(): boolean {
    return this.ws?.readyState === OPEN;
  }

  send(msg: ClientMsg): boolean {
    const ws = this.ws;
    if (!ws || ws.readyState !== OPEN) return false;
    ws.send(JSON.stringify(msg));
    return true;
  }

  /** Skip the backoff wait if we are currently waiting to reconnect. */
  retryNow(): void {
    if (this.ws || !this.handlers) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.open();
  }

  private open(): void {
    const h = this.handlers!;
    const proto = location.protocol === "https:" ? "wss" : "ws";
    let ws: SocketLike;
    try {
      ws = socketFactory(`${proto}://${location.host}/ws`);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    h.onState("connecting", { attempts: this.attempts });

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.attempts = 0;
      h.onState("open", { attempts: 0 });
      ws.send(JSON.stringify({ t: "hello" } satisfies ClientMsg));
      h.onOpen();
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws || typeof ev.data !== "string") return;
      let msg: ServerMsg;
      try {
        msg = JSON.parse(ev.data) as ServerMsg;
      } catch {
        return;
      }
      h.onMessage(msg);
    };
    ws.onerror = () => {
      // A close event always follows; reconnect is handled there.
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    const base = Math.min(MAX_DELAY, BASE_DELAY * 2 ** this.attempts);
    const delay = base * (0.75 + Math.random() * 0.5);
    this.attempts++;
    this.handlers!.onState("waiting", { attempts: this.attempts });
    this.timer = setTimeout(() => {
      this.timer = null;
      this.open();
    }, delay);
  }
}

export const connection = new Connection();
