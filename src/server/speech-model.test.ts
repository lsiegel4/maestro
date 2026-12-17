import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { installModel, SPEECH_ERRORS, SpeechError, type ModelSpec } from "./speech-model.js";

// A tiny stand-in model, served from this machine: no real download.
const root = mkdtempSync(join(tmpdir(), "maestro-speech-"));
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
let server: Server;
let base = "";
const requests: string[] = [];
let archive: Buffer;
let thinArchive: Buffer;
const vad = Buffer.from("fake vad model");

beforeAll(async () => {
  const src = join(root, "src");
  mkdirSync(join(src, "inner"), { recursive: true });
  for (const f of ["encoder.onnx", "decoder.onnx", "joiner.onnx", "tokens.txt"]) writeFileSync(join(src, "inner", f), `fake ${f}`);
  execFileSync("tar", ["-cjf", join(root, "model.tar.bz2"), "-C", src, "inner"]);
  archive = readFileSync(join(root, "model.tar.bz2"));
  rmSync(join(src, "inner", "joiner.onnx"));
  execFileSync("tar", ["-cjf", join(root, "thin.tar.bz2"), "-C", src, "inner"]);
  thinArchive = readFileSync(join(root, "thin.tar.bz2"));

  server = createServer((req, res) => {
    requests.push(req.url ?? "");
    const body = req.url === "/model.tar.bz2" ? archive : req.url === "/thin.tar.bz2" ? thinArchive : req.url === "/vad.onnx" ? vad : null;
    if (!body) return res.writeHead(404).end();
    res.writeHead(200, { "content-length": body.length }).end(body);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((r) => server.close(r));
  rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  requests.length = 0;
});

function spec(over: Partial<ModelSpec> = {}): ModelSpec {
  return {
    name: "test-model",
    archive: { url: `${base}/model.tar.bz2`, sha256: sha(archive), size: archive.length },
    inner: "inner",
    files: { encoder: "encoder.onnx", decoder: "decoder.onnx", joiner: "joiner.onnx", tokens: "tokens.txt" },
    vad: { url: `${base}/vad.onnx`, sha256: sha(vad), size: vad.length },
    ...over,
  };
}

const freshDir = () => mkdtempSync(join(root, "home-"));

describe("installModel", () => {
  it("downloads, checks, unpacks, and reports progress up to the total", async () => {
    const dir = freshDir();
    const progress: [number, number][] = [];
    const paths = await installModel(spec(), dir, (d, t) => progress.push([d, t]));
    expect(readFileSync(paths.encoder, "utf8")).toBe("fake encoder.onnx");
    expect(readFileSync(paths.vad, "utf8")).toBe("fake vad model");
    expect(progress.at(-1)).toEqual([archive.length + vad.length, archive.length + vad.length]);
    expect(progress.every(([d], i) => i === 0 || d >= progress[i - 1]![0])).toBe(true);
    expect(existsSync(join(dir, ".download"))).toBe(false);
  });

  it("doesn't download again once installed", async () => {
    const dir = freshDir();
    await installModel(spec(), dir);
    requests.length = 0;
    await installModel(spec(), dir);
    expect(requests).toEqual([]);
  });

  it("refuses a download that doesn't match its hash, and installs nothing", async () => {
    const dir = freshDir();
    const bad = spec({ archive: { ...spec().archive, sha256: "0".repeat(64) } });
    await expect(installModel(bad, dir)).rejects.toThrow(SPEECH_ERRORS.check);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("refuses a download bigger than expected", async () => {
    const dir = freshDir();
    const bad = spec({ archive: { ...spec().archive, size: archive.length - 1 } });
    await expect(installModel(bad, dir)).rejects.toThrow(SPEECH_ERRORS.check);
  });

  it("refuses an archive missing a model file", async () => {
    const dir = freshDir();
    const thin = spec({ archive: { url: `${base}/thin.tar.bz2`, sha256: sha(thinArchive), size: thinArchive.length } });
    await expect(installModel(thin, dir)).rejects.toThrow(SPEECH_ERRORS.check);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("says so when the download fails", async () => {
    const dir = freshDir();
    const missing = spec({ archive: { ...spec().archive, url: `${base}/nope` } });
    const err = await installModel(missing, dir).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SpeechError);
    expect((err as Error).message).toBe(SPEECH_ERRORS.download);
  });
});
