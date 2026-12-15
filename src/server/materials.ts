// Files a student attaches to a chat (PDFs), stored page by page so the tutor can search the
// text and look at only the pages it needs instead of carrying the whole file in every turn.
//   <root>/.staging/<materialId>/   pages as they upload
//   <root>/<sessionId>/<slug>/      once the message that names the file is sent
// A file folder holds page-01.txt (the page's text), page-01.jpg (the rendered page) and
// manifest.json. The tutor's process may read only its own chat's folder.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import type { Attachment } from "../shared/protocol.js";
import { materialsRoot } from "./config.js";

interface Manifest {
  id: string;
  name: string;
  pages: number;
}

/** Session ids name folders: never let one point outside the materials root. */
const SAFE_ID = /^[A-Za-z0-9-]{1,100}$/;
const JPEG_PREFIX = "data:image/jpeg;base64,";

const pageBase = (n: number) => `page-${String(n).padStart(2, "0")}`;
const stagingRoot = () => join(materialsRoot(), ".staging");

export function chatMaterialsDir(sessionId: string): string {
  if (!SAFE_ID.test(sessionId)) throw new Error("bad session id");
  return join(materialsRoot(), sessionId);
}

export function hasMaterials(sessionId: string): boolean {
  return SAFE_ID.test(sessionId) && existsSync(chatMaterialsDir(sessionId));
}

function readManifest(dir: string): Manifest | undefined {
  try {
    return JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as Manifest;
  } catch {
    return undefined;
  }
}

/** Stores one uploaded page (materialId is validated by the caller). */
export function savePage(materialId: string, name: string, page: number, pages: number, text: string, jpegDataUrl: string): void {
  const dir = join(stagingRoot(), materialId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${pageBase(page)}.txt`), text);
  writeFileSync(join(dir, `${pageBase(page)}.jpg`), Buffer.from(jpegDataUrl.slice(JPEG_PREFIX.length), "base64"));
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ id: materialId, name, pages } satisfies Manifest));
}

export function slugify(name: string): string {
  const slug = name
    .replace(/\.pdf$/i, "")
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[\s_-]+/g, "-")
    .toLowerCase()
    .slice(0, 40)
    .replace(/^-+|-+$/g, "");
  return slug || "file";
}

export interface ChatMaterial {
  name: string;
  pages: number;
  dir: string;
}

/**
 * Moves an uploaded file into the chat's folder. Returns undefined when pages are missing.
 * A file already moved (a retried message) is found again by its id.
 */
export function attachMaterial(sessionId: string, file: Attachment): ChatMaterial | undefined {
  const chatDir = chatMaterialsDir(sessionId);
  if (existsSync(chatDir)) {
    for (const d of readdirSync(chatDir)) {
      const m = readManifest(join(chatDir, d));
      if (m?.id === file.id) return { name: m.name, pages: m.pages, dir: join(chatDir, d) };
    }
  }
  const src = join(stagingRoot(), file.id);
  const m = readManifest(src);
  if (!m || m.pages !== file.pages) return undefined;
  for (let p = 1; p <= m.pages; p++) {
    if (!existsSync(join(src, `${pageBase(p)}.txt`)) || !existsSync(join(src, `${pageBase(p)}.jpg`))) return undefined;
  }
  mkdirSync(chatDir, { recursive: true });
  const slug = slugify(m.name);
  let dest = join(chatDir, slug);
  for (let i = 2; existsSync(dest); i++) dest = join(chatDir, `${slug}-${i}`);
  renameSync(src, dest);
  return { name: m.name, pages: m.pages, dir: dest };
}

/** The hidden note telling the tutor where an attached file's pages are. */
export function materialNote(files: ChatMaterial[]): string {
  return files
    .map((f) => `[material] The student added ${f.name} (${f.pages === 1 ? "1 page" : `${f.pages} pages`}). Its pages are in ${f.dir}/: page-01.txt is page 1's text, page-01.jpg is its image.`)
    .join("\n");
}

/** What the student sees while the tutor uses a tool, e.g. "Reading notes.pdf, page 4". */
export function describeToolUse(sessionId: string, tool: string, input: Record<string, unknown>): string {
  const path = typeof input.file_path === "string" ? input.file_path : typeof input.path === "string" ? input.path : "";
  let fileName: string | undefined;
  if (path && SAFE_ID.test(sessionId)) {
    const rel = relative(chatMaterialsDir(sessionId), path);
    const folder = rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel.split(sep)[0] : undefined;
    if (folder) fileName = readManifest(join(chatMaterialsDir(sessionId), folder))?.name;
  }
  const page = /page-(\d+)\.(?:txt|jpg)$/.exec(path)?.[1];
  if (tool === "Read") return `Reading ${fileName ?? "your file"}${page ? `, page ${Number(page)}` : ""}`;
  if (tool === "Grep" || tool === "Glob") return `Searching ${fileName ?? "your files"}`;
  return "Looking at your files";
}

export function removeChatMaterials(sessionId: string): void {
  if (SAFE_ID.test(sessionId)) rmSync(chatMaterialsDir(sessionId), { recursive: true, force: true });
}

/** Uploads never sent with a message (e.g. the tab closed) are dropped at startup. */
export function clearStaging(): void {
  rmSync(stagingRoot(), { recursive: true, force: true });
}
