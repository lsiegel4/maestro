// Voice typing: the student's speech becomes text, on this computer.
//
// The browser only records. It streams the mic to Maestro's server as 16 kHz PCM over the
// app's own local connection; the server runs the speech model (server/speech-model.ts) and
// streams text back. Audio never leaves the computer, and any browser that can record works.

import { VOICE_SAMPLE_RATE, type ClientMsg, type ServerMsg } from "../../shared/protocol";

export type VoiceMsg = Extract<ServerMsg, { t: "voice.preparing" | "voice.ready" | "voice.text" | "voice.end" }>;

/** How listen() talks to the server: the app's connection, or a stand-in in tests. */
export interface VoiceLink {
  send(msg: ClientMsg): boolean;
  /** Messages for one voice session. If the connection drops, it gets a voice.end. */
  subscribe(voiceId: string, fn: (msg: VoiceMsg) => void): () => void;
}

/** Whether this browser can record for voice typing. */
export function canListen(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function" &&
    typeof window.AudioContext === "function" &&
    typeof window.AudioWorkletNode === "function"
  );
}

/** How long the mic stays on with nothing new heard before it turns itself off. */
export const SILENCE_MS = 30_000;
/** After the mic turns off, how long to wait for the last words. */
export const FINISH_MS = 4_000;
/** Audio is sent in pieces of this many samples (100 ms). */
const CHUNK = VOICE_SAMPLE_RATE / 10;

export const VOICE_ERRORS = {
  denied: "Maestro can't use your microphone. Allow it from the icon at the end of your browser's address bar, then try again.",
  blockedBySystem:
    "Your computer is blocking the browser from the microphone. On a Mac, turn it on in System Settings › Privacy & Security › Microphone, then try again.",
  noMic: "No microphone found. Plug one in, or check your computer's sound settings.",
  busy: "Another app is using the microphone. Close it and try again.",
  offline: "Not connected to Maestro right now. Try again in a moment.",
  failed: "Voice typing stopped unexpectedly. Try again.",
} as const;

/** Puts spoken text between what was before and after the cursor, with spaces as needed. */
export function insertSpeech(before: string, spoken: string, after: string): { value: string; caret: number } {
  const lead = before && spoken && !/\s$/.test(before) ? " " : "";
  const trail = after && spoken && !/^\s/.test(after) ? " " : "";
  const head = before + lead + spoken;
  return { value: head + trail + after, caret: head.length };
}

/** Turns mic audio at any rate above 16 kHz into 16 kHz 16-bit samples (averaging each step). */
export class Downsampler {
  private sum = 0;
  private count = 0;
  private pos = 0;

  constructor(private readonly ratio: number) {
    if (!(ratio >= 1)) throw new Error("Downsampler needs an input rate of at least 16 kHz");
  }

  push(input: Float32Array): Int16Array {
    const out = new Int16Array(Math.ceil(input.length / this.ratio) + 1);
    let n = 0;
    for (let i = 0; i < input.length; i++) {
      this.sum += input[i]!;
      this.count++;
      this.pos += 1;
      if (this.pos >= this.ratio) {
        this.pos -= this.ratio;
        const v = Math.max(-1, Math.min(1, this.sum / this.count));
        out[n++] = Math.round(v * 32767);
        this.sum = 0;
        this.count = 0;
      }
    }
    return out.subarray(0, n);
  }
}

