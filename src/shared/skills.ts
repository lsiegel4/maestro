// The tutor's <skills> blocks: one "Name = level" line per subskill (levels 0-5), with an
// optional note in parentheses about a mistake that keeps coming back. Shared by the skill
// map in the browser and the server's summary of earlier chats.

import type { BlockSegment } from "./blocks.js";

export interface Skill {
  name: string;
  level: number;
  /** A recurring mistake, e.g. "loses track of return values". For the tutor, not shown in the map. */
  note?: string;
}

export interface SkillMap {
  topic: string | null;
  skills: Skill[];
}

const SKILL_LINE_RE = /^\s*[-*]?\s*(.+?)\s*[=:]\s*([0-5])(?:\s*\/\s*5)?\s*(?:\((.*)\))?\s*$/;
const MAX_NOTE = 120;

export function parseSkillLines(body: string): Skill[] {
  const out: Skill[] = [];
  for (const line of body.split("\n")) {
    const m = SKILL_LINE_RE.exec(line);
    if (!m) continue;
    const skill: Skill = { name: m[1]!, level: Number(m[2]) };
    const note = m[3]?.trim().slice(0, MAX_NOTE);
    if (note) skill.note = note;
    out.push(skill);
  }
  return out;
}

/** Merge skills blocks in order: a later line replaces the level and note of the same
 *  (case-insensitive) name; first-seen order and spelling are kept. */
export function mergeSkillBlocks(blocks: BlockSegment[]): SkillMap | null {
  if (blocks.length === 0) return null;
  let topic: string | null = null;
  const byName = new Map<string, Skill>();
  for (const b of blocks) {
    if (typeof b.attrs.topic === "string" && b.attrs.topic.trim()) topic = b.attrs.topic.trim();
    for (const sk of parseSkillLines(b.body)) {
      const k = sk.name.toLowerCase();
      const existing = byName.get(k);
      byName.set(k, existing ? { ...sk, name: existing.name } : sk);
    }
  }
  if (byName.size === 0) return null;
  return { topic, skills: [...byName.values()] };
}
