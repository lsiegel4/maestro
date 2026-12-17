import { afterEach, describe, expect, it, vi } from "vitest";
import type { ServerMsg } from "../shared/protocol.js";
import { SPEECH_ERRORS, SpeechError, VAD_WINDOW, type SpeechEngine, type SpeechVad } from "./speech-model.js";
import { decodePcm, IDLE_MS, joinText, VoiceHub, VoiceSession } from "./voice.js";

const RATE = 16_000;

/** Loud windows are speech; 8 quiet windows after speech end a stretch. */
class FakeVad implements SpeechVad {
  private run: { start: number; parts: Float32Array[] } | null = null;
  private quiet = 0;
  private pos = 0;
  private done: { start: number; samples: Float32Array }[] = [];
  accept(w: Float32Array) {
    const loud = w.some((x) => Math.abs(x) > 0.1);
    if (loud) {
      this.run ??= { start: this.pos, parts: [] };
      this.run.parts.push(w);
      this.quiet = 0;
    } else if (this.run) {
      this.run.parts.push(w);
      if (++this.quiet >= 8) this.close();
    }
    this.pos += w.length;
  }
  speaking() {
    return this.run !== null && this.quiet === 0;
  }
  take() {
    const d = this.done;
    this.done = [];
    return d;
  }
  flush() {
    if (this.run) this.close();
  }
  private close() {
    const r = this.run!;
    const n = r.parts.reduce((s, p) => s + p.length, 0);
    const samples = new Float32Array(n);
    let at = 0;
    for (const p of r.parts) {
      samples.set(p, at);
      at += p.length;
    }
    this.done.push({ start: r.start, samples });
    this.run = null;
    this.quiet = 0;
  }
}

/** "Transcribes" audio as the number of loud windows in it, e.g. "w31". */
function fakeEngine(fail = false) {
  const calls: number[] = [];
  const engine: SpeechEngine = {
    async transcribe(samples) {
      calls.push(samples.length);
      if (fail) throw new Error("model broke");
      let loud = 0;
      for (let i = 0; i + VAD_WINDOW <= samples.length; i += VAD_WINDOW) if (samples.subarray(i, i + VAD_WINDOW).some((x) => Math.abs(x) > 0.1)) loud++;
      return `w${loud}`;
    },
    createVad: () => new FakeVad(),
  };
  return { engine, calls };
}

const speech = (ms: number) => new Float32Array((RATE * ms) / 1000).fill(0.5);
const silence = (ms: number) => new Float32Array((RATE * ms) / 1000);

/** Feeds audio in 100 ms pieces, advancing the fake clock and letting transcriptions finish. */
async function feed(s: VoiceSession, clock: { t: number }, audio: Float32Array) {
  for (let i = 0; i < audio.length; i += 1600) {
    clock.t += 100;
    s.push(audio.subarray(i, i + 1600));
    await new Promise((r) => setTimeout(r, 0));
  }
}

function session(fail = false) {
  const { engine, calls } = fakeEngine(fail);
  const texts: string[] = [];
  const errors: unknown[] = [];
  const clock = { t: 0 };
  const s = new VoiceSession(engine, engine.createVad(), (t) => texts.push(t), (e) => errors.push(e), () => clock.t);
  return { s, texts, errors, calls, clock };
}

describe("helpers", () => {
  it("joins text and decodes PCM", () => {
    expect(joinText([" Red wine ", "", "is made."])).toBe("Red wine is made.");
    const b64 = Buffer.from(new Int16Array([16384, -32768, 0]).buffer).toString("base64");
    expect(Array.from(decodePcm(b64))).toEqual([0.5, -1, 0]);
  });
});

