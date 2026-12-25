// Deterministic checks on tutor replies. Pure: unit-tested, no model calls.

import { parseSegments, type BlockSegment } from "../src/shared/blocks";
import { lintBoard, type LintIssue } from "../src/web/board/lint";
import { parseExercise, parseQuiz, parseWorked } from "../src/web/blocks/parse";
import { parseMarks } from "../src/shared/mastery";
import { parseMastery } from "../src/web/blocks/mastery";
import { parseTeachBack } from "../src/web/blocks/teachback";
import { parseRememberCards } from "../src/shared/review";
import { parseSkillLines } from "../src/shared/skills";

const TOOL_TAGS = new Set(["board", "explainer", "quiz", "exercise", "worked", "teachback", "choices", "mastery"]);
const VISUAL_TAGS = new Set(["board", "explainer"]);
const FILLER = /^(great|good|excellent|nice|awesome|perfect|love (this|that)|what a|happy to|glad|sure|absolutely|of course|let'?s dive|let'?s get started|alright|okay so)\b/i;

// Imperative endings that still hand the student a task ("Give it a guess.", "Try it.").
const PROMPT_ENDING = /(?:^|[.!?]\s+)(?:give it a (?:guess|try)|try|predict|guess|pick|choose|sketch|draw|write|explain|tell me)\b[^.!?]*[.!]?\s*$/i;

export const LIMITS = { proseWords: 75, proseSentences: 5, questions: 1 };

export interface BoardCheck {
  tag: "board" | "explainer";
  elements: number;
  coverage: number;
  errors: LintIssue[];
  warnings: LintIssue[];
}

export interface TurnAnalysis {
  blocks: string[];
  usesTool: boolean;
  visual: boolean;
  proseWords: number;
  proseSentences: number;
  /** Question marks in prose, outside blocks. */
  questions: number;
  /** The turn hands the student something to respond to (a question or an interactive block). */
  endsWithPrompt: boolean;
  filler: string | null;
  blockErrors: string[];
  boards: BoardCheck[];
}

function prose(text: string): string {
  return parseSegments(text, true)
    .filter((s) => s.kind === "text")
    .map((s) => (s.kind === "text" ? s.text : ""))
    .join("\n")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\$\$[\s\S]*?\$\$/g, " x ")
    .trim();
}

function checkBlock(b: BlockSegment): string | null {
  if (b.truncated) return `${b.tag}: never closed`;
  switch (b.tag) {
    case "quiz": {
      const q = parseQuiz(b.body);
      if (!q || q.questions.length === 0) return "quiz: JSON unreadable";
      if (q.questions.length > 4) return `quiz: ${q.questions.length} questions (max 4)`;
      return null;
    }
    case "exercise":
      return parseExercise(b.body, b.attrs) ? null : "exercise: JSON unreadable";
    case "choices": {
      const n = b.body.split("\n").filter((l) => l.trim()).length;
      return n >= 2 && n <= 4 ? null : `choices: ${n} options (want 2-4)`;
    }
    case "skills": {
      const bad = b.body.split("\n").filter((l) => l.trim() && parseSkillLines(l).length === 0);
      return bad.length ? `skills: ${bad.length} malformed lines` : null;
    }
    case "remember":
      return parseRememberCards(b.body).length ? null : "remember: no Q/A pairs";
    case "worked":
      return parseWorked(b.body, b.attrs) ? null : "worked: JSON unreadable";
    case "teachback":
      return parseTeachBack(b.body, b.attrs) ? null : "teachback: no prompt";
    case "mastery":
      return parseMastery(b.body) ? null : "mastery: JSON unreadable";
    case "verdict":
      return parseMarks(b.body).length ? null : "verdict: no marks";
    default:
      return null;
  }
}

export function analyzeTurn(text: string): TurnAnalysis {
  const segs = parseSegments(text, true);
  const blocks = segs.filter((s): s is BlockSegment => s.kind === "block");
  const p = prose(text);
  const sentences = p.split(/(?<=[.!?])\s+/).filter((s) => /\w/.test(s));
  const last = segs.at(-1);
  const lastIsInteractive = last?.kind === "block" && ["choices", "quiz", "exercise", "worked", "teachback", "mastery"].includes(last.tag);
  const firstLine = p.split("\n")[0]?.trim() ?? "";
  const boards: BoardCheck[] = blocks
    .filter((b) => b.tag === "board" || b.tag === "explainer")
    .map((b) => {
      const r = lintBoard(b.body);
      return {
        tag: b.tag as "board" | "explainer",
        elements: r.elements,
        coverage: r.coverage,
        errors: r.issues.filter((i) => i.severity === "error"),
        warnings: r.issues.filter((i) => i.severity === "warn"),
      };
    });
  return {
    blocks: blocks.map((b) => b.tag),
    usesTool: blocks.some((b) => TOOL_TAGS.has(b.tag)),
    visual: blocks.some((b) => VISUAL_TAGS.has(b.tag)),
    proseWords: p.split(/\s+/).filter(Boolean).length,
    proseSentences: sentences.length,
    questions: (p.match(/\?/g) ?? []).length,
    endsWithPrompt: /\?\s*$/.test(p) || PROMPT_ENDING.test(p) || lastIsInteractive || blocks.some((b) => ["choices", "quiz", "exercise", "worked", "teachback", "mastery"].includes(b.tag)),
    filler: FILLER.exec(firstLine)?.[0] ?? null,
    blockErrors: blocks.map(checkBlock).filter((e): e is string => !!e),
    boards,
  };
}

export interface TurnRecord extends TurnAnalysis {
  index: number;
  text: string;
  ttftMs?: number;
  totalMs?: number;
  /** The model produced a (hidden) thinking block before replying. */
  thought?: boolean;
}

export interface ConversationScore {
  turns: number;
  toolRate: number;
  visualTurns: number;
  firstVisualTurn: number | null;
  firstToolTurn: number | null;
  tooLong: number;
  multiQuestion: number;
  noPrompt: number;
  filler: number;
  blockErrors: number;
  boardErrors: number;
  medianTtftMs: number | null;
}

export function scoreConversation(turns: TurnRecord[]): ConversationScore {
  const n = turns.length || 1;
  const ttfts = turns.map((t) => t.ttftMs).filter((v): v is number => typeof v === "number").sort((a, b) => a - b);
  return {
    turns: turns.length,
    toolRate: turns.filter((t) => t.usesTool).length / n,
    visualTurns: turns.filter((t) => t.visual).length,
    firstVisualTurn: turns.find((t) => t.visual)?.index ?? null,
    firstToolTurn: turns.find((t) => t.usesTool)?.index ?? null,
    tooLong: turns.filter((t) => t.proseWords > LIMITS.proseWords || t.proseSentences > LIMITS.proseSentences).length,
    multiQuestion: turns.filter((t) => t.questions > LIMITS.questions).length,
    noPrompt: turns.filter((t) => !t.endsWithPrompt).length,
    filler: turns.filter((t) => t.filler).length,
    blockErrors: turns.reduce((a, t) => a + t.blockErrors.length, 0),
    boardErrors: turns.reduce((a, t) => a + t.boards.reduce((b, x) => b + x.errors.length, 0), 0),
    medianTtftMs: ttfts.length ? ttfts[Math.floor(ttfts.length / 2)]! : null,
  };
}
