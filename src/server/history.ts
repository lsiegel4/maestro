// What the student learned in earlier chats, as a short note the tutor gets with the first
// message of a new chat: per topic, the latest skill levels, the tutor's notes on recurring
// mistakes, and review cards the student forgot. Built from local data only.

import { parseSegments, type BlockSegment } from "../shared/blocks.js";
import { mergeSkillBlocks, type Skill } from "../shared/skills.js";
import type { Store } from "./db.js";

export interface TopicHistory {
  topic: string;
  /** Last time a chat on this topic was active (ms). */
  at: number;
  skills: Skill[];
  /** Fronts of review cards the student forgot at their latest review. */
  forgot: string[];
}

const MAX_TOPICS = 6;
const MAX_SKILLS = 8;
const MAX_FORGOT = 2;
const MAX_FRONT = 100;
const MAX_CHARS = 1500;
const DAY = 86_400_000;

/** Topics from every chat except `excludeSessionId`, most recently active first. */
export function collectHistory(store: Store, excludeSessionId?: string): TopicHistory[] {
  const sessions = new Map(store.listSessions().filter((s) => s.id !== excludeSessionId).map((s) => [s.id, s]));
  const blocksBySession = new Map<string, BlockSegment[]>();
  for (const { sessionId, text } of store.skillMapTexts()) {
    if (!sessions.has(sessionId)) continue;
    const blocks = blocksBySession.get(sessionId) ?? [];
    for (const seg of parseSegments(text, true)) {
      if (seg.kind === "block" && seg.tag === "skills" && seg.closed && !seg.truncated) blocks.push(seg);
    }
    blocksBySession.set(sessionId, blocks);
  }

  // Chats on the same topic merge, oldest chat first, so later levels and notes win.
  const topics = new Map<string, TopicHistory>();
  const entry = (topic: string, at: number) => {
    const key = topic.toLowerCase();
    let t = topics.get(key);
    if (!t) topics.set(key, (t = { topic, at, skills: [], forgot: [] }));
    t.at = Math.max(t.at, at);
    return t;
  };
  const topicOf = new Map<string, string>();
  const byAge = [...blocksBySession.keys()].sort((a, b) => sessions.get(a)!.createdAt - sessions.get(b)!.createdAt);
  for (const id of byAge) {
    const s = sessions.get(id)!;
    const map = mergeSkillBlocks(blocksBySession.get(id)!);
    if (!map) continue;
    const topic = map.topic ?? s.title;
    topicOf.set(id, topic);
    const t = entry(topic, s.updatedAt);
    for (const sk of map.skills) {
      const i = t.skills.findIndex((x) => x.name.toLowerCase() === sk.name.toLowerCase());
      if (i >= 0) t.skills[i] = { ...sk, name: t.skills[i]!.name };
      else t.skills.push(sk);
    }
  }
  for (const c of store.forgottenCards()) {
    // A card whose chat was deleted has no chat to date it by: leave it out.
    const s = c.sessionId ? sessions.get(c.sessionId) : undefined;
    if (!s) continue;
    const t = entry(topicOf.get(s.id) ?? c.topic, s.updatedAt);
    if (t.forgot.length < MAX_FORGOT) t.forgot.push(c.front.length > MAX_FRONT ? `${c.front.slice(0, MAX_FRONT - 1)}…` : c.front);
  }
  return [...topics.values()].sort((a, b) => b.at - a.at);
}

/** Midnight of the local day containing t. */
function dayStart(t: number): number {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Calendar days, so a chat last night reads "yesterday" (round: a DST day is 23 or 25 hours). */
function ago(at: number, now: number): string {
  const days = Math.max(0, Math.round((dayStart(now) - dayStart(at)) / DAY));
  if (days === 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  return `${Math.round(days / 30)} months ago`;
}

function topicLine(t: TopicHistory, now: number): string {
  const skills = t.skills.slice(0, MAX_SKILLS).map((s) => `${s.name} ${s.level}${s.note ? ` (${s.note})` : ""}`);
  let line = `- ${t.topic}, ${ago(t.at, now)}`;
  if (skills.length) line += `: ${skills.join("; ")}`;
  if (t.forgot.length) line += `. Forgot in review: ${t.forgot.map((f) => `"${f}"`).join("; ")}`;
  return line;
}

/** The [history] note, or "" when there is nothing to tell. */
export function historyNote(topics: TopicHistory[], now: number): string {
  const head = "[history] What the student learned in earlier chats (skill levels 0-5, most recent first):";
  let note = head;
  for (const t of topics.slice(0, MAX_TOPICS)) {
    const line = topicLine(t, now);
    if (note.length + 1 + line.length > MAX_CHARS) break;
    note += `\n${line}`;
  }
  return note === head ? "" : note;
}
