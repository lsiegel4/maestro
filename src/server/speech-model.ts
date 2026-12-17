// The speech model behind voice typing: NVIDIA's Parakeet TDT 110M (English, CC-BY-4.0),
// run on this computer by sherpa-onnx, with the Silero voice activity detector (MIT) to find
// the pauses. Downloaded once, on first use, from sherpa-onnx's GitHub releases into
// <MAESTRO_HOME>/speech, and checked against pinned SHA-256 hashes before anything is
// unpacked or loaded.

import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { promisify } from "node:util";
import { maestroHome } from "./config.js";

const run = promisify(execFile);

export interface Download {
  url: string;
  sha256: string;
  size: number;
}

export interface ModelSpec {
  /** Folder name under the speech dir. */
  name: string;
  /** A .tar.bz2 holding one top-level folder, `inner`. */
  archive: Download;
  inner: string;
  files: { encoder: string; decoder: string; joiner: string; tokens: string };
  vad: Download;
}

const RELEASES = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models";

export const PARAKEET: ModelSpec = {
  name: "parakeet-tdt-110m-en",
  archive: {
    url: `${RELEASES}/sherpa-onnx-nemo-parakeet_tdt_transducer_110m-en-36000-int8.tar.bz2`,
    sha256: "f628312e9fdf8686374cb01a69425c41732529d540860311f16f37cbc32cfe9b",
    size: 108_035_095,
  },
  inner: "sherpa-onnx-nemo-parakeet_tdt_transducer_110m-en-36000-int8",
  files: { encoder: "encoder.int8.onnx", decoder: "decoder.int8.onnx", joiner: "joiner.int8.onnx", tokens: "tokens.txt" },
  vad: {
    url: `${RELEASES}/silero_vad.onnx`,
    sha256: "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6",
    size: 643_854,
  },
};

export const SAMPLE_RATE = 16_000;
/** Silero's window at 16 kHz. */
export const VAD_WINDOW = 512;

export const SPEECH_ERRORS = {
  download: "Couldn't download voice typing. Check your internet connection and try again.",
  check: "Voice typing's download didn't match what Maestro expected, so it wasn't used. Try again later.",
  unavailable: "Voice typing isn't available on this computer yet.",
  failed: "Voice typing stopped unexpectedly. Try again.",
} as const;

export class SpeechError extends Error {}

export const speechDir = () => join(maestroHome(), "speech");

export interface InstalledModel {
  encoder: string;
  decoder: string;
  joiner: string;
  tokens: string;
  vad: string;
}

function installedPaths(spec: ModelSpec, dir: string): InstalledModel {
  const m = join(dir, spec.name);
  return {
    encoder: join(m, spec.files.encoder),
    decoder: join(m, spec.files.decoder),
    joiner: join(m, spec.files.joiner),
    tokens: join(m, spec.files.tokens),
    vad: join(dir, `${spec.name}.vad.onnx`),
  };
}

const marker = (spec: ModelSpec, dir: string) => join(dir, `${spec.name}.installed`);

/** Downloads and unpacks the model unless it's already there. Progress is in bytes. */
export async function installModel(
  spec: ModelSpec,
  dir: string,
  onProgress: (done: number, total: number) => void = () => {},
): Promise<InstalledModel> {
  const paths = installedPaths(spec, dir);
  const stamp = marker(spec, dir);
  if (existsSync(stamp) && readFileSync(stamp, "utf8") === spec.archive.sha256 && Object.values(paths).every((p) => existsSync(p))) {
    return paths;
  }

  const work = join(dir, ".download");
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  try {
    const total = spec.archive.size + spec.vad.size;
    let before = 0;
    const progress = (n: number) => onProgress(before + n, total);
    const vadFile = join(work, "vad.onnx");
    await download(spec.vad, vadFile, progress);
    before = spec.vad.size;
    const archive = join(work, "model.tar.bz2");
    await download(spec.archive, archive, progress);

    const unpacked = join(work, "unpacked");
    mkdirSync(unpacked);
    try {
      await run("tar", ["-xjf", archive, "-C", unpacked]);
    } catch {
      throw new SpeechError(SPEECH_ERRORS.download);
    }
    const inner = join(unpacked, spec.inner);
    if (!Object.values(spec.files).every((f) => existsSync(join(inner, f)))) throw new SpeechError(SPEECH_ERRORS.check);

    rmSync(join(dir, spec.name), { recursive: true, force: true });
    renameSync(inner, join(dir, spec.name));
    renameSync(vadFile, paths.vad);
    writeFileSync(stamp, spec.archive.sha256);
    return paths;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** Streams a file to disk, checking its size and SHA-256 as it goes. */
async function download(d: Download, file: string, onProgress: (done: number) => void): Promise<void> {
  let res: Response;
  try {
    res = await fetch(d.url, { redirect: "follow" });
  } catch {
    throw new SpeechError(SPEECH_ERRORS.download);
  }
  if (!res.ok || !res.body) throw new SpeechError(SPEECH_ERRORS.download);
  const hash = createHash("sha256");
  const out = createWriteStream(file);
  let done = 0;
  let last = 0;
  try {
    for await (const chunk of Readable.fromWeb(res.body as WebReadableStream<Uint8Array>)) {
      const buf = chunk as Buffer;
      done += buf.length;
      if (done > d.size) throw new SpeechError(SPEECH_ERRORS.check);
      hash.update(buf);
      if (!out.write(buf)) await new Promise((r) => out.once("drain", r));
      if (done - last >= 512 * 1024 || done === d.size) {
        last = done;
        onProgress(done);
      }
    }
  } catch (err) {
    out.destroy();
    throw err instanceof SpeechError ? err : new SpeechError(SPEECH_ERRORS.download);
  }
  await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())));
  if (done !== d.size || hash.digest("hex") !== d.sha256) throw new SpeechError(SPEECH_ERRORS.check);
}

