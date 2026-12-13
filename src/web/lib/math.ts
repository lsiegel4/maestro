// KaTeX rendering with a small cache: the streaming message re-renders every frame,
// and re-typesetting unchanged formulas would be the most expensive part of it.

import katex from "katex";

const cache = new Map<string, string>();

export function renderMath(tex: string, display: boolean): string {
  const key = (display ? "D" : "I") + tex;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const html = katex.renderToString(tex, {
    displayMode: display,
    throwOnError: false,
    trust: false,
    strict: "ignore",
    errorColor: "#a8473c",
    output: "htmlAndMathml",
  });
  if (cache.size > 800) cache.clear();
  cache.set(key, html);
  return html;
}
