import { describe, expect, it } from "vitest";
import { parseBoard, parseLine, sliderProblem, tokenize } from "./parse";

describe("tokenize", () => {
  it("reads numbers, strings, key=value, flags and ids", () => {
    expect(tokenize(`arrow 500 300 -2.5 1e2 color=blue label="normal force N" dashed #n1`)).toEqual([
      { t: "word", v: "arrow" },
      { t: "num", v: 500, raw: "500" },
      { t: "num", v: 300, raw: "300" },
      { t: "num", v: -2.5, raw: "-2.5" },
      { t: "num", v: 100, raw: "1e2" },
      { t: "kv", k: "color", v: "blue" },
      { t: "kv", k: "label", v: "normal force N" },
      { t: "word", v: "dashed" },
      { t: "id", v: "n1" },
    ]);
  });

  it("handles escaped quotes, commas and unterminated strings", () => {
    expect(tokenize(`text 1,2 "say \\"hi\\"" "open`)).toEqual([
      { t: "word", v: "text" },
      { t: "num", v: 1, raw: "1" },
      { t: "num", v: 2, raw: "2" },
      { t: "str", v: 'say "hi"' },
      { t: "str", v: "open" },
    ]);
  });

  it("keeps LaTeX backslashes intact", () => {
    expect(tokenize(`eq 1 2 "\\nabla \\neq \\frac{a}{b}"`)[3]).toEqual({ t: "str", v: "\\nabla \\neq \\frac{a}{b}" });
  });
});

describe("parseLine", () => {
  it("parses the documented example", () => {
    const cmds = parseBoard(`rect 400 300 200 100 #block label="block"
arrow 500 300 500 160 color=blue label="normal force N"
arrow 500 400 500 540 color=pink label="weight mg"
text 760 120 "What balances what?" size=lg color=yellow`);
    expect(cmds.map((c) => c.cmd)).toEqual(["rect", "arrow", "arrow", "text"]);
    expect(cmds[0]).toMatchObject({ cmd: "rect", x: 400, y: 300, w: 200, h: 100, id: "block", label: "block", fill: false });
    expect(cmds[1]).toMatchObject({ cmd: "arrow", color: "blue", label: "normal force N", both: false });
    expect(cmds[3]).toMatchObject({ cmd: "text", text: "What balances what?", size: "lg", color: "yellow", align: "start" });
  });

  it("parses every command", () => {
    expect(parseLine(`eq 100 200 "E = mc^2" size=xl`)).toMatchObject({ cmd: "eq", tex: "E = mc^2", size: "xl" });
    expect(parseLine(`line 0 0 10 10 dashed`)).toMatchObject({ cmd: "line", dashed: true });
    expect(parseLine(`circle 50 50 20 fill label="O"`)).toMatchObject({ cmd: "circle", r: 20, fill: true, label: "O" });
    expect(parseLine(`dot 5 6 label="P"`)).toMatchObject({ cmd: "dot", x: 5, y: 6, label: "P" });
    expect(parseLine(`path 0 0 10 10 20 0 smooth closed`)).toMatchObject({ cmd: "path", points: [[0, 0], [10, 10], [20, 0]], smooth: true, closed: true });
    expect(parseLine(`node 200 100 "Cell" #cell color=green`)).toMatchObject({ cmd: "node", label: "Cell", id: "cell", color: "green" });
    expect(parseLine(`edge #a #b label="makes" directed`)).toMatchObject({ cmd: "edge", from: "a", to: "b", label: "makes", directed: true });
    expect(parseLine(`table 100 100 "x|y" "1|2"`)).toMatchObject({ cmd: "table", rows: [["x", "y"], ["1", "2"]] });
    expect(parseLine(`axes 100 50 600 400 -5 5 -2 2 xlabel="t" grid`)).toMatchObject({ cmd: "axes", xmin: -5, ymax: 2, xlabel: "t", grid: true });
    expect(parseLine(`axes 100 50 600 400 -pi pi -1 1`)).toMatchObject({ xmin: -Math.PI, xmax: Math.PI });
    expect(parseLine(`plot "sin(x)" color=yellow from=0 to=2pi`)).toMatchObject({ cmd: "plot", expr: "sin(x)", from: 0, to: 2 * Math.PI });
    expect(parseLine(`plot x^2 color=blue`)).toMatchObject({ cmd: "plot", expr: "x^2", color: "blue" });
    expect(parseLine(`point 1 2 label="A"`)).toMatchObject({ cmd: "point", px: 1, py: 2 });
    expect(parseLine(`highlight #a`)).toEqual({ cmd: "highlight", target: "a", color: "yellow" });
    expect(parseLine(`erase #a`)).toEqual({ cmd: "erase", target: "a" });
    expect(parseLine(`move #a 10 -20`)).toEqual({ cmd: "move", target: "a", dx: 10, dy: -20 });
    expect(parseLine(`clear`)).toEqual({ cmd: "clear" });
    expect(parseLine(`step "Split the list"`)).toEqual({ cmd: "step", caption: "Split the list" });
    expect(parseLine(`wait 1.5`)).toEqual({ cmd: "wait", seconds: 1.5 });
  });

  it("applies \\n line breaks to text but not LaTeX", () => {
    expect(parseLine(`text 1 2 "a\\nb"`)).toMatchObject({ text: "a\nb" });
    expect(parseLine(`eq 1 2 "a \\neq b"`)).toMatchObject({ tex: "a \\neq b" });
  });

  it("is tolerant: aliases, unknown colors, smart quotes", () => {
    expect(parseLine(`TEXT 1 2 “hello” color=red align=center`)).toMatchObject({ text: "hello", color: "pink", align: "middle" });
    expect(parseLine(`line 0 0 1 1 color=chartreuse`)).toMatchObject({ color: "white" });
  });

  it("skips malformed and unknown lines without throwing", () => {
    for (const bad of ["", "   ", "// comment", "# comment", "teleport 1 2", "rect 1 2", "text 10", "circle 1 2 -3", "edge #a", "axes 0 0 10 10 5 1 0 1", "move #a", "42", '"just a string"', "=", "#x", "plot", "plot \"\""]) {
      expect(() => parseLine(bad)).not.toThrow();
      expect(parseLine(bad)).toBeNull();
    }
  });
});

