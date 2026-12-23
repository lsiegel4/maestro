import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Interact } from "./interact";
import { parseLine } from "./parse";
import { SceneBuilder } from "./scene";
import type { Stage } from "./stage";
import { estimateWidth } from "./measure";

const THROW = `axes 80 60 860 460 0 45 0 22
slider a 10 80 value=45 step=1
slider t 0 4.1 play
goal "|20cos(a*pi/180)*t - 35.3| < 1.2 and |20sin(a*pi/180)*t - 4.9t^2| < 0.6 and t > 1" "land it"`;

function setup(source: string) {
  const heard: string[] = [];
  const stage = { apply() {}, update() {}, reset() {} } as unknown as Stage;
  const it = new Interact(stage, {} as SVGSVGElement, (s) => heard.push(s));
  const load = () => {
    const scene = new SceneBuilder(estimateWidth);
    for (const line of source.split("\n")) for (const a of scene.push(parseLine(line)!, line)) it.apply(a, 0);
  };
  load();
  return { it, heard, load };
}
const slider = (it: Interact, name: string) => it.getSliders().find((s) => s.spec.name === name)!;

describe("play and goal", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", (f: (t: number) => void) => setTimeout(() => f(performance.now()), 16));
    vi.stubGlobal("cancelAnimationFrame", clearTimeout);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("counts full plays as tries and stops when the goal comes true", () => {
    const { it, heard } = setup(THROW);
    it.togglePlay("t");
    expect(slider(it, "t").playing).toBe(true);
    vi.advanceTimersByTime(6000);
    expect(slider(it, "t")).toMatchObject({ value: 4.1, playing: false });
    expect(it.getGoal()).toEqual({ label: "land it", reached: false, tries: 1 });
    it.setSlider("a", 30);
    vi.advanceTimersByTime(1000);
    expect(it.getGoal()!.tries).toBe(1);
    it.togglePlay("t");
    vi.advanceTimersByTime(6000);
    expect(slider(it, "t").value).toBeCloseTo(2, 0);
    expect(it.getGoal()).toMatchObject({ reached: true, tries: 2 });
    expect(heard.at(-1)).toContain('goal "land it" reached in 2 tries');
    // Playing again starts over, and tries stop counting.
    it.togglePlay("t");
    vi.advanceTimersByTime(100);
    expect(slider(it, "t").value).toBeLessThan(0.5);
    it.setSlider("a", 45);
    it.togglePlay("t");
    it.togglePlay("t");
    vi.advanceTimersByTime(6000);
    expect(it.getGoal()!.tries).toBe(2);
  });

  it("goes on from a pause, but starts over once something else changed", () => {
    const { it } = setup(THROW);
    it.togglePlay("t");
    vi.advanceTimersByTime(1000);
    it.togglePlay("t");
    const at = slider(it, "t").value;
    expect(at).toBeGreaterThan(0.8);
    expect(slider(it, "t").playing).toBe(false);
    it.togglePlay("t");
    vi.advanceTimersByTime(50);
    expect(slider(it, "t").value).toBeGreaterThanOrEqual(at - 0.05);
    it.togglePlay("t");
    it.setSlider("a", 50);
    it.togglePlay("t");
    vi.advanceTimersByTime(50);
    expect(slider(it, "t").value).toBeLessThan(0.2);
    it.destroy();
  });

  it("checks a slider goal where the student settles, not in passing", () => {
    const { it, load } = setup(`slider a 0 10 step=1\ngoal "a = 5" "find it"`);
    for (const v of [4, 5, 6]) it.setSlider("a", v);
    vi.advanceTimersByTime(500);
    expect(it.getGoal()).toMatchObject({ reached: false, tries: 1 });
    it.setSlider("a", 5);
    vi.advanceTimersByTime(500);
    expect(it.getGoal()).toMatchObject({ reached: true, tries: 2 });
    // A rebuilt board remembers.
    it.reset();
    expect(it.getGoal()).toBeNull();
    load();
    expect(it.getGoal()).toMatchObject({ reached: true, tries: 2 });
  });
});
