// Light Markdown for quiz and exercise text: `code`, **bold**, *italic*, $math$ (KaTeX),
// line breaks, blank-line paragraphs and ``` fenced code. Builds React nodes (no raw HTML
// from the tutor reaches the DOM; KaTeX output is generated and escaped by KaTeX).
import { Fragment, type ReactNode } from "react";
import katex from "katex";
import "katex/dist/katex.min.css";

const mathCache = new Map<string, string>();

function mathHtml(tex: string, display: boolean): string {
  const key = (display ? "D" : "I") + tex;
  let html = mathCache.get(key);
  if (html === undefined) {
    html = katex.renderToString(tex, { throwOnError: false, displayMode: display });
    mathCache.set(key, html);
  }
  return html;
}

// Code, display math, inline math (no space just inside, no digit right after), bold, italic.
const INLINE_RE = /`([^`\n]+)`|\$\$([\s\S]+?)\$\$|\$(?=\S)([^$\n]*?\S)\$(?!\d)|\*\*(?=\S)([\s\S]*?\S)\*\*|\*(?=[^\s*])([^*\n]*?[^\s*])\*/g;

export function inline(text: string, keyBase = "i"): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let n = 0;
  const pushText = (s: string) => {
    s.split("\n").forEach((part, i) => {
      if (i > 0) out.push(<br key={`${keyBase}b${n++}`} />);
      if (part) out.push(part);
    });
  };
  for (const m of text.matchAll(INLINE_RE)) {
    pushText(text.slice(last, m.index));
    last = m.index + m[0].length;
    const key = `${keyBase}${n++}`;
    if (m[1] !== undefined) out.push(<code key={key} className="mb-code-inline">{m[1]}</code>);
    else if (m[2] !== undefined || m[3] !== undefined) {
      const display = m[2] !== undefined;
      out.push(<span key={key} className={display ? "mb-math-display" : "mb-math"} dangerouslySetInnerHTML={{ __html: mathHtml((m[2] ?? m[3])!, display) }} />);
    } else if (m[4] !== undefined) out.push(<strong key={key}>{inline(m[4], key)}</strong>);
    else if (m[5] !== undefined) out.push(<em key={key}>{inline(m[5], key)}</em>);
  }
  pushText(text.slice(last));
  return out;
}

/** Inline content only (choices, items, short labels). */
export function MdInline({ text }: { text: string }) {
  return <>{inline(text)}</>;
}

/** Paragraphs and fenced code blocks. */
export function Md({ text, className }: { text: string; className?: string }) {
  const blocks: ReactNode[] = [];
  const parts = text.split(/^```[\w-]*[ \t]*\n([\s\S]*?)^```[ \t]*$/m);
  parts.forEach((part, i) => {
    if (i % 2 === 1) {
      blocks.push(
        <pre key={`c${i}`} className="mb-pre">
          <code>{part.replace(/\n$/, "")}</code>
        </pre>,
      );
      return;
    }
    part
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean)
      .forEach((p, j) => blocks.push(<p key={`p${i}.${j}`}>{inline(p, `p${i}.${j}.`)}</p>));
  });
  return <div className={className ? `mb-md ${className}` : "mb-md"}>{blocks.map((b, i) => <Fragment key={i}>{b}</Fragment>)}</div>;
}
