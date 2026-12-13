// KaTeX rendering with a small cache: the streaming message re-renders every frame,
// and re-typesetting unchanged formulas would be the most expensive part of it.
// KaTeX is a third of the app's code, so it loads on demand (and early, when idle).

import { useSyncExternalStore } from "react";
import type Katex from "katex";

let katex: typeof Katex | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const cache = new Map<string, string>();

export function loadMath(): Promise<void> {
  loading ??= import("katex").then(
    (m) => {
      katex = m.default;
      for (const l of listeners) l();
    },
    (err) => {
      loading = null;
      throw err;
    },
  );
  return loading;
}

const isReady = () => katex !== null;

function subscribe(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

/** True once KaTeX is loaded; starts loading it on first use. */
export function useMathReady(): boolean {
  const ready = useSyncExternalStore(subscribe, isReady, isReady);
  if (!ready) loadMath().catch(() => undefined);
  return ready;
}

/** Typeset TeX to HTML, or null while KaTeX is still loading. */
export function renderMath(tex: string, display: boolean): string | null {
  if (!katex) return null;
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
