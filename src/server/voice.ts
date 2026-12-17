// Voice typing sessions. The browser streams the student's speech here; the voice activity
// detector cuts it at pauses. While someone talks, the open stretch is re-transcribed a few
// times a second so words show up as they speak; at each pause that stretch gets its final
// transcription. Everything stays on this computer.

import type { ServerMsg } from "../shared/protocol.js";
import { SAMPLE_RATE, SPEECH_ERRORS, SpeechError, VAD_WINDOW, type SpeechEngine, type SpeechVad } from "./speech-model.js";

type Reply = (msg: ServerMsg) => void;

/** How often the open stretch of speech is re-transcribed while someone talks. */
const PARTIAL_EVERY_MS = 400;
/** Audio kept from before the detector noticed speech, so first syllables aren't cut. */
const LEAD_IN = Math.round(0.6 * SAMPLE_RATE);
/** Shortest stretch worth a live transcription. */
const MIN_PARTIAL = Math.round(0.3 * SAMPLE_RATE);
/** A session with no audio for this long is over (the tab closed or lost its connection). */
export const IDLE_MS = 15_000;
const MAX_SESSIONS = 4;

export function joinText(parts: readonly string[]): string {
  return parts
    .map((p) => p.trim())
    .filter(Boolean)
    .join(" ");
}

/** 16-bit little-endian PCM (base64) to floats in -1..1. */
export function decodePcm(b64: string): Float32Array {
  const bytes = Buffer.from(b64, "base64");
  const n = bytes.length >> 1;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = bytes.readInt16LE(i * 2) / 32768;
  return out;
}

/** One student talking: audio in, text out. */
export class VoiceSession {
  /** Audio not yet transcribed for good; buf[0] is sample `base` of the session. */
  private buf = new Float32Array(SAMPLE_RATE * 20);
  private len = 0;
  private base = 0;
  /** Samples handed to the detector so far. */
  private fed = 0;
  /** Where the speech now going on starts (with lead-in), or null in a pause. */
  private speechFrom: number | null = null;
  /** End of the last finished stretch: the next one can't reach back before it. */
  private lastEnd = 0;
  private finals: string[] = [];
  private partial = "";
  private sent = "";
  private work: Promise<void> = Promise.resolve();
  private queued = 0;
  /** Bumped by each final transcription: a live one started before it is stale. */
  private generation = 0;
  private lastPartial = -Infinity;
  private failed = false;

  constructor(
    private readonly engine: SpeechEngine,
    private readonly vad: SpeechVad,
    private readonly emit: (text: string) => void,
    private readonly onError: (err: unknown) => void,
    private readonly now: () => number = Date.now,
  ) {}

  push(samples: Float32Array): void {
    if (this.failed) return;
    this.append(samples);
    while (this.fed + VAD_WINDOW <= this.base + this.len) {
      this.vad.accept(this.slice(this.fed, this.fed + VAD_WINDOW));
      this.fed += VAD_WINDOW;
      for (const seg of this.vad.take()) this.finish(seg);
      if (this.vad.speaking() && this.speechFrom === null) this.speechFrom = Math.max(this.lastEnd, this.base, this.fed - LEAD_IN);
    }
    this.livePass();
  }

  /** Transcribes what's left and resolves once the last words are out. */
  async end(): Promise<void> {
    if (!this.failed) {
      this.vad.flush();
      for (const seg of this.vad.take()) this.finish(seg);
    }
    await this.work;
  }

  private finish(seg: { start: number; samples: Float32Array }) {
    const end = seg.start + seg.samples.length;
    this.lastEnd = Math.max(this.lastEnd, end);
    this.speechFrom = null;
    this.drop(Math.min(end, this.fed));
    this.enqueue(async () => {
      const text = await this.engine.transcribe(seg.samples);
      this.generation++;
      this.finals.push(text);
      this.partial = "";
      this.publish();
    });
  }

  private livePass() {
    const from = this.speechFrom;
    if (from === null || this.queued > 0 || this.now() - this.lastPartial < PARTIAL_EVERY_MS) return;
    const to = this.base + this.len;
    if (to - from < MIN_PARTIAL) return;
    this.lastPartial = this.now();
    const samples = this.slice(from, to);
    const gen = this.generation;
    this.enqueue(async () => {
      const text = await this.engine.transcribe(samples);
      if (gen !== this.generation || this.speechFrom === null) return;
      this.partial = text;
      this.publish();
    });
  }

