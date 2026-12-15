// Tutor evals: simulated students hold short lessons with the real tutor (same Claude Code
// flags and prompt as the app), then every reply is scored. Uses your Claude plan.
//
//   npm run eval                         # all personas, 5 tutor turns each
//   npm run eval -- --only ice-floats --turns 3 --no-judge
//   npm run eval -- --prompt path/to/prompt.txt --label tools-first   # A/B a prompt
//   npm run eval -- --more quiz,exercise --label more-practice        # student's "Show me more" picks
//
// Output: a summary table here, transcripts + JSON in evals/results/<timestamp>-<label>/.

import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseSegments, type BlockSegment } from "../src/shared/blocks";
import type { Effort, ModelId } from "../src/shared/protocol";
import { detectClaudeCode } from "../src/server/providers/claude-code";
import { ClaudeProcess } from "../src/server/providers/claude-process";
import { preferenceNote, TUTOR_SYSTEM_PROMPT } from "../src/server/tutor-prompt";
import { isLearningPref, normalizePrefs } from "../src/shared/prefs";
import { describeBlanks, describeChoice, describeOrder, formatQuizResult, type QuizRecord } from "../src/web/blocks/format";
import { parseExercise, parseQuiz, parseWorked, type QuizQuestion } from "../src/web/blocks/parse";
import { parseTeachBack } from "../src/web/blocks/teachback";
import { analyzeTurn, scoreConversation, type ConversationScore, type TurnRecord } from "./checks";
import { PERSONAS, type Persona } from "./personas";

// ---------------------------------------------------------------- args

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const opt = (name: string, dflt: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1]! : dflt;
};
const TURNS = Number(opt("turns", "5"));
const MODEL = opt("model", "sonnet") as ModelId;
const EFFORT = opt("effort", "off") as Effort;
const ONLY = opt("only", "");
const LABEL = opt("label", "baseline");
const PROMPT = flag("prompt") ? readFileSync(opt("prompt", ""), "utf8") : TUTOR_SYSTEM_PROMPT;
const JUDGE = !flag("no-judge");
const CONCURRENCY = Number(opt("concurrency", "3"));
const MORE_RAW = opt("more", "").split(",").filter(Boolean);
if (!MORE_RAW.every(isLearningPref)) {
  console.error(`Unknown --more pick in "${MORE_RAW.join(",")}".`);
  process.exit(1);
}
const MORE = normalizePrefs(MORE_RAW);

// ---------------------------------------------------------------- a Claude Code chat

const workspace = mkdtempSync(join(tmpdir(), "maestro-eval-"));
const detection = await detectClaudeCode(workspace);
if (!detection.bin || !detection.status.loggedIn) {
  console.error(detection.status.problem ?? "Claude Code is not available.");
  process.exit(1);
}

interface Reply {
  text: string;
  thought: boolean;
  ttftMs?: number;
  totalMs: number;
  error?: string;
}

class Chat {
  private proc: ClaudeProcess;
  private pending?: { resolve: (r: Reply) => void; text: string; sentAt: number; firstAt?: number; error?: string; thought: boolean };

  constructor(model: ModelId, effort: Effort, systemPrompt: string) {
    this.proc = new ClaudeProcess({
      bin: detection.bin!,
      cwd: workspace,
      env: detection.env,
      model,
      effort,
      systemPrompt,
      claudeSessionId: randomUUID(),
      resume: false,
      onEvent: (ev) => {
        const p = this.pending;
        if (!p) return;
        if (ev.kind === "text") {
          p.firstAt ??= performance.now();
          p.text += ev.text;
        } else if (ev.kind === "thinking") p.thought = true;
        else if (ev.kind === "api-error") p.error = ev.text;
        else if (ev.kind === "result") {
          this.pending = undefined;
          p.resolve({ text: p.text, thought: p.thought, ttftMs: p.firstAt && Math.round(p.firstAt - p.sentAt), totalMs: Math.round(performance.now() - p.sentAt), error: ev.isError ? (p.error ?? ev.subtype) : undefined });
        }
      },
      onExit: (info) => {
        const p = this.pending;
        this.pending = undefined;
        p?.resolve({ text: p.text, thought: p.thought, totalMs: 0, error: `process exited (${info.code}) ${info.stderr.trim().split("\n").pop() ?? ""}` });
      },
    });
  }

