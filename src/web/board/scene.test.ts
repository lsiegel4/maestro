import { describe, expect, it } from "vitest";
import { parseLine } from "./parse";
import { SceneBuilder, type Action, type SceneElement, type TextPrim } from "./scene";
import { samplePlot } from "./plot";
import { compileExpr } from "./expr";
import { estimateWidth } from "./measure";
import { drawDuration, speedFactor } from "./timing";

function run(src: string): Action[] {
  const b = new SceneBuilder(estimateWidth);
  return src.split("\n").flatMap((l) => {
    const c = parseLine(l);
    return c ? b.push(c, l) : [];
  });
}
const added = (as: Action[]) => as.filter((a): a is Extract<Action, { type: "add" }> => a.type === "add").map((a) => a.el);
const texts = (el: SceneElement) => el.prims.filter((p): p is TextPrim => p.t === "text");

describe("SceneBuilder", () => {
  it("is deterministic for the same source", () => {
    const src = `circle 300 300 80\nrect 10 10 100 50\narrow 0 0 100 100 label="v"`;
    expect(JSON.stringify(run(src))).toBe(JSON.stringify(run(src)));
  });

  it("sizes nodes to their label and connects edges border to border", () => {
    const els = added(run(`node 200 300 "A" #a\nnode 600 300 "A much longer label" #b\nedge #a #b directed label="to"`));
    expect(els).toHaveLength(3);
    const [a, b, e] = els as [SceneElement, SceneElement, SceneElement];
    expect(b.box.w).toBeGreaterThan(a.box.w + 100);
    const strokes = e.prims.filter((p) => p.t === "stroke");
    expect(strokes).toHaveLength(2); // shaft + arrowhead
    const start = /^M([\d.]+) ([\d.]+)/.exec(strokes[0]!.d)!;
    expect(Number(start[1])).toBeGreaterThan(a.box.x + a.box.w); // starts outside node a
    expect(texts(e)[0]!.lines).toEqual(["to"]);
  });

  it("skips edges to unknown ids and references to erased ids", () => {
    const as = run(`node 100 100 "A" #a\nedge #a #zzz\nerase #a\nhighlight #a\nmove #a 10 10`);
    expect(as.map((a) => a.type)).toEqual(["add", "erase"]);
  });

  it("tracks move offsets and clears ids on clear", () => {
    const as = run(`dot 10 10 #p\nmove #p 5 0\nmove #p 5 5\nclear\nhighlight #p`);
    expect(as.map((a) => a.type)).toEqual(["add", "move", "move", "clear"]);
    expect(as[2]).toMatchObject({ type: "move", to: [10, 5] });
  });

  it("needs axes for plot and point, and samples within the frame", () => {
    expect(added(run(`plot "x^2"`))).toHaveLength(0);
    const els = added(run(`axes 100 50 600 400 -3 3 -1 9 grid\nplot "x^2" color=yellow\npoint 2 4 label="(2, 4)"\npoint 50 50`));
    expect(els.map((e) => e.kind)).toEqual(["axes", "plot", "point"]);
    const plot = els[1]!;
    expect(plot.box.x).toBeGreaterThanOrEqual(99);
    expect(plot.box.x + plot.box.w).toBeLessThanOrEqual(701);
    expect(plot.box.y).toBeGreaterThanOrEqual(49);
  });

  it("keeps text on the board", () => {
    const [t] = added(run(`text 960 120 "What balances what?" size=lg`));
    const box = texts(t!)[0]!.box;
    expect(box.x + box.w).toBeLessThanOrEqual(992);
  });

  it("places vertical arrow labels to the right and horizontal ones above", () => {
    const [v, h] = added(run(`arrow 500 300 500 160 label="N"\narrow 100 400 300 400 label="F"`));
    const lv = texts(v!)[0]!;
    const lh = texts(h!)[0]!;
    expect(lv.anchor).toBe("start");
    expect(lv.x).toBeGreaterThan(500);
    expect(lh.anchor).toBe("middle");
    expect(lh.y).toBeLessThan(400);
  });

  it("emits step and wait actions", () => {
    expect(run(`step "one"\nwait 2`)).toEqual([
      { type: "step", caption: "one" },
      { type: "wait", seconds: 2 },
    ]);
  });
});

