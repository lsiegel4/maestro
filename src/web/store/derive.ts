// Derived data (segments, boards, skill map, quiz/exercise results, busy flags).
// Every selector returns a stable reference while its output is unchanged, so
// components using them only re-render when what they show actually changed.

import { parseSegments, type BlockSegment, type Segment } from "../../shared/blocks";
import { photoSpace } from "../../shared/photos";
import type { ChatMessage, PictureSource } from "../../shared/protocol";
import { selectVerdicts, type Verdict } from "../../shared/mastery";
import { mergeSkillBlocks, type SkillMap } from "../../shared/skills";
import type { Settings } from "../lib/suggest";
import type { State } from "./store";
import type { WaitState } from "../../shared/waiting";

type Msgs = Pick<State, "messageIds" | "messages">;

// ---------------------------------------------------------------- segments

const segCache = new Map<string, { text: string; complete: boolean; segs: Segment[] }>();

/** Parsed segments of a tutor message, cached per message id + text. */
export function segmentsOf(m: ChatMessage): Segment[] {
  const complete = m.status !== "streaming";
  const hit = segCache.get(m.id);
  if (hit && hit.text === m.text && hit.complete === complete) return hit.segs;
  const segs = parseSegments(m.text, complete);
  if (segCache.size > 3000) segCache.clear();
  segCache.set(m.id, { text: m.text, complete, segs });
  return segs;
}

/** Memoize a derivation on (messageIds, messages) identity, keeping the previous output when equal. */
function memoOnMessages<T>(compute: (s: Msgs, prev: T) => T, initial: T, equal: (a: T, b: T) => boolean) {
  let ids: string[] | null = null;
  let msgs: Record<string, ChatMessage> | null = null;
  let out = initial;
  return (s: Msgs): T => {
    if (s.messageIds === ids && s.messages === msgs) return out;
    const next = compute(s, out);
    ids = s.messageIds;
    msgs = s.messages;
    if (!equal(next, out)) out = next;
    return out;
  };
}

// ---------------------------------------------------------------- boards

export interface BoardEntry {
  /** `${messageId}:${blockIndex}` */
  key: string;
  /** Key of the first board of an `extend` chain; the panel keeps one Board instance per lineage. */
  lineage: string;
  messageId: string;
  /** 1-based position among the session's boards. */
  number: number;
  title: string;
  mode: "board" | "explainer";
  /** Resolved source (`extend` boards include everything before them). */
  source: string;
  live: boolean;
  /** Predict first: the drawing stays covered until the student commits to an answer. */
  predict?: { question: string; options: string[] };
  /** A photo from this chat pinned to the board, with the size the tutor was told. */
  photo?: { url: string; w: number; h: number; /** Set for a picture the tutor looked up. */ source?: PictureSource };
}

interface PhotoRef {
  key: string;
  url: string;
  source?: PictureSource;
}

const photoCache = new Map<string, BoardEntry["photo"]>();

/** `photo="2"`: the chat's second photo. A number that doesn't exist means the latest one. */
function pinnedPhoto(attr: string | true | undefined, photos: PhotoRef[]): BoardEntry["photo"] {
  if (attr === undefined) return undefined;
  const p = (attr === true ? undefined : photos[Number(attr) - 1]) ?? photos[photos.length - 1];
  if (!p) return undefined;
  if (!photoCache.has(p.key)) {
    const size = photoSpace(p.url);
    photoCache.set(p.key, size ? { url: p.url, ...size, source: p.source } : undefined);
  }
  return photoCache.get(p.key);
}

/** `predict="question"` with optional `options="A|B|C"` on a board or explainer. */
export function parsePredict(attrs: Record<string, string | true>): BoardEntry["predict"] {
  const question = typeof attrs.predict === "string" ? attrs.predict.trim() : "";
  if (!question) return undefined;
  const raw = typeof attrs.options === "string" ? attrs.options : "";
  const options = [...new Set(raw.split("|").map((o) => o.trim()).filter(Boolean))].slice(0, 5);
  return { question, options: options.length >= 2 ? options : [] };
}

const sameBoard = (a: BoardEntry, b: BoardEntry) =>
  a.key === b.key &&
  a.source === b.source &&
  a.live === b.live &&
  a.title === b.title &&
  a.mode === b.mode &&
  a.lineage === b.lineage &&
  a.photo === b.photo &&
  a.predict?.question === b.predict?.question &&
  a.predict?.options.join("|") === b.predict?.options.join("|");

const EMPTY_BOARDS: BoardEntry[] = [];

