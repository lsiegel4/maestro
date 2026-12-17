import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientMsg } from "../../shared/protocol";
import { canListen, Downsampler, FINISH_MS, insertSpeech, listen, pcmToBase64, SILENCE_MS, VOICE_ERRORS, type ListenOptions, type VoiceLink, type VoiceMsg } from "./speech";

// Stand-ins for the browser's mic and audio graph. No real audio anywhere.
const track = { stop: vi.fn() };
const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
let getUserMedia: ReturnType<typeof vi.fn>;
let nodes: FakeNode[];

class FakeNode {
  port: { onmessage: ((e: { data: Float32Array }) => void) | null } = { onmessage: null };
  disconnect = vi.fn();
  constructor() {
    nodes.push(this);
  }
}
class FakeContext {
  sampleRate = 48_000;
  audioWorklet = { addModule: vi.fn(async () => {}) };
  createMediaStreamSource = () => ({ connect: vi.fn() });
  resume = vi.fn(async () => {});
  close = vi.fn(async () => {});
}

/** The server side of the link: records what the browser sends, and can answer. */
function fakeLink(connected = true) {
  const sent: ClientMsg[] = [];
  let listener: ((m: VoiceMsg) => void) | null = null;
  const link: VoiceLink = {
    send: (m) => {
      if (connected) sent.push(m);
      return connected;
    },
    subscribe: (_id, fn) => {
      listener = fn;
      return () => {
        if (listener === fn) listener = null;
      };
    },
  };
  const voiceId = () => (sent.find((m) => m.t === "voice.start") as { voiceId: string }).voiceId;
  const answer = (m: Record<string, unknown>) => listener?.({ voiceId: voiceId(), ...m } as VoiceMsg);
  return { link, sent, answer, types: () => sent.map((m) => m.t), subscribed: () => listener !== null };
}