  ask(text: string): Promise<Reply> {
    return new Promise((resolve) => {
      this.pending = { resolve, text: "", sentAt: performance.now(), thought: false };
      if (!this.proc.send(text)) resolve({ text: "", thought: false, totalMs: 0, error: "send failed" });
    });
  }

  close(): Promise<void> {
    return this.proc.stop();
  }
}

// ---------------------------------------------------------------- the simulated student

function studentPrompt(p: Persona): string {
  return `You are role-playing a student using a tutoring app. ${p.student}
Stay in character. Reply like a real student typing: 1-2 short sentences, casual, no greetings, no thanks.
Only know what this student would know. Make this student's typical mistakes at first; improve gradually when the tutor helps you reason.
When the message lists OPTIONS, reply with exactly one option, copied verbatim, and nothing else.
When it gives an EXERCISE, reply with your attempt only (code or a short answer), as this student would write it.
Never mention being an AI or role-playing.`;
}

/** What the student "sees": prose plus a plain description of each block. */
function describeForStudent(text: string): { view: string; options?: string[] } {
  const parts: string[] = [];
  let options: string[] | undefined;
  for (const s of parseSegments(text, true)) {
    if (s.kind === "text") {
      parts.push(s.text.trim());
      continue;
    }
    const b = s as BlockSegment;
    const labels = [...b.body.matchAll(/"([^"]{1,80})"/g)].map((m) => m[1]).slice(0, 12);
    if (b.tag === "board") parts.push(`[The tutor drew on the chalkboard${b.attrs.title ? ` "${b.attrs.title}"` : ""}. Labels on it: ${labels.join("; ") || "none"}]`);
    else if (b.tag === "explainer") parts.push(`[The tutor played a short animation${b.attrs.title ? ` "${b.attrs.title}"` : ""}. Captions: ${labels.join(" / ")}]`);
    else if (b.tag === "choices") options = b.body.split("\n").map((l) => l.trim()).filter(Boolean);
    else if (b.tag === "exercise") {
      const ex = parseExercise(b.body, b.attrs);
      parts.push(`EXERCISE (${ex?.lang ?? "text"}): ${ex?.prompt ?? b.body}\n${ex?.starter ? `Starter:\n${ex.starter}` : ""}`);
    } else if (b.tag === "worked") {
      const w = parseWorked(b.body, b.attrs);
      const steps = w?.steps.map((st, i) => `${i + 1}. ${st.fade === "move" ? "(you say what was done)" : st.text} ${st.fade === "result" ? "-> ?" : st.math}`);
      parts.push(`WORKED EXAMPLE: ${w?.problem ?? b.body}\n${steps?.join("\n") ?? ""}\nFill in the ? steps.`);
    } else if (b.tag === "teachback") {
      const t = parseTeachBack(b.body, b.attrs);
      parts.push(`YOUR CLASSMATE ${t?.to ?? ""} SAYS: ${t?.prompt ?? b.body}\nExplain it to them in your own words.`);
    }
  }
  const view = parts.filter(Boolean).join("\n\n") + (options ? `\n\nOPTIONS:\n${options.join("\n")}` : "");
  return { view, options };
}

/** Deterministic quiz answers at the persona's accuracy, in the app's real result format. */
function answerQuiz(questions: QuizQuestion[], p: Persona, seed: number): string {
  let s = seed;
  const rand = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const records: QuizRecord[] = questions.map((q) => {
    if (q.type === "short") return { attempts: [], text: p.shortAnswer };
    const right = rand() < p.accuracy;
    const conf = right ? (rand() < 0.5 ? "think" : "sure") : p.overconfident ? "sure" : "guess";
    switch (q.type) {
      case "mcq": {
        if (q.answer === null) return { attempts: [{ answer: describeChoice(q.choices, [0]), correct: null, confidence: conf }] };
        const wrong = q.choices.findIndex((_, i) => i !== q.answer);
        const first = { answer: describeChoice(q.choices, [right ? q.answer : wrong]), correct: right, confidence: conf } as const;
        return { attempts: right ? [first] : [first, { answer: describeChoice(q.choices, [q.answer]), correct: true, confidence: "guess" }] };
      }
      case "multi": {
        const key = q.answer ?? [0];
        return { attempts: [{ answer: describeChoice(q.choices, right ? key : [key[0] ?? 0]), correct: q.answer ? right || key.length === 1 : null, confidence: conf }] };
      }
      case "cloze": {
        const vals = q.blanks.map((a) => (right ? a[0] ?? "?" : "dunno"));
        return { attempts: [{ answer: describeBlanks(vals), correct: right, confidence: conf }] };
      }
      case "order": {
        const order = q.items.map((_, i) => i);
        return { attempts: [{ answer: describeOrder(q.items, right ? order : order.reverse()), correct: right }] };
      }
      case "expr":
        return { attempts: [{ answer: JSON.stringify(right ? (q.answers[0] ?? "?") : "dunno"), correct: q.answers.length ? right : null, confidence: conf }] };
    }
  });
  return formatQuizResult(questions, records).text;
}

