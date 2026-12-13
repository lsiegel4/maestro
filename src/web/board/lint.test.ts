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
