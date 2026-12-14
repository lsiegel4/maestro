// <teachback>: the student explains an idea to a (pretend) confused classmate. Explaining it
// in their own words is the strongest check that they understand it, and it shows the gaps.
import { parseLooseJson, stripFences } from "./parse";
import type { BlockResult } from "./types";

export interface TeachBack {
  /** Who the student explains to (a first name). */
  to: string;
  title: string;
  /** What the classmate believes or asks; shown to the student. */
  prompt: string;
  /** What a complete explanation must cover; for the tutor's check, never shown. */
  points: string[];
}

const MAX_EXPLANATION = 4000;

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Body is JSON {"prompt","points"}; a plain-text body is taken as the prompt. */
export function parseTeachBack(body: string, attrs: Record<string, string | true>): TeachBack | null {
  const to = text(attrs.to).slice(0, 40) || "a classmate";
  const title = text(attrs.title);
  const raw = parseLooseJson(body);
  let prompt = "";
  let points: string[] = [];
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const o = raw as Record<string, unknown>;
    prompt = text(o.prompt ?? o.question ?? o.text);
    const p = o.points ?? o.rubric ?? o.check;
    if (Array.isArray(p)) points = p.map(text).filter(Boolean);
    else if (text(p)) points = [text(p)];
  } else if (!stripFences(body).trim().startsWith("{")) {
    prompt = stripFences(body).trim();
  }
  if (!prompt) return null;
  return { to, title, prompt, points };
}

export function formatTeachBackResult(tb: TeachBack, explanation: string): BlockResult {
  const lines = [`[teachback] The student explained${tb.title ? ` "${tb.title}"` : ""} to ${tb.to}.`, `${tb.to}'s side: ${tb.prompt}`];
  lines.push("Their explanation:", '"""', explanation.trim().slice(0, MAX_EXPLANATION), '"""');
  if (tb.points.length) lines.push("Check it against:", ...tb.points.map((p) => `- ${p}`));
  return { text: lines.join("\n"), display: `Explained it to ${tb.to}` };
}

export function wordCount(s: string): number {
  return s.trim() ? s.trim().split(/\s+/).length : 0;
}