describe("samplePlot", () => {
  const frame = { x: 0, y: 0, w: 600, h: 400, xmin: -5, xmax: 5, ymin: -3, ymax: 3 };

  it("draws a continuous curve as one polyline", () => {
    expect(samplePlot(compileExpr("sin(x)")!, frame)).toHaveLength(1);
  });

  it("breaks at tan asymptotes without vertical artifacts", () => {
    const polys = samplePlot(compileExpr("tan(x)")!, frame);
    expect(polys.length).toBe(3); // branches that enter y in [-3, 3] on x in [-5, 5]
    for (const p of polys) for (const [, y] of p) expect(y).toBeGreaterThanOrEqual(-0.01), expect(y).toBeLessThanOrEqual(400.01);
  });

  it("breaks at NaN and handles 1/x", () => {
    expect(samplePlot(compileExpr("sqrt(x)")!, frame)).toHaveLength(1);
    expect(samplePlot(compileExpr("1/x")!, frame)).toHaveLength(2);
    expect(samplePlot(() => NaN, frame)).toHaveLength(0);
  });

  it("clips to the y-range by meeting the frame edge", () => {
    const [p] = samplePlot(compileExpr("x^2")!, frame);
    expect(p![0]![1]).toBeCloseTo(0, 0); // enters at the top edge (y = 3)
  });
});

describe("timing", () => {
  it("keeps draw durations in a calm range", () => {
    for (const el of added(run(`line 0 0 50 0\ncircle 500 300 200\ntext 10 10 "a fairly long sentence on the board"`))) {
      const d = drawDuration(el);
      expect(d).toBeGreaterThanOrEqual(200);
      expect(d).toBeLessThanOrEqual(720);
    }
  });

  it("speeds up when the backlog exceeds the lag budget", () => {
    expect(speedFactor(500)).toBe(1);
    expect(speedFactor(4000)).toBeCloseTo(0.25);
  });
});

