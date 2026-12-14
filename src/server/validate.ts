// Strict parsing of browser messages: unknown shapes are rejected, meta is whitelisted.
import { LEARNING_PREFS, isLearningPref, normalizePrefs } from "../shared/prefs.js";
import { EFFORT_OPTIONS, MODEL_OPTIONS, type ClientMsg, type Effort, type MessageKind, type MessageMeta, type ModelId } from "../shared/protocol.js";

const MODELS = new Set<string>(MODEL_OPTIONS.map((m) => m.id));
const EFFORTS = new Set<string>(EFFORT_OPTIONS.map((e) => e.id));
const KINDS = new Set<string>(["quiz-result", "exercise-result", "worked-result", "teachback-result", "choice", "sketch"] satisfies MessageKind[]);
const MAX_TEXT = 50_000;
const MAX_NOTES = 8;
const MAX_NOTE = 1000;
const MAX_IMAGE = 8 * 1024 * 1024;
export const PNG_DATA_URL = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/;

type Result = { ok: true; msg: ClientMsg } | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
const optStr = (v: unknown, max: number) => v === undefined || str(v, max);
const id = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 100;
const optModel = (v: unknown) => v === undefined || (typeof v === "string" && MODELS.has(v));
const optEffort = (v: unknown) => v === undefined || (typeof v === "string" && EFFORTS.has(v));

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
    case "session.create":
      if (!optModel(v.model) || !optEffort(v.effort) || !optStr(v.firstMessage, MAX_TEXT) || !optStr(v.requestId, 100)) return bad;
      return { ok: true, msg: { t: v.t, model: v.model as ModelId | undefined, effort: v.effort as Effort | undefined, firstMessage: v.firstMessage as string | undefined, requestId: v.requestId as string | undefined } };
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
      return { ok: true, msg: { t: v.t } };
    case "review.grade":
      if (!id(v.cardId) || (v.rating !== 1 && v.rating !== 2 && v.rating !== 3)) return bad;
      return { ok: true, msg: { t: v.t, cardId: v.cardId, rating: v.rating } };
    case "prefs.set":
      if (!Array.isArray(v.more) || v.more.length > LEARNING_PREFS.length || !v.more.every(isLearningPref)) return bad;
      return { ok: true, msg: { t: v.t, more: normalizePrefs(v.more) } };
    case "message.send": {
      if (!id(v.sessionId) || !str(v.text, MAX_TEXT)) return bad;
      const meta = parseMeta(v.meta);
      if (meta === false) return bad;
      if (!v.text.trim() && !meta?.image) return { ok: false, error: "Message is empty." };
      return { ok: true, msg: { t: v.t, sessionId: v.sessionId, text: v.text, meta } };
    }
    default:
      return { ok: false, error: `Unknown message type: ${v.t}` };
  }
}
