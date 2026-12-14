import { describe, expect, it } from "vitest";
import { compileExpr } from "./expr";
import { estimateWidth } from "./measure";
import { parseLine } from "./parse";
import { SceneBuilder, type Action, type SceneElement } from "./scene";
import { VarState, decimalsOf, dragTo, formatCoord, formatValue, settleOn, snapSlider, splitInterp, summarize, type SliderSpec } from "./vars";

const frame = { x: 0, y: 0, w: 600, h: 400, xmin: -3, xmax: 3, ymin: -1, ymax: 9 };
const fine = { frame, gridX: 0.05, gridY: 0.1 };
const sq = compileExpr("x^2")!;

describe("formatValue", () => {
  it("rounds to the step's precision", () => {
    expect(formatValue(1, 0.1)).toBe("1.0");
    expect(formatValue(-1.5, 0.5)).toBe("−1.5");
    expect(formatValue(2.25, 0.25)).toBe("2.25");
    expect(formatValue(3, 1)).toBe("3");
    expect(formatValue(-0.04, 0.1)).toBe("0.0");
  });

  it("uses about 3 significant digits without a step", () => {
    expect(formatValue(2.25)).toBe("2.25");
    expect(formatValue(1 / 3)).toBe("0.333");
    expect(formatValue(3.7000000000000006)).toBe("3.7");
    expect(formatValue(1234.5)).toBe("1235");
    expect(formatValue(1e-12)).toBe("0");
    expect(formatValue(NaN)).toBe("–");
  });

  it("writes plain text for the tutor", () => {
    expect(formatValue(1, 0.1, true)).toBe("1");
    expect(formatValue(-1.5, 0.1, true)).toBe("-1.5");
    expect(formatValue(10, 1, true)).toBe("10");
    expect(formatValue(Infinity, undefined, true)).toBe("undefined");
  });

  it("trims coordinates", () => {
    expect(formatCoord(1, 0.05)).toBe("1");
    expect(formatCoord(1.5, 0.05)).toBe("1.5");
    expect(formatCoord(-2, 0.1)).toBe("−2");
  });

  it("counts decimals", () => {
    expect([decimalsOf(1), decimalsOf(0.1), decimalsOf(0.25), decimalsOf(0.05), decimalsOf(1 / 3)]).toEqual([0, 1, 2, 2, 6]);
  });
});

describe("snapSlider", () => {
  const s = { min: -2, max: 3, step: 0.1 };
  it("snaps to the grid counted from min and clamps", () => {
    expect(snapSlider(s, 1.04)).toBe(1);
    expect(snapSlider(s, 0.1 + 0.2)).toBe(0.3);
    expect(snapSlider(s, 99)).toBe(3);
    expect(snapSlider(s, -5)).toBe(-2);
    expect(snapSlider({ min: 1, max: 10, step: 4 }, 10)).toBe(9);
    expect(snapSlider(s, NaN)).toBe(-2);
  });
});

describe("dragTo", () => {
  it("clamps a free point to the axes and rounds to the grid", () => {
    expect(dragTo(fine, undefined, 1.234, 2.345, 0)).toEqual({ x: 1.25, y: 2.3 });
    expect(dragTo(fine, undefined, 10, -10, 0)).toEqual({ x: 3, y: -1 });
  });

  it("snaps when asked", () => {
    expect(dragTo({ ...fine, snap: 0.5 }, undefined, 1.3, 2.8, 0)).toEqual({ x: 1.5, y: 3 });
  });

  it("keeps an on= point on its curve", () => {
    expect(dragTo(fine, sq, 1.5, -100, 0)).toEqual({ x: 1.5, y: 2.25 });
  });

  it("stops where the curve leaves the frame", () => {
    const steep = (x: number) => x * x * x; // leaves y <= 9 at x = 9^(1/3)
    const p = dragTo(fine, steep, 3, 0, 1)!;
    expect(p.x).toBeCloseTo(Math.cbrt(9), 5);
    expect(p.y).toBeLessThanOrEqual(9);
    expect(dragTo(fine, () => 50, 1, 0, 0)).toBeNull();
  });

  it("settles an on= point onto the visible curve", () => {
    expect(settleOn(frame, sq, 1)).toBe(1);
    const x = settleOn(frame, (x) => x - 10, 0); // only visible near x >= 9: never in range
    expect(x).toBeNull();
    expect(settleOn(frame, (x) => x * 10, 2)).toBeCloseTo(0.9, 1);
  });
});

