// Instant, local grading for quiz questions. Pure functions, unit tested.
import type { ClozeQuestion, McqQuestion, MultiQuestion, OrderQuestion } from "./parse";

const NUM_RE = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
const THOUSANDS_RE = /^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/;

/**
 * Canonical form of a typed answer: case- and whitespace-insensitive, typographic quotes and
 * dashes folded, wrapping quotes and trailing sentence punctuation removed, and a leading
 * English article dropped when something remains ("the mitochondria" ~ "mitochondria").
 */
export function normalizeAnswer(s: string): string {
  let t = s
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[‘’‛′`]/g, "'")
    .replace(/[“”‟″]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  t = t.replace(/^["']+(.*?)["']+$/, "$1").trim();
  t = t.replace(/^[¿¡]+/, "").replace(/[.,;:!?…]+$/u, "").trim();
  const art = /^(the|an|a) (.+)$/.exec(t);
  if (art) t = art[2]!;
  return t.replace(/\s+/g, "");
}

function asNumber(t: string): number | null {
  const s = THOUSANDS_RE.test(t) ? t.replace(/,/g, "") : t;
  return NUM_RE.test(s) ? Number(s) : null;
}

/** Does the typed answer match one accepted answer? */
export function answerMatches(given: string, accepted: string): boolean {
  const a = normalizeAnswer(given);
  const b = normalizeAnswer(accepted);
  if (!a) return false;
  if (a === b) return true;
  const x = asNumber(a);
  const y = asNumber(b);
  return x !== null && y !== null && Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x), Math.abs(y));
}

export function gradeMcq(q: McqQuestion, choice: number): boolean | null {
  return q.answer === null ? null : choice === q.answer;
}

export function gradeMulti(q: MultiQuestion, selected: number[]): boolean | null {
  if (q.answer === null) return null;
  const s = new Set(selected);
  return s.size === q.answer.length && q.answer.every((i) => s.has(i));
}

export interface ClozeVerdict {
  /** null when some blank has no answer key (the tutor judges it). */
  correct: boolean | null;
  perBlank: boolean[];
}

export function gradeCloze(q: ClozeQuestion, values: string[]): ClozeVerdict {
  const perBlank = q.blanks.map((acc, i) => acc.some((a) => answerMatches(values[i] ?? "", a)));
  const keyed = q.blanks.every((acc) => acc.length > 0);
  return { correct: keyed ? perBlank.every(Boolean) : null, perBlank };
}

export interface OrderVerdict {
  correct: boolean;
  /** How many items sit in their correct position. */
  inPlace: number;
  perItem: boolean[];
}

/** `order` lists indices into q.items in the order the student arranged them. */
export function gradeOrder(q: OrderQuestion, order: number[]): OrderVerdict {
  // Compare texts, not indices, so duplicate items are interchangeable.
  const perItem = order.map((idx, pos) => normalizeAnswer(q.items[idx] ?? "") === normalizeAnswer(q.items[pos] ?? ""));
  const inPlace = perItem.filter(Boolean).length;
  return { correct: inPlace === q.items.length, inPlace, perItem };
}

/** FNV-1a, for stable seeds. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Deterministic shuffle of 0..n-1 (stable across re-renders and reloads for the same seed).
 * Never returns the identity order when n >= 2, so an order question never starts solved.
 */
export function seededShuffle(n: number, seed: number): number[] {
  const out = Array.from({ length: n }, (_, i) => i);
  let s = seed || 1;
  const rand = () => {
    // mulberry32
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  if (n >= 2 && out.every((v, i) => v === i)) out.push(out.shift()!);
  return out;
}
