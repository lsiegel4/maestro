// Dev-only render counter: `window.__renders` maps a component name to its render count.
// Used to check that streaming re-renders only the streaming message. Compiled out of
// production builds (import.meta.env.DEV is statically false there).

export function countRender(name: string): void {
  if (!import.meta.env.DEV) return;
  const w = window as unknown as { __renders?: Record<string, number> };
  const r = (w.__renders ??= {});
  r[name] = (r[name] ?? 0) + 1;
}