describe("interactive scene", () => {
  const live = (as: Action[]) => added(as).filter((e) => e.live);

  it("draws a plot only as far as a variable end", () => {
    const [, , plot] = run(`axes 80 60 600 400 0 10 0 10\nslider t 0 10\nplot "x" to=t`);
    if (plot?.type !== "add") throw new Error("no plot");
    expect(plot.el.prims).toHaveLength(0);
    expect(plot.el.live!.deps).toEqual(["t"]);
    expect(plot.el.live!.build(new Map([["t", 5]])).box.w).toBeCloseTo(300, 0);
  });

  it("declares sliders with a default value (min) and step", () => {
    const [a] = run(`slider a -2 3\nslider b 0 1 value=0.33 step=0.25`);
    expect(a).toEqual({ type: "slider", slider: { name: "a", label: "a", min: -2, max: 3, value: -2, step: 0.05, play: false, color: "white" } });
    expect(run(`slider b 0 1 value=0.33 step=0.25`)[0]).toMatchObject({ slider: { value: 0.25 } });
  });

  it("makes only elements that read variables live, with their dependencies", () => {
    const as = run(`axes 100 50 600 400 -3 3 -1 9
slider a 0 2 value=1
slider b -1 1
plot "x^2" #static
plot "a x^2 + b"
text 750 100 "a is {a}"
text 750 200 "{1, 2, 3}"`);
    expect(live(as).map((e) => [e.kind, e.live!.deps])).toEqual([
      ["plot", ["a", "b"]],
      ["text", ["a"]],
    ]);
    const set = added(as).find((e) => e.kind === "text" && !e.live)!;
    expect(texts(set)[0]!.lines).toEqual(["{1, 2, 3}"]);
  });

  it("redraws a live element for new values", () => {
    const as = run(`axes 100 50 600 400 -3 3 -1 9\nslider a 0 2 value=1 step=0.1\nplot "a x^2"\ntext 750 100 "a = {a}, twice: {2a}"`);
    const [plot, text] = live(as) as [SceneElement, SceneElement];
    expect(texts(text)[0]!.lines).toEqual(["a = 1.0, twice: 2"]);
    expect(texts({ ...text, ...text.live!.build(new Map([["a", 0.5]])) })[0]!.lines).toEqual(["a = 0.5, twice: 1"]);
    const flat = plot.live!.build(new Map([["a", 0]]));
    expect(flat.box.h).toBeLessThan(1);
    expect(plot.box.h).toBeGreaterThan(100);
  });

  it("gives a draggable point variables that later lines can use", () => {
    const as = run(`axes 100 50 600 400 -3 3 -1 9
point 1 1 #P drag on="x^2"
plot "2P.x(x - P.x) + P.x^2" dashed
text 750 100 "slope {2p.x}"`);
    const [pt, tangent, slope] = live(as) as [SceneElement, SceneElement, SceneElement];
    expect(pt.drag).toMatchObject({ xName: "p.x", yName: "p.y", name: "P", x0: 1, y0: 1 });
    expect(texts(pt)[0]!.lines).toEqual(["(1, 1)"]);
    expect(tangent.live!.deps).toEqual(["p.x"]);
    expect(texts({ ...slope, ...slope.live!.build(new Map([["p.x", 1.5]])) })[0]!.lines).toEqual(["slope 3"]);
    const moved = pt.live!.build(new Map([["p.x", 2], ["p.y", 4]]));
    expect(texts({ ...pt, ...moved })[0]!.lines).toEqual(["(2, 4)"]);
    // Off the visible curve: nothing drawn, but the element stays so it can come back.
    expect(pt.live!.build(new Map([["p.x", 2], ["p.y", 40]])).prims).toEqual([]);
  });

  it("places expression points and skips unknown variables", () => {
    const as = run(`axes 100 50 600 400 -3 3 -1 9\nslider a -2 2 value=1\npoint "a" "a^2" label="Q"\nplot "a x + c"\npoint "c" 1`);
    expect(added(as).map((e) => e.kind)).toEqual(["axes", "point"]);
    expect(live(as)[0]!.live!.deps).toEqual(["a"]);
  });

  it("forgets variables on clear and needs axes for drag points", () => {
    expect(added(run(`point 1 1 #p drag`))).toHaveLength(0);
    const as = run(`axes 100 50 600 400 -3 3 -1 9\nslider a 0 1\nclear\naxes 100 50 600 400 -3 3 -1 9\nplot "a x"`);
    expect(added(as).map((e) => e.kind)).toEqual(["axes", "axes"]);
  });
});

describe("board size", () => {
  it("keeps text on a pinned photo's board, not the 1000x600 one", () => {
    const text = (b: SceneBuilder) => {
      const [a] = b.push(parseLine('text 700 900 "here" align=end')!);
      if (a?.type !== "add") throw new Error("no text");
      return a.el.box;
    };
    const box = text(new SceneBuilder(estimateWidth, { w: 750, h: 1000 }));
    expect(box.y + box.h / 2).toBeCloseTo(900);
    expect(text(new SceneBuilder(estimateWidth)).y).toBeLessThan(600);
  });

  it("puts a point on a photo at board units, without axes", () => {
    const point = (size?: { w: number; h: number }) => new SceneBuilder(estimateWidth, size).push(parseLine("point 85 420")!);
    const [a] = point({ w: 1000, h: 750 });
    if (a?.type !== "add") throw new Error("no point");
    expect(a.el.box.x + a.el.box.w / 2).toBeCloseTo(85);
    expect(a.el.box.y + a.el.box.h / 2).toBeCloseTo(420);
    expect(point()).toEqual([]);
  });
});
