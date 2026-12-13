import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "./markdown";
import { loadMath, renderMath } from "./math";

describe("on-demand KaTeX", () => {
  it("shows the TeX source until KaTeX loads, then typesets", async () => {
    expect(renderMath("x^2", false)).toBeNull();
    const before = renderToStaticMarkup(createElement(Markdown, { text: "Area is $\\pi r^2$." }));
    expect(before).toContain("\\pi r^2");
    expect(before).not.toContain('class="katex"');
    await loadMath();
    expect(renderMath("x^2", false)).toContain('class="katex"');
  });
});
