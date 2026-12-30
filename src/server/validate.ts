// Strict parsing of browser messages: unknown shapes are rejected, meta is whitelisted.
import { LEARNING_PREFS, isLearningPref, normalizePrefs } from "../shared/prefs.js";
import { MAX_ANSWER, MAX_FIELD, MAX_GROUP_NAME, MAX_GROUP_TOPICS, MAX_TOPIC, REVIEW_BATCH, topicKey } from "../shared/review.js";
import { EFFORT_OPTIONS, MAX_FOLDERS, MAX_PDF_PAGES, MAX_PHOTOS, MAX_VOICE_CHUNK, MODEL_OPTIONS, type Attachment, type ClientMsg, type SharedFolder, type Effort, type MessageKind, type MessageMeta, type ModelId } from "../shared/protocol.js";

const MODELS = new Set<string>(MODEL_OPTIONS.map((m) => m.id));
const EFFORTS = new Set<string>(EFFORT_OPTIONS.map((e) => e.id));
const KINDS = new Set<string>(["quiz-result", "exercise-result", "worked-result", "teachback-result", "mastery-result", "choice", "sketch"] satisfies MessageKind[]);
const MAX_TEXT = 50_000;
const MAX_NOTES = 8;
const MAX_NOTE = 1000;
const MAX_IMAGE = 8 * 1024 * 1024;
export const PNG_DATA_URL = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/;
/** A photo the student attached: media type and base64 data. */
export const PHOTO_DATA_URL = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/;
const JPEG_DATA_URL = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;
const MAX_FILES = 8;
const MAX_PAGE_TEXT = 30_000;
const MAX_PAGE_IMAGE = 4 * 1024 * 1024;
const MAX_PATH = 1024;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** Material ids name folders on disk: letters, digits and dashes only. */
export const MATERIAL_ID = /^[A-Za-z0-9-]{8,64}$/;

type Result = { ok: true; msg: ClientMsg } | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
const optStr = (v: unknown, max: number) => v === undefined || str(v, max);
const id = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 100;
const optModel = (v: unknown) => v === undefined || (typeof v === "string" && MODELS.has(v));
const optEffort = (v: unknown) => v === undefined || (typeof v === "string" && EFFORTS.has(v));
const pageCount = (v: unknown) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_PDF_PAGES;
/** Non-blank text up to max characters. */
const filled = (v: unknown, max: number): v is string => str(v, max) && v.trim().length > 0;
/** Something to send: text, a sketch, photos, a PDF or a folder. */
const hasContent = (text: string, meta?: MessageMeta) => !!(text.trim() || meta?.image || meta?.images?.length || meta?.files?.length || meta?.folders?.length);

function parseMeta(v: unknown): MessageMeta | undefined | false {
  if (v === undefined || v === null) return undefined;
  if (!isObj(v)) return false;
  const meta: MessageMeta = {};
  if (v.kind !== undefined) {
    if (typeof v.kind !== "string" || !KINDS.has(v.kind)) return false;
    meta.kind = v.kind as MessageKind;
  }
  if (v.display !== undefined) {
    if (!str(v.display, MAX_TEXT)) return false;
    meta.display = v.display;
  }
  if (v.image !== undefined) {
    if (!str(v.image, MAX_IMAGE) || !PNG_DATA_URL.test(v.image)) return false;
    meta.image = v.image;
  }
  if (v.images !== undefined) {
    if (!Array.isArray(v.images) || v.images.length > MAX_PHOTOS || !v.images.every((x) => str(x, MAX_IMAGE) && PHOTO_DATA_URL.test(x))) return false;
    if (v.images.length) meta.images = v.images as string[];
  }
  if (v.files !== undefined) {
    if (!Array.isArray(v.files) || v.files.length > MAX_FILES) return false;
    const files: Attachment[] = [];
    for (const f of v.files) {
      if (!isObj(f) || typeof f.id !== "string" || !MATERIAL_ID.test(f.id) || !str(f.name, 200) || !f.name.trim() || !pageCount(f.pages)) return false;
      files.push({ id: f.id, name: f.name, pages: f.pages as number });
    }
    if (files.length) meta.files = files;
  }
  if (v.folders !== undefined) {
    // The server checks each path again before sharing it (see checkFolder).
    if (!Array.isArray(v.folders) || v.folders.length > MAX_FOLDERS) return false;
    const folders: SharedFolder[] = [];
    for (const f of v.folders) {
      if (!isObj(f) || !str(f.path, MAX_PATH) || !f.path.trim() || !str(f.name, 200) || !f.name.trim()) return false;
      folders.push({ path: f.path, name: f.name });
    }
    if (folders.length) meta.folders = folders;
  }
  if (v.ref !== undefined) {
    if (!str(v.ref, 200)) return false;
    meta.ref = v.ref;
  }
  if (v.notes !== undefined) {
    if (!Array.isArray(v.notes) || v.notes.length > MAX_NOTES || !v.notes.every((n) => str(n, MAX_NOTE))) return false;
    if (v.notes.length) meta.notes = v.notes as string[];
  }
  return Object.keys(meta).length ? meta : undefined;
}

