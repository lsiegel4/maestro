// A small Markdown renderer for tutor text. Produces React elements (never innerHTML for
// model text); KaTeX output is the only HTML injected, and KaTeX escapes its input.
// Supports: paragraphs, **bold**, *italic*, `code`, fenced code, - and 1. lists,
// $inline$ and $$display$$ math, [links](https://...), and # headings (rendered quietly).
// Streaming-aware: unclosed emphasis renders optimistically, unclosed math is held back
// so raw LaTeX never flashes.

import { memo, useMemo, type ReactNode } from "react";
import { renderMath, useMathReady } from "./math";

// ---------------------------------------------------------------- block level

export type MdBlock =
  | { t: "p"; src: string }
  | { t: "h"; src: string }
  | { t: "code"; lang: string; text: string; open: boolean }
  | { t: "math"; tex: string; open: boolean }
  | { t: "list"; ordered: boolean; start: number; items: string[] }
  | { t: "hr" };

const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})\s*([\w+#.-]*)\s*$/;
const BULLET_RE = /^\s{0,3}[-*+]\s+(.*)$/;
const ORDERED_RE = /^\s{0,3}(\d{1,9})[.)]\s+(.*)$/;
const HEADING_RE = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/;
const HR_RE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const MATH_ONE_LINE_RE = /^\s*\$\$(.+)\$\$\s*$/;

function listItem(line: string): { ordered: boolean; n: number; rest: string } | null {
  const b = BULLET_RE.exec(line);
  if (b) return { ordered: false, n: 0, rest: b[1]! };
  const o = ORDERED_RE.exec(line);
  if (o) return { ordered: true, n: Number(o[1]), rest: o[2]! };
  return null;
}

export function parseBlocks(src: string, streaming = false): MdBlock[] {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  const out: MdBlock[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ t: "p", src: para.join("\n") });
    para = [];
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    const fence = FENCE_RE.exec(line);
    if (fence) {
      flush();
      const marker = fence[1]!;
      const body: string[] = [];
      let closed = false;
      i++;
      while (i < lines.length) {
        const l = lines[i]!;
        const t = l.trim();
        if (t.length >= marker.length && t === t[0]!.repeat(t.length) && t[0] === marker[0]) {
          closed = true;
          i++;
          break;
        }
        body.push(l);
        i++;
      }
      out.push({ t: "code", lang: fence[2] ?? "", text: body.join("\n"), open: !closed });
      continue;
    }

    if (trimmed.startsWith("$$")) {
      const one = MATH_ONE_LINE_RE.exec(line);
      if (one && !one[1]!.includes("$$")) {
        flush();
        out.push({ t: "math", tex: one[1]!.trim(), open: false });
        i++;
        continue;
      }
      if (!trimmed.slice(2).includes("$$")) {
        flush();
        const body: string[] = [trimmed.slice(2)];
        let closed = false;
        i++;
        while (i < lines.length) {
          const l = lines[i]!;
          const end = l.indexOf("$$");
          if (end >= 0) {
            body.push(l.slice(0, end));
            closed = true;
            i++;
            break;
          }
          body.push(l);
          i++;
        }
        out.push({ t: "math", tex: body.join("\n").trim(), open: !closed });
        continue;
      }
    }

    if (trimmed === "") {
      flush();
      i++;
      continue;
    }

    if (HR_RE.test(line)) {
      flush();
      out.push({ t: "hr" });
      i++;
      continue;
    }

    const h = HEADING_RE.exec(line);
    if (h) {
      flush();
      out.push({ t: "h", src: h[1]! });
      i++;
      continue;
    }

    const first = listItem(line);
    if (first) {
      flush();
      const items: string[] = [first.rest];
      i++;
      while (i < lines.length) {
        const l = lines[i]!;
        const item = listItem(l);
        if (item) {
          if (item.ordered !== first.ordered) break;
          items.push(item.rest);
          i++;
          continue;
        }
        if (l.trim() === "") {
          // A blank line continues the list only if another item of the same kind follows.
          const next = lines[i + 1];
          const nextItem = next === undefined ? null : listItem(next);
          if (nextItem && nextItem.ordered === first.ordered) {
            i++;
            continue;
          }
          break;
        }
        if (/^\s+\S/.test(l)) {
          // Indented continuation of the current item.
          items[items.length - 1] += "\n" + l.trim();
          i++;
          continue;
        }
        break;
      }
      out.push({ t: "list", ordered: first.ordered, start: first.n || 1, items });
      continue;
    }

    para.push(line);
    i++;
  }
  flush();

  // While streaming, an unclosed display-math block is held back (shown once closed).
  if (streaming) {
    const last = out[out.length - 1];
    if (last && last.t === "math" && last.open) out.pop();
  }
  return out;
}

// ---------------------------------------------------------------- inline level