describe("interactive commands", () => {
  it("parses sliders with defaults left to the scene", () => {
    expect(parseLine(`slider a -2 3 value=1 step=0.1 label="a"`)).toEqual({ cmd: "slider", name: "a", label: "a", min: -2, max: 3, value: 1, step: 0.1, play: false, color: "white" });
    expect(parseLine(`slider Amp 0 2pi color=yellow`)).toMatchObject({ name: "amp", label: "Amp", max: 2 * Math.PI, value: undefined, step: undefined, color: "yellow" });
    expect(parseLine(`slider k 0 1 "spring constant"`)).toMatchObject({ name: "k", label: "spring constant" });
  });

  it("rejects bad sliders, and says why", () => {
    for (const bad of ["slider a 3 1", "slider a 1", "slider 0 1", "slider x 0 1", "slider pi 0 1", "slider sin 0 1", "slider a-b 0 1"]) expect(parseLine(bad)).toBeNull();
    expect(sliderProblem("slider a 3 1")).toBe("slider MIN must be less than MAX");
    expect(sliderProblem("slider x 0 1")).toContain("already x");
    expect(sliderProblem("slider a 0 1")).toBeNull();
    expect(sliderProblem("text 1 2 \"hi\"")).toBeNull();
  });

  it("parses points with expression coordinates and drag options", () => {
    expect(parseLine(`point 1 2 "A"`)).toMatchObject({ px: 1, py: 2, label: "A", drag: false });
    expect(parseLine(`point "a" "a^2" label="Q"`)).toMatchObject({ px: "a", py: "a^2", label: "Q" });
    expect(parseLine(`point "a" 0 "Q"`)).toMatchObject({ px: "a", py: 0, label: "Q" });
    expect(parseLine(`point "pi" 1`)).toMatchObject({ px: Math.PI, py: 1 });
    expect(parseLine(`point 1 1 #p drag snap=0.5`)).toMatchObject({ id: "p", drag: true, snap: 0.5 });
    expect(parseLine(`point 1 1 #P on="x^2" color=pink`)).toMatchObject({ id: "P", drag: true, on: "x^2", color: "pink" });
    expect(parseLine(`point "a"`)).toBeNull();
  });
});
