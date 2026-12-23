import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createToolHandler, findPicture, PICTURE_TOOL } from "./pictures.js";
import { buildClaudeArgs } from "./providers/claude-code.js";

/** The first bytes of a 40x30 PNG: enough to read its size. */
const PNG = Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n\0\0\0\rIHDR", "latin1"), Buffer.from([0, 0, 0, 40, 0, 0, 0, 30, 8, 2, 0, 0, 0])]);
const THUMB = "https://upload.wikimedia.org/x/1280px-Brain.png";

function wiki(page: object, image: { url?: string; type?: string; status?: number } = {}) {
  const asked: URL[] = [];
  const get = (async (input: string) => {
    const url = new URL(input);
    asked.push(url);
    if (url.hostname === "en.wikipedia.org") return Response.json({ query: { pages: [page] } });
    return new Response(PNG, { status: image.status ?? 200, headers: { "content-type": image.type ?? "image/png" } });
  }) as unknown as typeof fetch;
  return { get, asked };
}
const brain = { title: "Human brain", pageimage: "Brain view.png", thumbnail: { source: THUMB } };

describe("findPicture", () => {
  it("returns the article's picture and a link to its source", async () => {
    const { get, asked } = wiki(brain);
    const p = await findPicture("human brain", get);
    if ("problem" in p) throw new Error(p.problem);
    expect(p.dataUrl.startsWith("data:image/png;base64,")).toBe(true);
    expect(p.source).toEqual({ name: "Wikipedia", url: "https://en.wikipedia.org/wiki/File:Brain%20view.png" });
    expect(asked[0]!.searchParams.get("titles")).toBe("human brain");
  });
  it("asks for one short title only", async () => {
    const { get, asked } = wiki(brain);
    await findPicture(`Brain|Heart#Top ${"x".repeat(500)}`, get);
    expect(asked[0]!.searchParams.get("titles")).toMatch(/^Brain Heart Top x{100,}$/);
    expect(asked[0]!.searchParams.get("titles")!.length).toBeLessThanOrEqual(150);
  });
  it("says why there is no picture", async () => {
    const problem = async (page: object, image = {}) => (await findPicture("x", wiki(page, image).get)) as { problem: string };
    expect((await problem({ title: "X", missing: true })).problem).toContain("no article");
    expect((await problem({ title: "Mercury", pageprops: { disambiguation: "" } })).problem).toContain("several things");
    expect((await problem({ title: "Guernica (Picasso)" })).problem).toContain("no picture");
    expect((await problem(brain, { type: "image/svg+xml" })).problem).toContain("no picture");
    expect((await problem(brain, { status: 429 })).problem).toContain("Couldn't reach");
    expect((await findPicture("x", (async () => { throw new Error("offline"); }) as unknown as typeof fetch)) as { problem: string }).toMatchObject({ problem: expect.stringContaining("Couldn't reach") });
  });
  it("only downloads from Wikimedia", async () => {
    const { get, asked } = wiki({ ...brain, thumbnail: { source: "http://127.0.0.1:4317/secret.png" } });
    expect(await findPicture("x", get)).toHaveProperty("problem");
    expect(asked).toHaveLength(1);
  });
});

describe("picture tool endpoint", () => {
  let server: Server;
  let base: string;
  beforeAll(async () => {
    const handle = createToolHandler(async (_key, article) => [{ type: "text", text: `got ${article}` }], (key) => key === "good");
    server = createServer((req, res) => void handle(req, res));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp/`;
  });
  afterAll(() => void server.close());
  const post = (key: string, body: unknown, headers = {}) => fetch(base + key, { method: "POST", body: JSON.stringify(body), headers });

  it("lists and runs the tool", async () => {
    const list = await (await post("good", { jsonrpc: "2.0", id: 1, method: "tools/list" })).json();
    expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual(["picture"]);
    const out = await (await post("good", { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "picture", arguments: { article: "Moon" } } })).json();
    expect(out).toEqual({ jsonrpc: "2.0", id: 2, result: { content: [{ type: "text", text: "got Moon" }] } });
    expect((await post("good", { jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
  });
  it("turns away unknown keys, websites and bad requests", async () => {
    const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };
    expect((await post("bad", list)).status).toBe(403);
    expect((await post("", list)).status).toBe(403);
    expect((await post("good", list, { Origin: "http://localhost:5317" })).status).toBe(403);
    expect((await fetch(base + "good")).status).toBe(405);
    expect((await post("good", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "other", arguments: {} } })).status).toBe(200);
    expect((await fetch(base + "good", { method: "POST", body: "{" })).status).toBe(400);
  });
  it("is the only tool the tutor may use without files", () => {
    const o = { model: "sonnet", effort: "off", systemPrompt: "S", claudeSessionId: "u", resume: false } as const;
    const args = buildClaudeArgs({ ...o, toolUrl: base + "good" });
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args[args.indexOf("--allowedTools") + 1]).toBe(PICTURE_TOOL);
    expect(JSON.parse(args[args.indexOf("--mcp-config") + 1]!).mcpServers.maestro.url).toBe(base + "good");
    expect(args).toContain("--strict-mcp-config");
    expect(buildClaudeArgs(o)).not.toContain("--mcp-config");
  });
});
