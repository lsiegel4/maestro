// Suggests model + thinking settings from what the student typed. Pure keyword
// heuristics: cheap enough to run while typing, and easy to reason about.

import type { Effort, ModelId } from "../../shared/protocol";

export interface Settings {
  model: ModelId;
  effort: Effort;
}

export interface Suggestion extends Settings {
  reason: string;
  /** "deep": needs careful thinking. "drill": fast recall. "default": general learning. */
  kind: "deep" | "drill" | "default";
}

const EFFORT_RANK: Record<Effort, number> = { off: 0, low: 1, medium: 2, high: 3 };

const DEEP_RULES: { re: RegExp; reason: string }[] = [
  {
    re: /\b(prove|proofs?|proving|derivations?|derive|deriving|show that|induction|theorems?|lemmas?)\b/i,
    reason: "Proofs go better with Careful thinking.",
  },
  {
    re: /\b(integrals?|integrat(e|ion|ing)|derivatives?|differentiat\w*|differential equations?|calculus|linear algebra|matri(x|ces)|eigen\w*|systems? of equations|word problems?|multi-?step|step[- ]by[- ]step|optimi[sz]ation)\b/i,
    reason: "Multi-step math goes better with Careful thinking.",
  },
  {
    re: /\b(debug\w*|bugs?|stack ?traces?|traceback|segfault|exceptions?|not working|doesn'?t work|won'?t compile)\b/i,
    reason: "Debugging goes better with Careful thinking.",
  },
  {
    re: /\b(algorithms?|big[- ]?o|time complexity|dynamic programming|graph search|dijkstra|sorting)\b/i,
    reason: "Algorithms go better with Careful thinking.",
  },
];

const DRILL_RE =
  /\b(flash ?cards?|vocab(ulary)?|drills?|drilling|drill me|quick quiz|quiz me|memori[sz](e|ing)|conjugations?|times tables?)\b/i;

const same = (a: Settings, b: Settings) => a.model === b.model && a.effort === b.effort;

/**
 * @returns settings that fit `text` better than `current`, or null when `current` already fits
 * (or the text is too short to judge).
 */
export function suggestSettings(text: string, current: Settings): Suggestion | null {
  const t = text.trim();
  if (t.length < 4) return null;

  const deep = DEEP_RULES.find((r) => r.re.test(t));
  if (deep) {
    // Already thinking carefully on a capable model: nothing to suggest (never downgrade).
    if (current.model !== "haiku" && EFFORT_RANK[current.effort] >= EFFORT_RANK.medium) return null;
    const model: ModelId = current.model === "opus" ? "opus" : "sonnet";
    return { model, effort: "medium", reason: deep.reason, kind: "deep" };
  }

  if (DRILL_RE.test(t)) {
    const target: Settings = { model: "haiku", effort: "off" };
    if (same(current, target)) return null;
    return { ...target, reason: "Drills and vocab go fastest with Haiku on Instant.", kind: "drill" };
  }

  if (t.length < 12) return null;
  const target: Settings = { model: "sonnet", effort: "off" };
  if (same(current, target)) return null;
  const reason =
    current.model === "haiku"
      ? "Sonnet explains new ideas better than Haiku."
      : current.model === "opus"
        ? "Sonnet is faster and plenty for this."
        : "This doesn't need extra thinking. Instant replies start sooner.";
  return { ...target, reason, kind: "default" };
}