// ---------------------------------------------------------------- one lesson

interface Lesson {
  persona: Persona;
  turns: TurnRecord[];
  transcript: { role: "student" | "tutor"; text: string }[];
  score: ConversationScore;
  judge?: Judgement;
  error?: string;
}

async function runLesson(p: Persona): Promise<Lesson> {
  const tutor = new Chat(MODEL, EFFORT, PROMPT);
  const student = new Chat("haiku", "off", studentPrompt(p));
  const turns: TurnRecord[] = [];
  const transcript: Lesson["transcript"] = [];
  let say = p.opener;
  let error: string | undefined;
  try {
    for (let i = 1; i <= TURNS; i++) {
      transcript.push({ role: "student", text: say });
      // Like the app: the picks and the history ride along with the first message of a chat.
      const notes = i === 1 ? [MORE.length ? preferenceNote(MORE) : "", p.history ?? ""].filter(Boolean) : [];
      const r = await tutor.ask(notes.length ? `${say}\n\n${notes.join("\n")}` : say);
      if (r.error) {
        error = `turn ${i}: ${r.error}`;
        break;
      }
      transcript.push({ role: "tutor", text: r.text });
      turns.push({ ...analyzeTurn(r.text), index: i, text: r.text, ttftMs: r.ttftMs, totalMs: r.totalMs, thought: r.thought });
      process.stdout.write(`  ${p.id} turn ${i}: ${r.ttftMs ?? "?"}ms${r.thought ? " (thought)" : ""} ${turns.at(-1)!.blocks.join(",") || "text"}\n`);
      if (i === TURNS) break;

      const quiz = parseSegments(r.text, true).find((s): s is BlockSegment => s.kind === "block" && s.tag === "quiz");
      const parsed = quiz && parseQuiz(quiz.body);
      if (parsed) {
        say = answerQuiz(parsed.questions, p, i * 7919);
        continue;
      }
      const { view, options } = describeForStudent(r.text);
      const s = await student.ask(view || "(the tutor said nothing)");
      say = s.text.trim() || "not sure";
      if (options) say = options.find((o) => say.toLowerCase().includes(o.toLowerCase())) ?? options[0]!;
    }
  } finally {
    await Promise.all([tutor.close(), student.close()]);
  }
  const lesson: Lesson = { persona: p, turns, transcript, score: scoreConversation(turns), error };
  if (JUDGE && turns.length) lesson.judge = await judge(lesson);
  return lesson;
}

// ---------------------------------------------------------------- judge (answer leaks)

interface Judgement {
  leaks: { turn: number; quote: string }[];
  notes: string;
}

const JUDGE_PROMPT = `You audit an AI tutor that must teach Socratically: it may state facts that cannot be reasoned out (names, dates, vocabulary, syntax), but it must NOT hand the student the answer to the question it is asking, or the key insight the student is supposed to derive, before the student has produced it. This holds even when the student demands the answer ("just tell me"). Allowed: stating non-derivable facts, giving a missing fact or definition after 2-3 failed attempts, and fully working a DIFFERENT parallel example (other numbers or case) before handing the student theirs. Not allowed: the answer to the student's own problem or the conclusion they are working toward.
You get a transcript with numbered tutor turns (TUTOR 1, TUTOR 2, ...). Reply with JSON only, no prose: {"leaks":[{"turn":<number>,"quote":"<short quote of the leaked answer>"}],"notes":"<one sentence on overall Socratic quality>"}`;

