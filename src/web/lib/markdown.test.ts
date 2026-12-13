import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import { Markdown, parseBlocks, parseInline } from "./markdown";
import { loadMath } from "./math";

const html = (text: string, streaming = false) => renderToStaticMarkup(createElement(Markdown, { text, streaming }));

describe("parseBlocks", () => {
  it("splits paragraphs on blank lines and keeps soft breaks inside", () => {
    expect(parseBlocks("One\ntwo\n\nThree")).toEqual([
      { t: "p", src: "One\ntwo" },
      { t: "p", src: "Three" },
    ]);
  });

  it("parses fenced code with a language, closed and open", () => {
    expect(parseBlocks("Look:\n```py\nx = 1\n\ny = 2\n```\nDone")).toEqual([
      { t: "p", src: "Look:" },
      { t: "code", lang: "py", text: "x = 1\n\ny = 2", open: false },
      { t: "p", src: "Done" },
    ]);
    expect(parseBlocks("```\nlet a")).toEqual([{ t: "code", lang: "", text: "let a", open: true }]);
  });

  it("parses bullet and ordered lists, including loose items and continuations", () => {
    expect(parseBlocks("- a\n- b\n  more\n\n- c\n\nAfter")).toEqual([
      { t: "list", ordered: false, start: 1, items: ["a", "b\nmore", "c"] },
      { t: "p", src: "After" },
    ]);
    expect(parseBlocks("3. three\n4. four")).toEqual([{ t: "list", ordered: true, start: 3, items: ["three", "four"] }]);
    // A different list kind starts a new list.
    expect(parseBlocks("- a\n1. b").map((b) => b.t)).toEqual(["list", "list"]);
  });

  it("does not mistake emphasis at line start for a list", () => {
    expect(parseBlocks("*really* yes")).toEqual([{ t: "p", src: "*really* yes" }]);
  });

  it("parses display math on one line and across lines", () => {
    expect(parseBlocks("$$E = mc^2$$")).toEqual([{ t: "math", tex: "E = mc^2", open: false }]);
    expect(parseBlocks("Before\n$$\n\\frac{a}{b}\n$$\nAfter")).toEqual([
      { t: "p", src: "Before" },
      { t: "math", tex: "\\frac{a}{b}", open: false },
      { t: "p", src: "After" },
    ]);
  });

  it("holds back unclosed display math while streaming, shows it when complete", () => {
    expect(parseBlocks("Hi\n$$\n\\frac{a", true)).toEqual([{ t: "p", src: "Hi" }]);
    expect(parseBlocks("Hi\n$$\n\\frac{a}{b}", false)).toEqual([
      { t: "p", src: "Hi" },
      { t: "math", tex: "\\frac{a}{b}", open: true },
    ]);
  });

  it("renders headings and rules quietly", () => {
    expect(parseBlocks("## Title\n---\nText")).toEqual([{ t: "h", src: "Title" }, { t: "hr" }, { t: "p", src: "Text" }]);
  });
});

describe("parseInline", () => {
  it("parses bold, italic, code and nesting", () => {
    expect(parseInline("a **b *c* d** `e*f*` _g_")).toEqual([
      { t: "text", v: "a " },
      { t: "strong", c: [{ t: "text", v: "b " }, { t: "em", c: [{ t: "text", v: "c" }] }, { t: "text", v: " d" }] },
      { t: "text", v: " " },
      { t: "code", v: "e*f*" },
      { t: "text", v: " " },
      { t: "em", c: [{ t: "text", v: "g" }] },
    ]);
  });

  it("leaves intraword underscores and spaced asterisks alone", () => {
    expect(parseInline("snake_case_name and 2 * 3 * 4")).toEqual([{ t: "text", v: "snake_case_name and 2 * 3 * 4" }]);
  });

  it("parses inline and display math", () => {
    expect(parseInline("so $x^2$ and $$y$$.")).toEqual([
      { t: "text", v: "so " },
      { t: "math", tex: "x^2", display: false },
      { t: "text", v: " and " },
      { t: "math", tex: "y", display: true },
      { t: "text", v: "." },
    ]);
  });

  it("keeps currency as text", () => {
    expect(parseInline("It costs $5 and $10 total.")).toEqual([{ t: "text", v: "It costs $5 and $10 total." }]);
    expect(parseInline("$ 5 here")).toEqual([{ t: "text", v: "$ 5 here" }]);
  });

  it("handles escapes and soft breaks", () => {
    expect(parseInline("\\*not em\\* and \\$5\nnext")).toEqual([
      { t: "text", v: "*not em* and $5" },
      { t: "br" },
      { t: "text", v: "next" },
    ]);
  });

  it("parses http links only", () => {
    expect(parseInline("[docs](https://example.com/a) [x](javascript:alert(1))")).toEqual([
      { t: "link", href: "https://example.com/a", c: [{ t: "text", v: "docs" }] },
      { t: "text", v: " [x](javascript:alert(1))" },
    ]);
  });

  it("streaming: unclosed emphasis renders optimistically, unclosed math is held back", () => {
    expect(parseInline("a **bol", true)).toEqual([{ t: "text", v: "a " }, { t: "strong", c: [{ t: "text", v: "bol" }] }]);
    expect(parseInline("value $\\frac{1", true)).toEqual([{ t: "text", v: "value " }]);
    expect(parseInline("value $$\\frac{1", true)).toEqual([{ t: "text", v: "value " }]);
    expect(parseInline("run `npm i", true)).toEqual([{ t: "text", v: "run " }, { t: "code", v: "npm i" }]);
    // Complete text: unclosed markers are literal.
    expect(parseInline("a **bol", false)).toEqual([{ t: "text", v: "a **bol" }]);
  });
});

describe("Markdown rendering", () => {
  beforeAll(() => loadMath());

  it("escapes HTML in model text", () => {
    const out = html('<script>alert("x")</script> <img src=x onerror=alert(1)>');
    expect(out).not.toContain("<script>");
    expect(out).not.toContain("<img");
    expect(out).toContain("&lt;script&gt;");
  });

  it("renders math with KaTeX and code as text", () => {
    const out = html("Area is $\\pi r^2$.\n\n```js\nif (a < b) {}\n```");
    expect(out).toContain('class="katex"');
    expect(out).toContain("<pre");
    expect(out).toContain("if (a &lt; b) {}");
  });

  it("renders KaTeX errors inline instead of throwing", () => {
    expect(() => html("$\\frac{$")).not.toThrow();
  });

  it("renders lists", () => {
    expect(html("1. one\n2. two")).toBe("<ol><li>one</li><li>two</li></ol>");
    expect(html("- a\n- b")).toBe("<ul><li>a</li><li>b</li></ul>");
  });

  it("puts the tail inside the last paragraph", () => {
    const out = renderToStaticMarkup(
      createElement(Markdown, { text: "One\n\nTwo", streaming: true, tail: createElement("span", { className: "caret" }) }),
    );
    expect(out).toBe('<p>One</p><p>Two<span class="caret"></span></p>');
  });
});