// ---- running the model ----

export interface SpeechVad {
  /** Exactly VAD_WINDOW samples. */
  accept(window: Float32Array): void;
  /** Speech is going on right now. */
  speaking(): boolean;
  /** Finished stretches of speech (each ends at a pause), oldest first. Removes them. */
  take(): { start: number; samples: Float32Array }[];
  /** End of audio: hand over whatever speech is still open. */
  flush(): void;
}

export interface SpeechEngine {
  transcribe(samples: Float32Array): Promise<string>;
  createVad(): SpeechVad;
}

/** Loads the model with sherpa-onnx. The native addon is imported here, not at server start,
 *  so a computer without a build of it still runs Maestro (just without voice typing). */
export async function loadEngine(paths: InstalledModel): Promise<SpeechEngine> {
  let sherpa: typeof import("sherpa-onnx-node");
  try {
    const mod = (await import("sherpa-onnx-node")) as typeof import("sherpa-onnx-node") & { default?: typeof import("sherpa-onnx-node") };
    sherpa = mod.default ?? mod;
  } catch {
    throw new SpeechError(SPEECH_ERRORS.unavailable);
  }
  const recognizer = await sherpa.OfflineRecognizer.createAsync({
    featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      transducer: { encoder: paths.encoder, decoder: paths.decoder, joiner: paths.joiner },
      tokens: paths.tokens,
      modelType: "nemo_transducer",
      numThreads: 2,
      provider: "cpu",
    },
  });
  return {
    async transcribe(samples) {
      const stream = recognizer.createStream();
      stream.acceptWaveform({ samples, sampleRate: SAMPLE_RATE });
      return (await recognizer.decodeAsync(stream)).text.trim();
    },
    createVad() {
      const vad = new sherpa.Vad(
        {
          sileroVad: { model: paths.vad, threshold: 0.5, minSilenceDuration: 0.5, minSpeechDuration: 0.25, windowSize: VAD_WINDOW, maxSpeechDuration: 15 },
          sampleRate: SAMPLE_RATE,
          numThreads: 1,
        },
        60,
      );
      return {
        accept: (w) => vad.acceptWaveform(w),
        speaking: () => vad.isDetected(),
        take() {
          const out: { start: number; samples: Float32Array }[] = [];
          while (!vad.isEmpty()) {
            const s = vad.front(false);
            out.push({ start: s.start, samples: Float32Array.from(s.samples) });
            vad.pop();
          }
          return out;
        },
        flush: () => vad.flush(),
      };
    },
  };
}

let engine: Promise<SpeechEngine> | null = null;
const listeners = new Set<(done: number, total: number) => void>();

/** The shared engine: installs the model on first use, then loads it once. */
export function speechEngine(onProgress: (done: number, total: number) => void): Promise<SpeechEngine> {
  listeners.add(onProgress);
  engine ??= (async () => {
    const dir = speechDir();
    mkdirSync(dir, { recursive: true });
    const paths = await installModel(PARAKEET, dir, (d, t) => listeners.forEach((l) => l(d, t)));
    return loadEngine(paths);
  })().catch((err: unknown) => {
    engine = null;
    throw err instanceof SpeechError ? err : new SpeechError(SPEECH_ERRORS.failed);
  });
  return engine.finally(() => listeners.delete(onProgress));
}
