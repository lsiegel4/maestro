// Streaming segmenter for tutor replies: splits raw text into Markdown text and
// teaching blocks (see docs/teaching-blocks.md). Pure and cheap enough to rerun on
// every token: replies are short, and keeping it stateless avoids sync bugs.

export const BLOCK_TAGS = ["board", "explainer", "quiz", "exercise", "worked", "teachback", "choices", "skills", "remember", "mastery", "verdict"] as const;
export type BlockTag = (typeof BLOCK_TAGS)[number];

export interface TextSegment {
  kind: "text";
  text: string;
}

export interface BlockSegment {
  kind: "block";
  tag: BlockTag;
  attrs: Record<string, string | true>;
  /** Complete lines only (a partially streamed last line is withheld until it ends). */
  body: string;
  /** True once the closing tag arrived, or the stream ended. */
  closed: boolean;
  /** True when the stream ended before the closing tag. */
  truncated: boolean;
  /** Position among this message's blocks; stable while streaming, usable as a key. */
  index: number;
}

export type Segment = TextSegment | BlockSegment;

const OPEN_RE = new RegExp(`^<(${BLOCK_TAGS.join("|")})(\\s[^>]*)?>$`);
const OPEN_PREFIX_RE = new RegExp(`^<(${BLOCK_TAGS.join("|")})(\\s|>|$)`);
const ATTR_RE = /([a-zA-Z_][\w-]*)(?:\s*=\s*"([^"]*)")?/g;

export function parseAttrs(src: string): Record<string, string | true> {
  const out: Record<string, string | true> = {};
  for (const m of src.matchAll(ATTR_RE)) out[m[1]!] = m[2] ?? true;
  return out;
}

/** Could this partial line be the start of an opening tag? Then hold it back. */
function mightBeOpenTag(partial: string): boolean {
  const p = partial.trim();
  if (!p.startsWith("<")) return false;
  if (OPEN_PREFIX_RE.test(p)) return true;
  const name = p.slice(1);
  return /^[a-z]*$/.test(name) && BLOCK_TAGS.some((t) => t.startsWith(name));
}

/**
 * @param text raw reply text so far
 * @param complete true when the stream has ended (flushes partial lines, marks unclosed blocks truncated)
 */
export function parseSegments(text: string, complete = false): Segment[] {
  const segments: Segment[] = [];
  const lines = text.split("\n");
  // The last element is a partial line unless the text ends with "\n" (then it is "").
  const partial = lines.pop() ?? "";
  if (complete && partial !== "") lines.push(partial);

  let textBuf: string[] = [];
  let block: { tag: BlockTag; attrs: Record<string, string | true>; body: string[] } | null = null;
  let blockIndex = 0;

  const flushText = () => {
    if (textBuf.length === 0) return;
    const t = textBuf.join("\n");
    if (t.trim() !== "") segments.push({ kind: "text", text: t });
    textBuf = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (block) {
      if (trimmed === `</${block.tag}>`) {
        segments.push({ kind: "block", tag: block.tag, attrs: block.attrs, body: block.body.join("\n"), closed: true, truncated: false, index: blockIndex++ });
        block = null;
      } else {
        block.body.push(line);
      }
      continue;
    }
    const m = OPEN_RE.exec(trimmed);
    if (m) {
      flushText();
      block = { tag: m[1] as BlockTag, attrs: parseAttrs(m[2] ?? ""), body: [] };
    } else {
      textBuf.push(line);
    }
  }

  if (block) {
    segments.push({ kind: "block", tag: block.tag, attrs: block.attrs, body: block.body.join("\n"), closed: complete, truncated: complete, index: blockIndex++ });
  } else {
    if (!complete && partial !== "" && !mightBeOpenTag(partial)) textBuf.push(partial);
    flushText();
  }
  return segments;
}

/** Text the student would see with all blocks removed (for previews, titles, search). */
export function plainText(text: string): string {
  return parseSegments(text, true)
    .filter((s): s is TextSegment => s.kind === "text")
    .map((s) => s.text.trim())
    .join("\n\n");
}