  private enqueue(job: () => Promise<void>) {
    this.queued++;
    this.work = this.work
      .then(() => (this.failed ? undefined : job()))
      .catch((err: unknown) => {
        if (this.failed) return;
        this.failed = true;
        this.onError(err);
      })
      .finally(() => {
        this.queued--;
      });
  }

  private publish() {
    const text = joinText([...this.finals, this.partial]);
    if (text === this.sent) return;
    this.sent = text;
    this.emit(text);
  }

  private append(samples: Float32Array) {
    if (this.len + samples.length > this.buf.length) {
      const bigger = new Float32Array(Math.max(this.buf.length * 2, this.len + samples.length));
      bigger.set(this.buf.subarray(0, this.len));
      this.buf = bigger;
    }
    this.buf.set(samples, this.len);
    this.len += samples.length;
  }

  /** A copy of session samples [from, to). */
  private slice(from: number, to: number): Float32Array {
    return this.buf.slice(Math.max(0, from - this.base), to - this.base);
  }

  /** Forget audio before session sample `upTo`. */
  private drop(upTo: number) {
    const n = upTo - this.base;
    if (n <= 0) return;
    this.buf.copyWithin(0, n, this.len);
    this.len -= n;
    this.base = upTo;
  }
}

/** All voice sessions on this server, one per mic tap. */
export class VoiceHub {
  private sessions = new Map<string, { reply: Reply; session?: VoiceSession; stopped: boolean; idle?: ReturnType<typeof setTimeout> }>();

  constructor(
    private readonly getEngine: (onProgress: (done: number, total: number) => void) => Promise<SpeechEngine>,
    private readonly log: (line: string) => void,
  ) {}

  async start(voiceId: string, reply: Reply): Promise<void> {
    if (this.sessions.has(voiceId)) return;
    if (this.sessions.size >= MAX_SESSIONS) return reply({ t: "voice.end", voiceId, error: SPEECH_ERRORS.failed });
    const entry: { reply: Reply; session?: VoiceSession; stopped: boolean; idle?: ReturnType<typeof setTimeout> } = { reply, stopped: false };
    this.sessions.set(voiceId, entry);
    this.touch(voiceId);
    let engine: SpeechEngine;
    try {
      engine = await this.getEngine((done, total) => {
        if (!entry.stopped) reply({ t: "voice.preparing", voiceId, done, total });
        this.touch(voiceId);
      });
    } catch (err) {
      this.log(`[maestro] voice typing couldn't start: ${err instanceof Error ? err.message : String(err)}`);
      return this.close(voiceId, err instanceof SpeechError ? err.message : SPEECH_ERRORS.failed);
    }
    if (entry.stopped || this.sessions.get(voiceId) !== entry) return this.close(voiceId);
    entry.session = new VoiceSession(
      engine,
      engine.createVad(),
      (text) => reply({ t: "voice.text", voiceId, text }),
      (err) => {
        this.log(`[maestro] voice typing failed: ${err instanceof Error ? err.message : String(err)}`);
        this.close(voiceId, SPEECH_ERRORS.failed);
      },
    );
    this.touch(voiceId);
    reply({ t: "voice.ready", voiceId });
  }

  audio(voiceId: string, pcm: string): void {
    const entry = this.sessions.get(voiceId);
    if (!entry?.session || entry.stopped) return;
    this.touch(voiceId);
    entry.session.push(decodePcm(pcm));
  }

  async stop(voiceId: string): Promise<void> {
    const entry = this.sessions.get(voiceId);
    if (!entry || entry.stopped) return;
    entry.stopped = true;
    if (!entry.session) return; // still loading: start() ends it
    await entry.session.end();
    this.close(voiceId);
  }

  shutdown(): void {
    for (const id of [...this.sessions.keys()]) this.close(id);
  }

  private touch(voiceId: string) {
    const entry = this.sessions.get(voiceId);
    if (!entry) return;
    clearTimeout(entry.idle);
    entry.idle = setTimeout(() => this.close(voiceId), IDLE_MS);
  }

  private close(voiceId: string, error?: string) {
    const entry = this.sessions.get(voiceId);
    if (!entry) return;
    clearTimeout(entry.idle);
    this.sessions.delete(voiceId);
    entry.reply({ t: "voice.end", voiceId, ...(error ? { error } : {}) });
  }
}
