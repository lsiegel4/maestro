import { describe, expect, it } from "vitest";
import { lintBoard } from "./lint";

const kinds = (src: string) => lintBoard(src).issues.map((i) => i.kind);

describe("lintBoard", () => {
  it("passes a clean, well spaced board", () => {
    const r = lintBoard(
      [
        'rect 380 260 240 110 #block label="block"',
        'arrow 500 260 500 120 color=blue label="normal force"',
        'arrow 500 370 500 520 color=pink label="weight"',
        'text 820 300 "What balances what?" color=yellow',
      ].join("\n"),
    );
    expect(r.issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(r.elements).toBe(4);
    expect(r.coverage).toBeGreaterThan(0.2);
  });

  it("flags unreadable lines", () => {
    expect(kinds("rect 1 2\nbanana split")).toContain("parse");
  });

  it("flags text stacked on text", () => {
    expect(kinds('text 300 300 "Density"\ntext 305 302 "Volume"')).toContain("overlap");
  });

  it("flags elements off the board", () => {
    expect(kinds("rect 900 500 400 300")).toContain("bounds");
  });

  it("flags crowded boards", () => {
    const many = Array.from({ length: 24 }, (_, i) => `dot ${40 + (i % 12) * 80} ${100 + Math.floor(i / 12) * 200}`).join("\n");
    expect(lintBoard(many).issues).toContainEqual(expect.objectContaining({ kind: "crowded", severity: "error" }));
  });

  it("notes a tiny drawing in a big board", () => {
    expect(kinds("circle 100 100 20")).toContain("sparse");
  });

  it("respects clear and erase", () => {
    const r = lintBoard('text 300 300 "A" #a\nerase #a\ntext 300 300 "B"');
    expect(r.elements).toBe(1);
    expect(kinds('text 300 300 "A"\nclear\ntext 300 300 "B"')).not.toContain("overlap");
  });
});

describe("lintBoard: interactive", () => {
  const interactive = (src: string) => lintBoard(src).issues.filter((i) => i.kind === "interactive").map((i) => i.detail);

  it("passes a correct interactive board", () => {
    expect(
      interactive(`axes 80 60 560 460 -4 4 -2 8 grid
slider a -2 3 value=1 step=0.1
plot "a x^2"
point 1 1 #p drag on="a x^2"
plot "2a p.x(x - p.x) + p.y" dashed
text 700 120 "slope at P: {2a p.x}"
text 700 200 "a set: {1, 2}"`),
    ).toEqual([]);
  });

  it("flags undefined variables, bad sliders and drag points without axes", () => {
    expect(interactive(`axes 80 60 560 460 -4 4 -2 8\nslider a 0 1\nplot "a x^2 + b"`)).toEqual(["plot uses undefined variable b"]);
    expect(interactive(`axes 80 60 560 460 -4 4 -2 8\npoint "k" 1`)).toEqual(["point uses undefined variable k"]);
    expect(interactive(`axes 80 60 560 460 -4 4 -2 8\npoint 1 1 #q drag\ntext 700 100 "slope {2p.x}"`)).toEqual(["text uses undefined variable p.x"]);
    expect(interactive(`slider a 3 1`)).toEqual(["slider MIN must be less than MAX"]);
    expect(interactive(`point 1 1 #p drag`)).toEqual(["draggable point needs axes before it"]);
  });
});
