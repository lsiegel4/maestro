// Pictures the tutor looks up: the main picture of an English Wikipedia article. Only the article
// title leaves the computer. The tutor gets it through one small tool that Claude Code calls on
// this server (MCP over HTTP, see createToolHandler); it has no other web access.
import type { IncomingMessage, ServerResponse } from "node:http";
import type { PictureSource } from "../shared/protocol.js";
import { imageSize } from "../shared/photos.js";
import { isAllowedHost } from "./security.js";

export const TOOL_PATH = "/mcp/";
export const TOOL_SERVER = "maestro";
export const PICTURE_TOOL = `mcp__${TOOL_SERVER}__picture`;

/** Wikipedia asks clients to name themselves. No contact details, so it allows about 10 lookups a minute. */
const HEADERS = { "User-Agent": "Maestro/0.1 (local tutoring app)" };
const WIDTH = 1280;
const TIMEOUT_MS = 8000;
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_TITLE = 150;
const MAX_BODY = 64 * 1024;

const UNAVAILABLE = "Couldn't reach Wikipedia just now. Carry on without a picture.";

export type Picture = { dataUrl: string; article: string; source: PictureSource };

/** The article's main picture, or a short note for the tutor on why there is none. */
export async function findPicture(article: string, get: typeof fetch = fetch): Promise<Picture | { problem: string }> {
  // One title only: "|" would ask for several, "#" for a section.
  const title = article.replace(/[|#<>[\]{}\n]/g, " ").trim().slice(0, MAX_TITLE);
  if (!title) return { problem: "Give the title of a Wikipedia article." };
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    // pageimages only returns freely licensed pictures by default.
    const query = new URLSearchParams({
      action: "query", format: "json", formatversion: "2", redirects: "1", titles: title,
      prop: "pageimages|pageprops", piprop: "thumbnail|name", pithumbsize: String(WIDTH), ppprop: "disambiguation",
    });
    const res = await get(`https://en.wikipedia.org/w/api.php?${query}`, { headers: HEADERS, signal });
    if (!res.ok) return { problem: UNAVAILABLE };
    const page = ((await res.json()) as { query?: { pages?: WikiPage[] } }).query?.pages?.[0];
    if (!page || page.missing || page.invalid) return { problem: `Wikipedia has no article called "${title}". Try its exact title.` };
    if (page.pageprops && "disambiguation" in page.pageprops) return { problem: `"${page.title}" could mean several things. Give a more specific title.` };
    if (!page.thumbnail?.source || !page.pageimage) return { problem: `The article "${page.title}" has no picture that can be used.` };

    const url = new URL(page.thumbnail.source);
    if (url.protocol !== "https:" || !url.hostname.endsWith(".wikimedia.org")) return { problem: UNAVAILABLE };
    const img = await get(url.href, { headers: HEADERS, signal });
    if (!img.ok) return { problem: UNAVAILABLE };
    const type = img.headers.get("content-type")?.split(";")[0];
    const bytes = Buffer.from(await img.arrayBuffer());
    const dataUrl = `data:${type};base64,${bytes.toString("base64")}`;
    if ((type !== "image/jpeg" && type !== "image/png") || bytes.length > MAX_BYTES || !imageSize(dataUrl)) {
      return { problem: `The article "${page.title}" has no picture that can be used.` };
    }
    // The picture's own page names its author and license.
    return { dataUrl, article: page.title, source: { name: "Wikipedia", url: `https://en.wikipedia.org/wiki/File:${encodeURIComponent(page.pageimage)}` } };
  } catch {
    return { problem: UNAVAILABLE };
  }
}

interface WikiPage {
  title: string;
  missing?: boolean;
  invalid?: boolean;
  pageprops?: Record<string, string>;
  pageimage?: string;
  thumbnail?: { source: string };
}

type ToolContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

const TOOL = {
  name: "picture",
  description: "Look up the main picture of an English Wikipedia article. You see the picture and get its photo number for <board photo>; the student sees it only once you pin it.",
  inputSchema: { type: "object", properties: { article: { type: "string", description: "The article's title, e.g. The Birth of Venus" } }, required: ["article"] },
};

/**
 * The tool endpoint for the tutor's Claude Code processes: JSON-RPC over POST /mcp/<key>. Each
 * process gets its own secret key, and `call` answers undefined for a key it doesn't know.
 */
export function createToolHandler(call: (key: string, article: string) => Promise<ToolContent[]> | undefined, known: (key: string) => boolean) {
  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const end = (status: number, body?: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    const key = (req.url ?? "").slice(TOOL_PATH.length);
    // Browsers send an Origin with POSTs; Claude Code doesn't. No website may use this.
    if (!isAllowedHost(req.headers.host) || req.headers.origin || !known(key)) return end(403);
    if (req.method !== "POST") return end(405);

    let msg: { id?: unknown; method?: unknown; params?: any };
    try {
      let raw = "";
      for await (const chunk of req.setEncoding("utf8")) {
        raw += chunk;
        if (raw.length > MAX_BODY) return end(413);
      }
      msg = JSON.parse(raw);
    } catch {
      return end(400);
    }
    if (!msg || typeof msg !== "object" || msg.id === undefined) return end(202); // a notification
    const reply = (body: object) => end(200, { jsonrpc: "2.0", id: msg.id, ...body });

    switch (msg.method) {
      case "initialize":
        return reply({ result: { protocolVersion: msg.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: TOOL_SERVER, version: "1" } } });
      case "ping":
        return reply({ result: {} });
      case "tools/list":
        return reply({ result: { tools: [TOOL] } });
      case "tools/call": {
        const article = msg.params?.arguments?.article;
        const content = msg.params?.name === TOOL.name && typeof article === "string" ? await call(key, article) : undefined;
        return reply(content ? { result: { content } } : { error: { code: -32602, message: "Unknown tool or missing article" } });
      }
      default:
        return reply({ error: { code: -32601, message: "Method not found" } });
    }
  };
}