export type Inline =
  | { t: "text"; v: string }
  | { t: "br" }
  | { t: "strong"; c: Inline[] }
  | { t: "em"; c: Inline[] }
  | { t: "code"; v: string }
  | { t: "math"; tex: string; display: boolean }
  | { t: "link"; href: string; c: Inline[] };

const PUNCT = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";
const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c);
const isAlnum = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
const LINK_RE = /^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/;

function runLength(s: string, i: number, ch: string): number {
  let n = 0;
  while (s[i + n] === ch) n++;
  return n;
}

/** Find a closing emphasis run of exactly `n` × `ch` after `from`. */
function findEmphasisClose(s: string, from: number, ch: string, n: number): number {
  let j = from;
  while (j < s.length) {
    const c = s[j];
    if (c === "\\") {
      j += 2;
      continue;
    }
    if (c === "`") {
      // Skip code spans: emphasis markers inside code do not count.
      const r = runLength(s, j, "`");
      const close = s.indexOf("`".repeat(r), j + r);
      if (close < 0) return -1;
      j = close + r;
      continue;
    }
    if (c === ch) {
      const r = runLength(s, j, ch);
      const before = s[j - 1];
      const after = s[j + r];
      const okBefore = !isSpace(before);
      const okAfter = ch === "_" ? !isAlnum(after) : true;
      if (r === n && okBefore && okAfter) return j;
      j += r;
      continue;
    }
    j++;
  }
  return -1;
}

/** Find the closing `$` of inline math. Pandoc-style rules keep "$5 and $10" as text. */
function findDollarClose(s: string, from: number): number {
  for (let j = from; j < s.length; j++) {
    const c = s[j];
    if (c === "\\") {
      j++;
      continue;
    }
    if (c === "\n" && s[j + 1] === "\n") return -1;
    if (c === "$") {
      if (s[j + 1] === "$") return -1;
      if (isSpace(s[j - 1])) continue;
      if (s[j + 1] !== undefined && /\d/.test(s[j + 1]!)) continue;
      return j;
    }
  }
  return -1;
}

export function parseInline(src: string, streaming = false): Inline[] {
  const out: Inline[] = [];
  let buf = "";
  const text = () => {
    if (buf) out.push({ t: "text", v: buf });
    buf = "";
  };

  let i = 0;
  while (i < src.length) {
    const c = src[i]!;

    if (c === "\\" && i + 1 < src.length && PUNCT.includes(src[i + 1]!)) {
      buf += src[i + 1];
      i += 2;
      continue;
    }

    if (c === "\n") {
      text();
      out.push({ t: "br" });
      i++;
      continue;
    }

    if (c === "`") {
      const n = runLength(src, i, "`");
      const close = src.indexOf("`".repeat(n), i + n);
      // Make sure the closing run is exactly n long.
      if (close >= 0 && src[close + n] !== "`") {
        let v = src.slice(i + n, close);
        if (v.length > 1 && v.startsWith(" ") && v.endsWith(" ")) v = v.slice(1, -1);
        text();
        out.push({ t: "code", v });
        i = close + n;
        continue;
      }
      if (streaming && close < 0) {
        text();
        out.push({ t: "code", v: src.slice(i + n) });
        i = src.length;
        continue;
      }
      buf += "`".repeat(n);
      i += n;
      continue;
    }

    if (c === "$") {
      if (src[i + 1] === "$") {
        const close = src.indexOf("$$", i + 2);
        if (close >= 0) {
          text();
          out.push({ t: "math", tex: src.slice(i + 2, close).trim(), display: true });
          i = close + 2;
          continue;
        }
        if (streaming) break; // hold back unfinished display math
        buf += "$$";
        i += 2;
        continue;
      }
      if (!isSpace(src[i + 1])) {
        const close = findDollarClose(src, i + 1);
        if (close >= 0) {
          text();
          out.push({ t: "math", tex: src.slice(i + 1, close), display: false });
          i = close + 1;
          continue;
        }
        // Streaming: the closing $ may not have arrived yet. Hold back the tail rather
        // than flash raw LaTeX.
        if (streaming && src.indexOf("$", i + 1) < 0 && !/^\$\d/.test(src.slice(i, i + 2))) break;
      }
      buf += "$";
      i++;
      continue;
    }

    if (c === "*" || c === "_") {
      const n = Math.min(runLength(src, i, c), 3);
      const runEnd = i + runLength(src, i, c);
      const after = src[i + n];
      const before = src[i - 1];
      const canOpen = !isSpace(after) && (c === "*" || !isAlnum(before)) && runEnd === i + n;
      if (canOpen) {
        const close = findEmphasisClose(src, i + n, c, n);
        if (close >= 0) {
          text();
          out.push(wrapEmphasis(n, parseInline(src.slice(i + n, close), false)));
          i = close + n;
          continue;
        }
        if (streaming && i + n < src.length) {
          // Optimistic: treat the rest as emphasized until the closer arrives.
          text();
          out.push(wrapEmphasis(n, parseInline(src.slice(i + n), true)));
          i = src.length;
          continue;
        }
      }
      buf += src.slice(i, runEnd);
      i = runEnd;
      continue;
    }

    if (c === "[") {
      const m = LINK_RE.exec(src.slice(i));
      if (m) {
        text();
        out.push({ t: "link", href: m[2]!, c: parseInline(m[1]!, false) });
        i += m[0].length;
        continue;
      }
    }

    buf += c;
    i++;
  }
  text();
  return out;
}

