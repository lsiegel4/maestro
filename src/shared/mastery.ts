// The mastery check: the tutor asks a few questions (<mastery>), the student answers them all
// without feedback, and the tutor marks every one (<verdict>). Whether that finishes the topic is
// decided here, for the server and the browser alike, not by what the tutor says.

import type { BlockSegment, Segment } from "./blocks.js";
import type { ChatMessage } from "./protocol.js";

export interface Mark {
  skill: string;
  pass: boolean;
  /** For the student: what they showed, or where to look again. */
  note?: string;
}

export interface Verdict {
  messageId: string;
  /** The block's index in its message. */
  index: number;
  topic: string;
  marks: Mark[];
  /** This verdict finished the topic. */
  mastered: boolean;
}

const MARK_RE = /^\s*[-*]?\s*(.+?)\s*[=:]\s*(pass|miss)(?:ed)?\s*(?:\((.*)\))?\s*$/i;

/** One "Skill = pass (note)" or "Skill = miss (note)" per line. */
export function parseMarks(body: string): Mark[] {
  return body.split("\n").flatMap((line) => {
    const m = MARK_RE.exec(line);
    if (!m) return [];
    const note = m[3]?.trim();
    return [{ skill: m[1]!, pass: m[2]!.toLowerCase() === "pass", ...(note ? { note } : {}) }];
  });
}

/** The student's answers for the tutor. Questions are numbered at the start of a line; what the
 *  student typed is indented, so it can't pass for one. */
export function formatAnswers(topic: string, items: { skill: string; q: string; rubric: string; answer: string }[], retry: boolean): string {
  const indent = (s: string) => s.trim().replace(/\n/g, "\n   ");
  const lines = [`[mastery check${retry ? ", second try" : ""}] ${topic}`];
  items.forEach((it, i) => {
    lines.push(`${i + 1}. ${indent(it.skill)}`, `   Question: ${indent(it.q)}`);
    if (it.rubric) lines.push(`   Must contain: ${indent(it.rubric)}`);
    lines.push(`   Answer: ${indent(it.answer)}`);
  });
  return lines.join("\n");
}

/** Skills asked about: two questions on one skill share a mark. */
const countSkills = (text: string) => new Set(text.split("\n").flatMap((l) => /^\d+\. (.*)/.exec(l)?.[1]!.trim().toLowerCase() ?? [])).size;
const isSecondTry = (text: string) => text.startsWith("[mastery check, second try]");

/**
 * Every verdict in a chat, in order. A topic is mastered only by a verdict that follows submitted
 * answers, passes everything, and leaves nothing out: every skill of a check (a second try at a
 * slip belongs to its check), and on a recheck everything missed the last time.
 */
export function selectVerdicts(messages: Iterable<ChatMessage>, segments: (m: ChatMessage) => Segment[]): Verdict[] {
  const out: Verdict[] = [];
  let asked = 0; // skills answered and not marked yet
  let open = 0; // parts missed in the last verdict
  for (const m of messages) {
    if (m.role === "user") {
      if (m.meta?.kind === "mastery-result" && !(asked && isSecondTry(m.text))) asked = countSkills(m.text);
      continue;
    }
    for (const seg of segments(m)) {
      if (!isVerdict(seg)) continue;
      const marks = parseMarks(seg.body);
      if (marks.length === 0) continue;
      const missed = marks.filter((x) => !x.pass).length;
      const topic = typeof seg.attrs.topic === "string" ? seg.attrs.topic.trim() : "";
      out.push({ messageId: m.id, index: seg.index, topic, marks, mastered: asked > 0 && missed === 0 && marks.length >= Math.max(asked, open) });
      if (asked) open = missed;
      asked = 0;
    }
  }
  return out;
}

const isVerdict = (seg: Segment): seg is BlockSegment => seg.kind === "block" && seg.tag === "verdict" && seg.closed && !seg.truncated;
