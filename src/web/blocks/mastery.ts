// The questions of a <mastery> block: {"questions":[{"skill","kind","q","rubric"}]}.
import { parseLooseJson } from "./parse";

export interface MasteryQuestion {
  skill: string;
  /** The sort of task, shown above the question: "Find the mistake". */
  kind: string;
  q: string;
  /** What a full answer must contain; for the tutor's marking, never shown. */
  rubric: string;
}

const MAX_QUESTIONS = 8;
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export function parseMastery(body: string): MasteryQuestion[] | null {
  const raw = parseLooseJson(body);
  const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? (raw as { questions?: unknown }).questions : null;
  if (!Array.isArray(list)) return null;
  const out = list.flatMap((v) => {
    const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
    const q = text(o.q ?? o.question);
    return q ? [{ skill: text(o.skill) || "This topic", kind: text(o.kind), q, rubric: text(o.rubric) }] : [];
  });
  return out.length ? out.slice(0, MAX_QUESTIONS) : null;
}