describe("VoiceSession", () => {
  it("shows words while someone talks, then the final text at the pause", async () => {
    const { s, texts, clock } = session();
    await feed(s, clock, silence(500));
    await feed(s, clock, speech(2000));
    const live = [...texts];
    expect(live.length).toBeGreaterThanOrEqual(3);
    // Live text grows as the stretch gets longer.
    const counts = live.map((t) => Number(t.slice(1)));
    expect(counts).toEqual([...counts].sort((a, b) => a - b));
    await feed(s, clock, silence(600));
    await s.end();
    // 2 s is 62.5 windows; with the 500 ms of quiet before, 64 windows hold some speech.
    expect(texts.at(-1)).toBe("w64");
  });

  it("re-transcribes at most every 400 ms while someone talks", async () => {
    const { s, calls, clock } = session();
    await feed(s, clock, speech(2000));
    expect(calls.length).toBeLessThanOrEqual(5);
    expect(calls.length).toBeGreaterThanOrEqual(3);
  });

  it("keeps finished sentences and adds the next", async () => {
    const { s, texts, clock } = session();
    await feed(s, clock, speech(1000));
    await feed(s, clock, silence(600));
    await feed(s, clock, speech(1000));
    await feed(s, clock, silence(600));
    await s.end();
    expect(texts.at(-1)).toBe("w32 w32");
  });

  it("finishes the open sentence when the mic stops mid-speech", async () => {
    const { s, texts, clock } = session();
    await feed(s, clock, speech(1000));
    await s.end();
    // 1 s is 31.25 windows: the detector has seen 31 whole ones.
    expect(texts.at(-1)).toBe("w31");
  });

  it("keeps a little audio from before speech was noticed, never from the last sentence", async () => {
    const { s, calls, clock } = session();
    await feed(s, clock, speech(1000));
    await feed(s, clock, silence(600));
    await s.end();
    calls.length = 0;
    // 600 ms of quiet since the last sentence ended: a lead-in can reach back at most that far.
    await feed(s, clock, speech(1000));
    const first = calls[0]!;
    expect(first).toBeGreaterThan(RATE * 0.3);
    expect(first).toBeLessThanOrEqual(RATE * 1.6);
  });

  it("reports a broken model once and stops", async () => {
    const { s, texts, errors, clock } = session(true);
    await feed(s, clock, speech(1000));
    await feed(s, clock, silence(600));
    await s.end();
    expect(errors).toHaveLength(1);
    expect(texts).toEqual([]);
  });
});

describe("VoiceHub", () => {
  afterEach(() => vi.useRealTimers());

  function hub(getEngine: (p: (d: number, t: number) => void) => Promise<SpeechEngine>) {
    const msgs: ServerMsg[] = [];
    const h = new VoiceHub(getEngine, () => {});
    return { h, msgs, reply: (m: ServerMsg) => void msgs.push(m), types: () => msgs.map((m) => m.t) };
  }

  const pcm = (a: Float32Array) => Buffer.from(Int16Array.from(a, (x) => Math.round(x * 32767)).buffer).toString("base64");

  it("prepares, listens, and ends with the final words", async () => {
    const { engine } = fakeEngine();
    const { h, msgs, reply, types } = hub(async (p) => {
      p(50, 100);
      p(100, 100);
      return engine;
    });
    await h.start("v1", reply);
    expect(types()).toEqual(["voice.preparing", "voice.preparing", "voice.ready"]);
    for (let i = 0; i < 10; i++) h.audio("v1", pcm(speech(100)));
    await h.stop("v1");
    expect(msgs.at(-2)).toEqual({ t: "voice.text", voiceId: "v1", text: "w31" });
    expect(msgs.at(-1)).toEqual({ t: "voice.end", voiceId: "v1" });
    h.audio("v1", pcm(speech(100)));
    expect(msgs.at(-1)?.t).toBe("voice.end");
  });

  it("explains why it couldn't start", async () => {
    const { h, msgs, reply } = hub(async () => {
      throw new SpeechError(SPEECH_ERRORS.download);
    });
    await h.start("v1", reply);
    expect(msgs).toEqual([{ t: "voice.end", voiceId: "v1", error: SPEECH_ERRORS.download }]);
    const other = hub(async () => {
      throw new Error("weird");
    });
    await other.h.start("v2", other.reply);
    expect(other.msgs).toEqual([{ t: "voice.end", voiceId: "v2", error: SPEECH_ERRORS.failed }]);
  });

  it("stopped while the model loads: ends without opening", async () => {
    const { engine } = fakeEngine();
    let release!: () => void;
    const { h, reply, types } = hub(() => new Promise((r) => (release = () => r(engine))));
    const started = h.start("v1", reply);
    await h.stop("v1");
    release();
    await started;
    expect(types()).toEqual(["voice.end"]);
  });

  it("ends a session that stops getting audio", async () => {
    vi.useFakeTimers();
    const { engine } = fakeEngine();
    const { h, reply, types } = hub(async () => engine);
    await h.start("v1", reply);
    vi.advanceTimersByTime(IDLE_MS - 1);
    h.audio("v1", pcm(silence(100)));
    vi.advanceTimersByTime(IDLE_MS - 1);
    expect(types()).toEqual(["voice.ready"]);
    vi.advanceTimersByTime(1);
    expect(types()).toEqual(["voice.ready", "voice.end"]);
  });
});