export function parseClientMsg(raw: string): Result {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return { ok: false, error: "Invalid JSON." };
  }
  if (!isObj(v) || typeof v.t !== "string") return { ok: false, error: "Invalid message." };
  const bad = { ok: false as const, error: `Invalid ${v.t} message.` };
  switch (v.t) {
    case "hello":
    case "providers.refresh":
    case "provider.login":
      return { ok: true, msg: { t: v.t } };
    case "session.create": {
      if (!optModel(v.model) || !optEffort(v.effort) || !optStr(v.firstMessage, MAX_TEXT) || !optStr(v.requestId, 100)) return bad;
      const firstMeta = parseMeta(v.firstMeta);
      if (firstMeta === false) return bad;
      return { ok: true, msg: { t: v.t, model: v.model as ModelId | undefined, effort: v.effort as Effort | undefined, firstMessage: v.firstMessage as string | undefined, firstMeta, requestId: v.requestId as string | undefined } };
    }
    case "session.open":
    case "session.delete":
    case "turn.interrupt":
    case "turn.retry":
      if (!id(v.sessionId)) return bad;
      return { ok: true, msg: { t: v.t, sessionId: v.sessionId } };
    case "session.update":
      if (!id(v.sessionId) || !optModel(v.model) || !optEffort(v.effort) || !optStr(v.title, 200)) return bad;
      return { ok: true, msg: { t: v.t, sessionId: v.sessionId, model: v.model as ModelId | undefined, effort: v.effort as Effort | undefined, title: v.title as string | undefined } };
    case "review.check":
    case "review.start":
    case "review.end":
      return { ok: true, msg: { t: v.t } };
    case "review.prepare":
      if (!Array.isArray(v.cardIds) || !v.cardIds.length || v.cardIds.length > REVIEW_BATCH || !v.cardIds.every(id) || typeof v.practice !== "boolean") return bad;
      return { ok: true, msg: { t: v.t, cardIds: [...new Set(v.cardIds)], practice: v.practice } };
    case "review.talk":
      if (!id(v.cardId) || (v.text !== undefined && !str(v.text, MAX_ANSWER))) return bad;
      return { ok: true, msg: { t: v.t, cardId: v.cardId, text: v.text } };
    case "review.answer":
      if (!id(v.cardId) || !str(v.text, MAX_ANSWER) || typeof v.practice !== "boolean") return bad;
      return { ok: true, msg: { t: v.t, cardId: v.cardId, text: v.text, practice: v.practice } };
    case "wait.open":
      return { ok: true, msg: { t: v.t } };
    case "wait.connect":
      if (typeof v.on !== "boolean") return bad;
      return { ok: true, msg: { t: v.t, on: v.on } };
    case "wait.project":
      if (!filled(v.path, MAX_PATH) || typeof v.on !== "boolean") return bad;
      return { ok: true, msg: { t: v.t, path: v.path, on: v.on } };
    case "wait.answer":
      if (!id(v.id) || !str(v.text, MAX_ANSWER)) return bad;
      return { ok: true, msg: { t: v.t, id: v.id, text: v.text } };
    case "wait.hold":
    case "wait.stop":
    case "wait.skip":
    case "wait.keep":
      if (!id(v.id)) return bad;
      return { ok: true, msg: { t: v.t, id: v.id } };
    case "cards.list":
      return { ok: true, msg: { t: v.t } };
    case "card.edit":
      if (!id(v.cardId) || !filled(v.front, MAX_FIELD) || !filled(v.back, MAX_FIELD)) return bad;
      return { ok: true, msg: { t: v.t, cardId: v.cardId, front: v.front.trim(), back: v.back.trim() } };
    case "card.delete":
      if (!id(v.cardId)) return bad;
      return { ok: true, msg: { t: v.t, cardId: v.cardId } };
    case "topic.pause":
      if (!filled(v.topic, MAX_TOPIC) || typeof v.paused !== "boolean") return bad;
      return { ok: true, msg: { t: v.t, topic: v.topic, paused: v.paused } };
    case "group.save": {
      if (!filled(v.name, MAX_GROUP_NAME) || !Array.isArray(v.topics) || v.topics.length > MAX_GROUP_TOPICS) return bad;
      const topics: string[] = [];
      for (const t of v.topics) {
        if (!filled(t, MAX_TOPIC)) return bad;
        if (!topics.some((x) => topicKey(x) === topicKey(t))) topics.push(t.trim());
      }
      if (!topics.length) return bad;
      return { ok: true, msg: { t: v.t, name: v.name.trim(), topics } };
    }
    case "group.delete":
      if (!id(v.groupId)) return bad;
      return { ok: true, msg: { t: v.t, groupId: v.groupId } };
    case "prefs.set":
      if (!Array.isArray(v.more) || v.more.length > LEARNING_PREFS.length || !v.more.every(isLearningPref)) return bad;
      return { ok: true, msg: { t: v.t, more: normalizePrefs(v.more) } };
    case "message.send": {
      if (!id(v.sessionId) || !str(v.text, MAX_TEXT)) return bad;
      const meta = parseMeta(v.meta);
      if (meta === false) return bad;
      if (!hasContent(v.text, meta)) return { ok: false, error: "Message is empty." };
      return { ok: true, msg: { t: v.t, sessionId: v.sessionId, text: v.text, meta } };
    }
    case "folder.pick":
      if (!id(v.requestId)) return bad;
      return { ok: true, msg: { t: v.t, requestId: v.requestId } };
    case "folder.cancel":
      return { ok: true, msg: { t: v.t } };
    case "voice.start":
    case "voice.stop":
      if (!id(v.voiceId)) return bad;
      return { ok: true, msg: { t: v.t, voiceId: v.voiceId } };
    case "voice.audio":
      if (!id(v.voiceId) || !str(v.pcm, MAX_VOICE_CHUNK) || !BASE64.test(v.pcm)) return bad;
      return { ok: true, msg: { t: v.t, voiceId: v.voiceId, pcm: v.pcm } };
    case "folder.check":
      if (!id(v.requestId) || !str(v.path, MAX_PATH)) return bad;
      return { ok: true, msg: { t: v.t, requestId: v.requestId, path: v.path } };
    case "material.page":
      if (typeof v.materialId !== "string" || !MATERIAL_ID.test(v.materialId) || !str(v.name, 200) || !pageCount(v.pages) || !pageCount(v.page)) return bad;
      if ((v.page as number) > (v.pages as number) || !str(v.text, MAX_PAGE_TEXT) || !str(v.image, MAX_PAGE_IMAGE) || !JPEG_DATA_URL.test(v.image)) return bad;
      return { ok: true, msg: { t: v.t, materialId: v.materialId, name: v.name, page: v.page as number, pages: v.pages as number, text: v.text, image: v.image } };
    default:
      return { ok: false, error: `Unknown message type: ${v.t}` };
  }
}