export const selectBoards = memoOnMessages<BoardEntry[]>(
  (s, prev) => {
    const out: BoardEntry[] = [];
    let last: BoardEntry | null = null;
    const photos: PhotoRef[] = [];
    for (const id of s.messageIds) {
      const m = s.messages[id];
      m?.meta?.images?.forEach((url, i) => photos.push({ key: `${id}:${i}`, url, source: m.meta?.sources?.[i] }));
      if (!m || m.role !== "tutor") continue;
      for (const seg of segmentsOf(m)) {
        if (seg.kind !== "block" || (seg.tag !== "board" && seg.tag !== "explainer")) continue;
        const key = `${m.id}:${seg.index}`;
        const ext: BoardEntry | null = seg.tag === "board" && seg.attrs.extend !== undefined ? last : null;
        const title =
          typeof seg.attrs.title === "string" && seg.attrs.title.trim()
            ? seg.attrs.title.trim()
            : ext
              ? ext.title
              : seg.tag === "explainer"
                ? "Walkthrough"
                : `Board ${out.length + 1}`;
        const entry: BoardEntry = {
          key,
          lineage: ext ? ext.lineage : key,
          messageId: m.id,
          number: out.length + 1,
          title,
          mode: seg.tag === "explainer" ? "explainer" : "board",
          source: ext ? (ext.source ? ext.source + "\n" + seg.body : seg.body) : seg.body,
          live: m.status === "streaming" && !seg.closed,
        };
        const predict = parsePredict(seg.attrs);
        if (predict) entry.predict = predict;
        const photo = ext ? ext.photo : pinnedPhoto(seg.attrs.photo, photos);
        if (photo) entry.photo = photo;
        const old = prev[out.length];
        last = old && sameBoard(old, entry) && old.number === entry.number ? old : entry;
        out.push(last);
      }
    }
    return out.length === 0 ? EMPTY_BOARDS : out;
  },
  EMPTY_BOARDS,
  (a, b) => a.length === b.length && a.every((x, i) => x === b[i]),
);

export const selectHasBoard = (s: State) => selectBoards(s).length > 0;

// ---------------------------------------------------------------- skills

export { mergeSkillBlocks, parseSkillLines, type Skill, type SkillMap } from "../../shared/skills";

export const LEVEL_MEANING = ["Unaware", "Heard of it", "Can follow", "Can do with help", "Independent", "Can teach it"] as const;

const sameSkillMap = (a: SkillMap | null, b: SkillMap | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.topic === b.topic &&
    a.skills.length === b.skills.length &&
    a.skills.every((x, i) => x.name === b.skills[i]!.name && x.level === b.skills[i]!.level));

export const selectSkillMap = memoOnMessages<SkillMap | null>(
  (s) => {
    const blocks: BlockSegment[] = [];
    for (const id of s.messageIds) {
      const m = s.messages[id];
      if (!m || m.role !== "tutor") continue;
      for (const seg of segmentsOf(m)) if (seg.kind === "block" && seg.tag === "skills") blocks.push(seg);
    }
    return mergeSkillBlocks(blocks);
  },
  null,
  sameSkillMap,
);

// ---------------------------------------------------------------- mastery check

const NO_VERDICTS: Verdict[] = [];

export const selectMastery = memoOnMessages<Verdict[]>(
  (s) => {
    const all = selectVerdicts(s.messageIds.flatMap((id) => s.messages[id] ?? []), segmentsOf);
    return all.length ? all : NO_VERDICTS;
  },
  NO_VERDICTS,
  (a, b) => JSON.stringify(a) === JSON.stringify(b),
);

// ---------------------------------------------------------------- results

const EMPTY_RESULTS: Record<string, string> = {};

/** ref ("<tutorMessageId>:<blockIndex>") -> display text of the student's submitted result. */
const RESULT_KINDS = new Set<string>(["quiz-result", "exercise-result", "worked-result", "teachback-result", "mastery-result"]);

export const selectResults = memoOnMessages<Record<string, string>>(
  (s) => {
    let out: Record<string, string> | null = null;
    for (const id of s.messageIds) {
      const meta = s.messages[id]?.meta;
      if (meta?.ref && meta.kind && RESULT_KINDS.has(meta.kind)) {
        (out ??= {})[meta.ref] = meta.display ?? "Submitted";
      }
    }
    return out ?? EMPTY_RESULTS;
  },
  EMPTY_RESULTS,
  (a, b) => {
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
  },
);

// ---------------------------------------------------------------- turn state

export function lastMessage(s: Msgs): ChatMessage | undefined {
  const id = s.messageIds[s.messageIds.length - 1];
  return id === undefined ? undefined : s.messages[id];
}

/** A reply is being produced (or about to be): sending is disabled, Stop is offered. */
export function selectBusy(s: State): boolean {
  if (s.creating || s.pending) return true;
  const last = lastMessage(s);
  if (last?.status === "streaming") return true;
  return !!s.currentId && !!s.status[s.currentId]?.busy && last?.role === "user";
}

/** Waiting for the first token of a reply that has no tutor message yet. */
export function selectAwaitingReply(s: State): boolean {
  if (s.creating || s.pending) return true;
  const last = lastMessage(s);
  return last?.role === "user" && !!s.currentId && !!s.status[s.currentId]?.busy;
}

export const selectCurrentSession = (s: State) =>
  s.currentId ? s.sessions.find((x) => x.id === s.currentId) ?? null : null;

/** Settings in effect: the open session's, or the draft for the next new session. */
export function selectSettings(s: State): Settings {
  if (s.creating) return s.creating.settings;
  const cur = selectCurrentSession(s);
  return cur ? { model: cur.model, effort: cur.effort } : s.draft;
}

/** The board waits for a prediction: it asks for one, none is locked in yet, and the student
 *  hasn't moved on (it belongs to the latest message of the chat). */
export function selectPredictGate(s: State, entry: BoardEntry): boolean {
  if (!entry.predict || s.predictions[entry.key] !== undefined) return false;
  return s.messageIds[s.messageIds.length - 1] === entry.messageId;
}

/** "While you wait" has something for the student: a question to answer, or a new project to say yes to. */
export const waitNeedsYou = (w: WaitState | null): boolean => !!w && ((!!w.question && !w.question.result) || !!w.ask);