function options() {
  return { onPreparing: vi.fn(), onStart: vi.fn(), onText: vi.fn(), onEnd: vi.fn() } satisfies ListenOptions;
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

beforeEach(() => {
  nodes = [];
  track.stop.mockClear();
  getUserMedia = vi.fn(async () => stream);
  vi.stubGlobal("window", { AudioContext: FakeContext, AudioWorkletNode: FakeNode });
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  vi.stubGlobal("AudioContext", FakeContext);
  vi.stubGlobal("AudioWorkletNode", FakeNode);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("text and audio helpers", () => {
  it("inserts speech at the cursor with spaces as needed", () => {
    expect(insertSpeech("", "hello there", "")).toEqual({ value: "hello there", caret: 11 });
    expect(insertSpeech("I think", "it halves", "")).toEqual({ value: "I think it halves", caret: 17 });
    expect(insertSpeech("I think ", "it halves", "")).toEqual({ value: "I think it halves", caret: 17 });
    expect(insertSpeech("So", "the base case", "stops it.")).toEqual({ value: "So the base case stops it.", caret: 16 });
    expect(insertSpeech("Keep", "", "this")).toEqual({ value: "Keepthis", caret: 4 });
  });

  it("downsamples 48 kHz to 16 kHz by averaging, across calls", () => {
    const d = new Downsampler(3);
    expect(Array.from(d.push(new Float32Array([0.3, 0.3, 0.3, -0.6, -0.6])))).toEqual([Math.round(0.3 * 32767)]);
    // The last call left two samples behind; one more completes the step.
    expect(Array.from(d.push(new Float32Array([-0.6])))).toEqual([Math.round(-0.6 * 32767)]);
  });

  it("downsamples 44.1 kHz to the right number of samples and clamps", () => {
    const d = new Downsampler(44_100 / 16_000);
    const out = d.push(new Float32Array(44_100).fill(2));
    // Rounding can leave the last step pending until more audio comes.
    expect(out.length).toBeGreaterThanOrEqual(15_999);
    expect(out.length).toBeLessThanOrEqual(16_000);
    expect(out.every((v) => v === 32767)).toBe(true);
    expect(() => new Downsampler(0.5)).toThrow();
  });

  it("encodes samples as little-endian base64", () => {
    const b64 = pcmToBase64(new Int16Array([1, -2, 32767]));
    expect(Array.from(bytes(b64))).toEqual([1, 0, 0xfe, 0xff, 0xff, 0x7f]);
  });

  it("can listen where the browser can record", () => {
    expect(canListen()).toBe(true);
    vi.stubGlobal("window", { AudioContext: FakeContext });
    expect(canListen()).toBe(false);
    vi.stubGlobal("window", { AudioContext: FakeContext, AudioWorkletNode: FakeNode });
    vi.stubGlobal("navigator", {});
    expect(canListen()).toBe(false);
  });
});

describe("listen", () => {
  async function started(o = options()) {
    const f = fakeLink();
    const l = listen(o, f.link);
    await tick();
    f.answer({ t: "voice.ready" });
    await tick();
    return { ...f, l, o, node: nodes.at(-1)! };
  }

  it("asks the server for the model, then opens the mic", async () => {
    const o = options();
    const f = fakeLink();
    listen(o, f.link);
    expect(f.sent).toEqual([]);
    await tick();
    expect(f.types()).toEqual(["voice.start"]);
    f.answer({ t: "voice.preparing", done: 5, total: 100 });
    expect(o.onPreparing).toHaveBeenCalledWith(5, 100);
    expect(getUserMedia).not.toHaveBeenCalled();
    f.answer({ t: "voice.ready" });
    await tick();
    expect(getUserMedia).toHaveBeenCalledWith({ audio: expect.objectContaining({ channelCount: 1 }) });
    expect(o.onStart).toHaveBeenCalledOnce();
  });

  it("streams the mic in 100 ms pieces of 16 kHz audio", async () => {
    const { node, sent } = await started();
    node.port.onmessage!({ data: new Float32Array(2048) });
    expect(sent.filter((m) => m.t === "voice.audio")).toHaveLength(0);
    node.port.onmessage!({ data: new Float32Array(4096) });
    const audio = sent.filter((m) => m.t === "voice.audio") as { pcm: string }[];
    expect(audio).toHaveLength(1);
    expect(bytes(audio[0]!.pcm).length).toBe(2 * 2048);
  });

  it("passes text through", async () => {
    const { answer, o } = await started();
    answer({ t: "voice.text", text: "Red wine is made" });
    answer({ t: "voice.text", text: "Red wine is made with the skins." });
    expect(o.onText).toHaveBeenLastCalledWith("Red wine is made with the skins.");
  });

  it("stop: mic off at once, sends what's left, waits for the last words", async () => {
    const { l, node, sent, answer, o } = await started();
    node.port.onmessage!({ data: new Float32Array(300) });
    l.stop();
    expect(track.stop).toHaveBeenCalled();
    expect(node.disconnect).toHaveBeenCalled();
    expect(sent.at(-2)?.t).toBe("voice.audio");
    expect(sent.at(-1)?.t).toBe("voice.stop");
    expect(o.onEnd).not.toHaveBeenCalled();
    answer({ t: "voice.text", text: "the last words" });
    expect(o.onText).toHaveBeenLastCalledWith("the last words");
    answer({ t: "voice.end" });
    expect(o.onEnd).toHaveBeenCalledOnce();
    expect(o.onEnd).toHaveBeenCalledWith(undefined);
  });

  it("stop: gives up waiting after a few seconds", async () => {
    const { l, o } = await started();
    vi.useFakeTimers();
    l.stop();
    vi.advanceTimersByTime(FINISH_MS);
    expect(o.onEnd).toHaveBeenCalledOnce();
  });

  it("cancel: mic off, tells the server, and goes quiet", async () => {
    const { l, answer, o, types } = await started();
    l.cancel();
    expect(track.stop).toHaveBeenCalled();
    expect(types().at(-1)).toBe("voice.stop");
    answer({ t: "voice.text", text: "late" });
    answer({ t: "voice.end" });
    expect(o.onText).not.toHaveBeenCalled();
    expect(o.onEnd).not.toHaveBeenCalled();
  });

  it("stopped before the model was ready: never opens the mic", async () => {
    const o = options();
    const f = fakeLink();
    const l = listen(o, f.link);
    await tick();
    l.stop();
    f.answer({ t: "voice.ready" });
    await tick();
    expect(getUserMedia).not.toHaveBeenCalled();
    f.answer({ t: "voice.end" });
    expect(o.onEnd).toHaveBeenCalledOnce();
  });

  it("passes on the server's error", async () => {
    const { answer, o } = await started();
    answer({ t: "voice.end", error: "Couldn't download voice typing." });
    expect(o.onEnd).toHaveBeenCalledWith("Couldn't download voice typing.");
    expect(track.stop).toHaveBeenCalled();
  });

  it("explains mic problems in plain words", async () => {
    const cases: [object, string][] = [
      [{ name: "NotAllowedError", message: "Permission denied" }, VOICE_ERRORS.denied],
      [{ name: "NotAllowedError", message: "Permission denied by system" }, VOICE_ERRORS.blockedBySystem],
      [{ name: "NotFoundError", message: "" }, VOICE_ERRORS.noMic],
      [{ name: "NotReadableError", message: "" }, VOICE_ERRORS.busy],
      [{ name: "AbortError", message: "" }, VOICE_ERRORS.failed],
    ];
    for (const [err, message] of cases) {
      getUserMedia.mockRejectedValueOnce(err);
      const o = options();
      const f = fakeLink();
      listen(o, f.link);
      await tick();
      f.answer({ t: "voice.ready" });
      await tick();
      expect(o.onEnd).toHaveBeenCalledWith(message);
      expect(f.types().at(-1)).toBe("voice.stop");
    }
  });

  it("not connected: ends with a message", async () => {
    const o = options();
    listen(o, fakeLink(false).link);
    await tick();
    expect(o.onEnd).toHaveBeenCalledWith(VOICE_ERRORS.offline);
  });

  it("turns the mic off after a long silence, counting from the last new words", async () => {
    const { answer, o, types } = await started();
    vi.useFakeTimers();
    vi.advanceTimersByTime(SILENCE_MS - 1000);
    answer({ t: "voice.text", text: "still here" });
    vi.advanceTimersByTime(SILENCE_MS - 1000);
    expect(types()).not.toContain("voice.stop");
    vi.advanceTimersByTime(1000);
    expect(types().at(-1)).toBe("voice.stop");
    expect(track.stop).toHaveBeenCalled();
    answer({ t: "voice.end" });
    expect(o.onEnd).toHaveBeenCalledOnce();
  });
});