/** 16-bit samples as little-endian bytes, base64. */
export function pcmToBase64(samples: Int16Array): string {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  samples.forEach((s, i) => view.setInt16(i * 2, s, true));
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// Runs in the audio thread: hands the mic's samples to the page in batches.
const WORKLET = `
class MaestroMic extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(2048); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === this.buf.length) { this.port.postMessage(this.buf); this.buf = new Float32Array(2048); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor("maestro-mic", MaestroMic);
`;

export interface ListenOptions {
  /** The speech model is downloading (first use only). Bytes. */
  onPreparing(done: number, total: number): void;
  /** The mic is open. */
  onStart(): void;
  /** Everything heard so far, including words still being worked out. */
  onText(text: string): void;
  /** Listening is over; with a message for the student if it failed. Called once. */
  onEnd(error?: string): void;
}

export interface Listening {
  /** Mic off now. The last words may still arrive (onText), then onEnd. */
  stop(): void;
  /** Mic off now, and no more callbacks. */
  cancel(): void;
}

/**
 * Starts voice typing: asks the server for the speech model, opens the mic, and streams.
 * Runs until stop(), cancel(), an error, or SILENCE_MS with nothing new heard.
 * Callbacks never fire synchronously.
 */
export function listen(o: ListenOptions, link: VoiceLink): Listening {
  const voiceId = crypto.randomUUID();
  let ended = false;
  let stopping = false;
  let silence: ReturnType<typeof setTimeout> | undefined;
  let finishing: ReturnType<typeof setTimeout> | undefined;
  let mic: { stream: MediaStream; ctx: AudioContext; node: AudioWorkletNode; url: string } | null = null;
  let pending: Int16Array[] = [];
  let pendingLen = 0;
  let unsubscribe = () => {};

  const flush = () => {
    if (!pendingLen) return;
    const all = new Int16Array(pendingLen);
    let at = 0;
    for (const p of pending) {
      all.set(p, at);
      at += p.length;
    }
    pending = [];
    pendingLen = 0;
    link.send({ t: "voice.audio", voiceId, pcm: pcmToBase64(all) });
  };

  const micOff = () => {
    if (!mic) return;
    const m = mic;
    mic = null;
    m.node.port.onmessage = null;
    m.node.disconnect();
    m.stream.getTracks().forEach((t) => t.stop());
    void m.ctx.close().catch(() => {});
    URL.revokeObjectURL(m.url);
  };

  const finish = (error?: string) => {
    if (ended) return;
    ended = true;
    clearTimeout(silence);
    clearTimeout(finishing);
    micOff();
    unsubscribe();
    o.onEnd(error);
  };

  const quiet = () => {
    clearTimeout(silence);
    silence = setTimeout(() => handle.stop(), SILENCE_MS);
  };

  const openMic = async () => {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (err) {
      link.send({ t: "voice.stop", voiceId });
      return finish(micError(err));
    }
    if (ended || stopping) return stream.getTracks().forEach((t) => t.stop());
    const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
    try {
      const ctx = new AudioContext();
      mic = { stream, ctx, node: null as unknown as AudioWorkletNode, url };
      await ctx.audioWorklet.addModule(url);
      if (ended || stopping || !mic) return micOff();
      const node = new AudioWorkletNode(ctx, "maestro-mic");
      mic.node = node;
      const down = new Downsampler(ctx.sampleRate / VOICE_SAMPLE_RATE);
      node.port.onmessage = (e: MessageEvent<Float32Array>) => {
        const s = down.push(e.data);
        pending.push(s);
        pendingLen += s.length;
        if (pendingLen >= CHUNK) flush();
      };
      ctx.createMediaStreamSource(stream).connect(node);
      await ctx.resume();
    } catch {
      micOff();
      stream.getTracks().forEach((t) => t.stop());
      link.send({ t: "voice.stop", voiceId });
      return finish(VOICE_ERRORS.failed);
    }
    quiet();
    o.onStart();
  };

  const onMsg = (msg: VoiceMsg) => {
    if (ended) return;
    switch (msg.t) {
      case "voice.preparing":
        return o.onPreparing(msg.done, msg.total);
      case "voice.ready":
        if (stopping) return;
        void openMic();
        return;
      case "voice.text":
        o.onText(msg.text);
        if (!stopping) quiet();
        return;
      case "voice.end":
        return finish(msg.error);
    }
  };

  const handle: Listening = {
    stop() {
      if (ended || stopping) return;
      stopping = true;
      clearTimeout(silence);
      flush();
      micOff();
      link.send({ t: "voice.stop", voiceId });
      finishing = setTimeout(() => finish(), FINISH_MS);
    },
    cancel() {
      if (ended) return;
      if (!stopping) link.send({ t: "voice.stop", voiceId });
      ended = true;
      clearTimeout(silence);
      clearTimeout(finishing);
      micOff();
      unsubscribe();
    },
  };

  void Promise.resolve().then(() => {
    if (ended) return;
    unsubscribe = link.subscribe(voiceId, onMsg);
    if (!link.send({ t: "voice.start", voiceId })) finish(VOICE_ERRORS.offline);
  });
  return handle;
}

function micError(err: unknown): string {
  const e = err as { name?: string; message?: string } | null;
  switch (e?.name) {
    case "NotAllowedError":
    case "SecurityError":
      return /system/i.test(e.message ?? "") ? VOICE_ERRORS.blockedBySystem : VOICE_ERRORS.denied;
    case "NotFoundError":
    case "OverconstrainedError":
      return VOICE_ERRORS.noMic;
    case "NotReadableError":
      return VOICE_ERRORS.busy;
    default:
      return VOICE_ERRORS.failed;
  }
}