function wrapEmphasis(n: number, c: Inline[]): Inline {
  if (n === 1) return { t: "em", c };
  if (n === 2) return { t: "strong", c };
  return { t: "strong", c: [{ t: "em", c }] };
}

// ---------------------------------------------------------------- rendering

function MathSpan({ tex, display }: { tex: string; display: boolean }) {
  const html = useMathReady() ? renderMath(tex, display) : null;
  const className = display ? "math math-display" : "math";
  // Until KaTeX arrives (a moment, at most), show the source rather than nothing.
  if (html === null) return <span className={className}>{tex}</span>;
  return <span className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function renderInline(nodes: Inline[]): ReactNode[] {
  return nodes.map((n, i) => {
    switch (n.t) {
      case "text":
        return n.v;
      case "br":
        return <br key={i} />;
      case "strong":
        return <strong key={i}>{renderInline(n.c)}</strong>;
      case "em":
        return <em key={i}>{renderInline(n.c)}</em>;
      case "code":
        return <code key={i}>{n.v}</code>;
      case "math":
        return <MathSpan key={i} tex={n.tex} display={n.display} />;
      case "link":
        return (
          <a key={i} href={n.href} target="_blank" rel="noopener noreferrer">
            {renderInline(n.c)}
          </a>
        );
    }
  });
}

function InlineText({ src, streaming, tail }: { src: string; streaming: boolean; tail?: ReactNode }) {
  const nodes = useMemo(() => parseInline(src, streaming), [src, streaming]);
  return (
    <>
      {renderInline(nodes)}
      {tail}
    </>
  );
}

interface BlockViewProps {
  block: MdBlock;
  streaming: boolean;
  tail?: ReactNode;
}

function BlockView({ block: b, streaming, tail }: BlockViewProps) {
  switch (b.t) {
    case "p":
      return (
        <p>
          <InlineText src={b.src} streaming={streaming} tail={tail} />
        </p>
      );
    case "h":
      return (
        <p className="md-heading">
          <strong>
            <InlineText src={b.src} streaming={streaming} />
          </strong>
          {tail}
        </p>
      );
    case "code":
      return (
        <>
          <pre className="md-code" data-lang={b.lang || undefined}>
            <code>{b.text}</code>
          </pre>
          {tail}
        </>
      );
    case "math":
      return (
        <>
          <div className="md-math">
            <MathSpan tex={b.tex} display />
          </div>
          {tail}
        </>
      );
    case "hr":
      return (
        <>
          <hr />
          {tail}
        </>
      );
    case "list": {
      const items = b.items.map((item, i) => (
        <li key={i}>
          <InlineText
            src={item}
            streaming={streaming && i === b.items.length - 1}
            tail={i === b.items.length - 1 ? tail : undefined}
          />
        </li>
      ));
      return b.ordered ? <ol start={b.start === 1 ? undefined : b.start}>{items}</ol> : <ul>{items}</ul>;
    }
  }
}

function sameBlock(a: MdBlock, b: MdBlock): boolean {
  if (a === b) return true;
  if (a.t !== b.t) return false;
  switch (a.t) {
    case "p":
    case "h":
      return a.src === (b as typeof a).src;
    case "code":
      return a.text === (b as typeof a).text && a.lang === (b as typeof a).lang;
    case "math":
      return a.tex === (b as typeof a).tex;
    case "hr":
      return true;
    case "list": {
      const bl = b as typeof a;
      return a.ordered === bl.ordered && a.start === bl.start && a.items.length === bl.items.length && a.items.every((x, i) => x === bl.items[i]);
    }
  }
}

// Only the block that actually changed re-renders while a reply streams.
const MemoBlock = memo(BlockView, (a, b) => a.streaming === b.streaming && a.tail === b.tail && sameBlock(a.block, b.block));

export interface MarkdownProps {
  text: string;
  /** More text may still arrive. */
  streaming?: boolean;
  /** Rendered inline at the very end (the streaming caret). Must be a stable element. */
  tail?: ReactNode;
}

export const Markdown = memo(function Markdown({ text, streaming = false, tail }: MarkdownProps) {
  const blocks = useMemo(() => parseBlocks(text, streaming), [text, streaming]);
  if (blocks.length === 0) return tail ? <p>{tail}</p> : null;
  return (
    <>
      {blocks.map((b, i) => {
        const last = i === blocks.length - 1;
        return <MemoBlock key={i} block={b} streaming={streaming && last} tail={last ? tail : undefined} />;
      })}
    </>
  );
});
