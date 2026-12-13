import { describe, expect, it } from "vitest";
import { FULL_BOARD, fitView, unionBox } from "./camera";

const aspectOf = (b: { w: number; h: number }) => b.w / b.h;

describe("fitView", () => {
  it("shows the whole board when nothing is drawn", () => {
    const v = fitView(null, 5 / 3, { pad: 0 });
    expect(v).toMatchObject(FULL_BOARD);
  });

  it("zooms in on a drawing that uses part of the board, at the frame's aspect", () => {
    const v = fitView({ x: 300, y: 200, w: 400, h: 200 }, 4 / 3);
    expect(aspectOf(v)).toBeCloseTo(4 / 3);
    expect(v.w).toBeLessThan(1000);
    // content stays centered and inside the view
    expect(v.x).toBeLessThanOrEqual(300);
    expect(v.x + v.w).toBeGreaterThanOrEqual(700);
    expect(v.x + v.w / 2).toBeCloseTo(500);
  });

  it("caps the zoom for a tiny drawing", () => {
    const v = fitView({ x: 490, y: 290, w: 20, h: 20 }, 5 / 3);
    expect(v.w).toBeGreaterThanOrEqual(580);
  });

  it("extends a wide drawing vertically for a tall frame instead of shrinking it", () => {
    const v = fitView({ x: 0, y: 100, w: 1000, h: 400 }, 1);
    expect(v.w).toBeCloseTo(v.h);
    expect(v.w).toBeGreaterThanOrEqual(1000);
  });
});

describe("unionBox", () => {
  it("grows to cover both boxes", () => {
    expect(unionBox({ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: 5, w: 10, h: 10 })).toEqual({ x: 0, y: 0, w: 30, h: 15 });
    expect(unionBox(null, { x: 1, y: 2, w: 3, h: 4 })).toEqual({ x: 1, y: 2, w: 3, h: 4 });
  });
});