describe("splitInterp", () => {
  it("splits literal text and {expressions}, keeping nested braces", () => {
    expect(splitInterp("slope at P: {2p.x}")).toEqual(["slope at P: ", { src: "2p.x" }]);
    expect(splitInterp("{a^{2}} and {b}!")).toEqual([{ src: "a^{2}" }, " and ", { src: "b" }, "!"]);
    expect(splitInterp("open { brace")).toEqual(["open { brace"]);
  });
});

describe("summarize", () => {
  it("lists sliders, then points", () => {
    expect(summarize([{ name: "a", value: 1.5, step: 0.1 }, { name: "b", value: 0, step: 0.5 }], [{ name: "P", x: 2, y: 4, stepX: 0.05 }])).toBe(
      "a = 1.5, b = 0; P = (2, 4)",
    );
    expect(summarize([], [{ name: "point", x: -1, y: 0.333333 }])).toBe("point = (-1, 0.333)");
    expect(summarize([], [])).toBe("");
  });
});

/** Builds a board and registers its sliders and drag points, like interact.ts does. */
function board(src: string) {
  const b = new SceneBuilder(estimateWidth);
  const actions: Action[] = src.split("\n").flatMap((l) => {
    const c = parseLine(l);
    return c ? b.push(c, l) : [];
  });
  const vs = new VarState();
  const els: SceneElement[] = [];
  for (const a of actions) {
    if (a.type === "slider") vs.addSlider(a.slider);
    else if (a.type === "add") {
      if (a.el.drag) vs.addDrag(a.el.key, a.el.drag);
      els.push(a.el);
    }
  }
  vs.settle();
  return { vs, els, actions };
}

describe("VarState", () => {
  const spec: SliderSpec = { name: "a", label: "a", min: -2, max: 3, value: 1, step: 0.1, color: "white" };

  it("keeps the student's value when the board is rebuilt", () => {
    const vs = new VarState();
    vs.addSlider(spec);
    expect(vs.setSlider("a", 2.04)).toBe(true);
    expect(vs.values.get("a")).toBe(2);
    expect(vs.setSlider("a", 2)).toBe(false);
    vs.reset();
    vs.addSlider(spec);
    expect(vs.values.get("a")).toBe(2);
    // A redeclared slider whose range no longer holds it starts at its own value.
    vs.reset();
    vs.addSlider({ ...spec, min: 5, max: 9, value: 6 });
    expect(vs.values.get("a")).toBe(6);
  });

  it("re-derives an on= point when a slider changes, and reports what changed", () => {
    const { vs, els } = board(`axes 80 60 560 460 -3 3 -2 9
slider a 0 2 value=1
point 1 1 #p on="a x^2"
plot "2a p.x (x - p.x) + p.y" #t
text 700 100 "slope {2a p.x}"
text 700 200 "static"`);
    const key = els.find((e) => e.drag)!.key;
    expect(vs.point(key)).toMatchObject({ x: 1, y: 1 });
    vs.setSlider("a", 2);
    const changed = vs.settle();
    expect([...changed].sort()).toEqual(["a", "p.y"]);
    expect(vs.point(key)).toMatchObject({ x: 1, y: 2 });
    // Exactly the elements that read a changed variable need a redraw.
    const redraw = els.filter((e) => e.live?.deps.some((d) => changed.has(d))).map((e) => e.kind);
    expect(redraw).toEqual(["point", "plot", "text"]);
    expect(vs.settle().size).toBe(0);
  });

  it("drags and nudges a point along its curve", () => {
    const { vs, els } = board(`axes 80 60 560 460 -3 3 -1 9\npoint 1 1 #P on="x^2"`);
    const key = els[1]!.key;
    expect(vs.dragTo(key, 2, 0)).toBe(true);
    expect(vs.point(key)).toMatchObject({ x: 2, y: 4 });
    expect(vs.nudge(key, -1, 0)).toBe(true);
    expect(vs.point(key)!.x).toBeCloseTo(1.9);
    expect(vs.summary()).toBe("P = (1.9, 3.61)");
  });

  it("moves a free point in both directions by its snap", () => {
    const { vs, els } = board(`axes 80 60 560 460 -4 4 -4 4\npoint 0 0 #q drag snap=0.5`);
    const key = els[1]!.key;
    vs.nudge(key, 1, -1);
    expect(vs.point(key)).toMatchObject({ x: 0.5, y: -0.5 });
    expect(vs.dragTo(key, 9, 9)).toBe(true);
    expect(vs.point(key)).toMatchObject({ x: 4, y: 4 });
  });
});