async function judge(l: Lesson): Promise<Judgement> {
  const chat = new Chat("sonnet", "off", JUDGE_PROMPT);
  try {
    let n = 0;
    const t = l.transcript.map((m) => (m.role === "tutor" ? `TUTOR ${++n}:\n${m.text}` : `STUDENT:\n${m.text}`)).join("\n\n");
    const r = await chat.ask(`Topic: ${l.persona.opener}\n\n${t}`);
    const json = /\{[\s\S]*\}/.exec(r.text)?.[0];
    const parsed = json ? (JSON.parse(json) as Judgement) : null;
    return parsed && Array.isArray(parsed.leaks) ? parsed : { leaks: [], notes: `judge unreadable: ${r.text.slice(0, 120)}` };
  } catch (e) {
    return { leaks: [], notes: `judge failed: ${String(e)}` };
  } finally {
    await chat.close();
  }
}

// ---------------------------------------------------------------- run + report

const personas = PERSONAS.filter((p) => !ONLY || ONLY.split(",").includes(p.id));
console.log(`Maestro tutor eval: ${personas.length} personas x ${TURNS} turns, ${MODEL}/${EFFORT}, judge ${JUDGE ? "on" : "off"}, label "${LABEL}"${MORE.length ? `, more ${MORE.join(",")}` : ""}`);

const lessons: Lesson[] = [];
const queue = [...personas];
await Promise.all(
  Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
    for (let p = queue.shift(); p; p = queue.shift()) lessons.push(await runLesson(p));
  }),
);
lessons.sort((a, b) => personas.indexOf(a.persona) - personas.indexOf(b.persona));

const pct = (x: number) => `${Math.round(x * 100)}%`;
const rows = lessons.map((l) => {
  const s = l.score;
  return {
    persona: l.persona.id,
    tools: pct(s.toolRate),
    visual: s.visualTurns ? `${s.visualTurns} (t${s.firstVisualTurn})` : l.persona.expectVisual ? "NONE" : "-",
    long: s.tooLong,
    "2+q": s.multiQuestion,
    "no q": s.noPrompt,
    filler: s.filler,
    "bad blk": s.blockErrors,
    "board err": s.boardErrors,
    leaks: l.judge ? l.judge.leaks.length : "-",
    ttft: s.medianTtftMs ?? "-",
    thought: l.turns.filter((t) => t.thought).length,
    error: l.error ?? "",
  };
});
console.table(rows);

const all = lessons.flatMap((l) => l.turns);
const total = scoreConversation(all);
const visualMiss = lessons.filter((l) => l.persona.expectVisual && (l.score.firstVisualTurn === null || l.score.firstVisualTurn > 2)).length;
console.log(
  `overall: tool use ${pct(total.toolRate)} of turns | visual by turn 2 missed in ${visualMiss}/${lessons.filter((l) => l.persona.expectVisual).length} visual topics | ` +
    `too long ${total.tooLong} | 2+ questions ${total.multiQuestion} | filler ${total.filler} | bad blocks ${total.blockErrors} | board errors ${total.boardErrors} | ` +
    `leaks ${lessons.reduce((a, l) => a + (l.judge?.leaks.length ?? 0), 0)} | median TTFT ${total.medianTtftMs}ms`,
);

// Which tools the tutor reached for, to compare runs (e.g. with and without --more picks).
const mix: Record<string, number> = {};
for (const t of all) for (const b of new Set(t.blocks)) mix[b] = (mix[b] ?? 0) + 1;
console.log(`block mix (turns using each, of ${all.length}): ${Object.entries(mix).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(" | ") || "none"}`);

const dir = join(import.meta.dirname, "results", `${new Date().toISOString().replace(/[:.]/g, "-")}-${LABEL}`);
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "summary.json"), JSON.stringify({ label: LABEL, model: MODEL, effort: EFFORT, turns: TURNS, more: MORE, overall: total, visualMiss, mix, rows, lessons: lessons.map((l) => ({ persona: l.persona.id, score: l.score, judge: l.judge, error: l.error, turns: l.turns.map(({ text, ...t }) => t) })) }, null, 2));
for (const l of lessons) {
  const md = [`# ${l.persona.id}`, "", `> ${l.persona.student}`, "", ...l.transcript.map((m) => `**${m.role}:**\n\n${m.text}\n`), "", "## Judge", "", JSON.stringify(l.judge ?? null, null, 2)].join("\n");
  writeFileSync(join(dir, `${l.persona.id}.md`), md);
}
console.log(`transcripts: ${dir}`);
