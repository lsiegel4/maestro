import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardEngine, extension, type StageLike } from "./engine";
import type { Action } from "./scene";
import { estimateWidth } from "./measure";

class FakeStage implements StageLike {
  log: { type: string; dur: number }[] = [];
  resets = 0;
  apply(a: Action, dur: number) {
    this.log.push({ type: a.type, dur });
  }
  reset() {
    this.resets++;
    this.log = [];
  }
  pause() {}
  resume() {}
}

const lines = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `dot ${10 + (from + i) * 5} 10`).join("\n");

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("extension", () => {
  it("detects line-wise growth", () => {
    expect(extension("", "a")).toEqual(["a"]);
    expect(extension("a", "a")).toEqual([]);
    expect(extension("a\nb", "a\nb\nc\nd")).toEqual(["c", "d"]);
    expect(extension("a\nb", "a\nbc")).toBeNull();
    expect(extension("a\nb", "x\nb\nc")).toBeNull();
  });
});

describe("board mode", () => {
  it("draws instantly when mounted not live", () => {
    const stage = new FakeStage();
    const e = new BoardEngine({ stage, mode: "board", measure: estimateWidth });
    e.setSource(lines(5), false);
    expect(stage.log).toHaveLength(5);
    expect(stage.log.every((l) => l.dur === 0)).toBe(true);
  });

  it("animates when mounted live, in order, without re-adding on growth", () => {
    const stage = new FakeStage();
    const e = new BoardEngine({ stage, mode: "board", measure: estimateWidth });
    e.setSource(lines(1), true);
    expect(stage.log).toHaveLength(1);
    expect(stage.log[0]!.dur).toBeGreaterThan(0);
    e.setSource(lines(3), true);
    vi.advanceTimersByTime(5000);
    expect(stage.log).toHaveLength(3);
    e.setSource(lines(3), false); // stream ended, same source
    expect(stage.log).toHaveLength(3);
    expect(stage.resets).toBe(1);
  });

  it("never lags more than about a second behind a burst", () => {
    const stage = new FakeStage();
    const e = new BoardEngine({ stage, mode: "board", measure: estimateWidth });
    e.setSource("", true);
    e.setSource(lines(60), true);
    vi.advanceTimersByTime(1300);
    expect(stage.log).toHaveLength(60);
  });

  it("resets when the source is not an extension", () => {
    const stage = new FakeStage();
    const e = new BoardEngine({ stage, mode: "board", measure: estimateWidth });
    e.setSource(lines(3), false);
    e.setSource(lines(2, 7), false);
    expect(stage.resets).toBe(2);
    expect(stage.log).toHaveLength(2);
  });

  it("draws instantly with reduced motion", () => {
    const stage = new FakeStage();
    const e = new BoardEngine({ stage, mode: "board", measure: estimateWidth, reducedMotion: true });
    e.setSource("", true);
    e.setSource(lines(4), true);
    expect(stage.log.map((l) => l.dur)).toEqual([0, 0, 0, 0]);
  });
});

describe("explainer mode", () => {
  const src = [`step "one"`, lines(2), `step "two"`, lines(1, 5), `wait 1`, `step "three"`, lines(1, 9)].join("\n");

  it("waits for step 1 to finish streaming, then plays through", () => {
    const stage = new FakeStage();
    const e = new BoardEngine({ stage, mode: "explainer", measure: estimateWidth });
    e.setSource(`step "one"\n${lines(2)}`, true);
    expect(e.getState().current).toBe(-1);
    expect(e.getState().waiting).toBe(true);
    e.setSource(src, true); // step 2 arrives: step 1 is complete
    expect(e.getState().current).toBe(0);
    vi.advanceTimersByTime(20000);
    // Step 3 never completes while live: the player waits for it.
    expect(e.getState().current).toBe(1);
    expect(e.getState().waiting).toBe(true);
    e.setSource(src, false);
    expect(e.getState().current).toBe(2);
    vi.advanceTimersByTime(20000);
    expect(e.getState()).toMatchObject({ done: true, playing: false });
    expect(stage.log.filter((l) => l.type === "add")).toHaveLength(4);
  });

  it("shows the final frame, paused, when mounted not live", () => {
    const stage = new FakeStage();
    const e = new BoardEngine({ stage, mode: "explainer", measure: estimateWidth });
    e.setSource(src, false);
    expect(e.getState()).toMatchObject({ current: 2, playing: false, done: true });
    expect(stage.log.every((l) => l.dur === 0)).toBe(true);
    expect(e.getState().steps.map((s) => s.caption)).toEqual(["one", "two", "three"]);
  });

  it("jumps: earlier steps instant, target animated; pause freezes progress", () => {
    const stage = new FakeStage();
    const e = new BoardEngine({ stage, mode: "explainer", measure: estimateWidth });
    e.setSource(src, false);
    e.replay();
    expect(e.getState()).toMatchObject({ current: 0, playing: true });
    e.goTo(2);
    const adds = stage.log.filter((l) => l.type === "add");
    expect(adds.slice(0, 3).every((l) => l.dur === 0)).toBe(true);
    expect(adds[3]!.dur).toBeGreaterThan(0);
    e.pause();
    vi.advanceTimersByTime(60000);
    expect(e.getState()).toMatchObject({ current: 2, playing: false, done: false });
    e.play();
    vi.advanceTimersByTime(60000);
    expect(e.getState().done).toBe(true);
  });

  it("steps with the arrow-key helper while paused, showing frames instantly", () => {
    const stage = new FakeStage();
    const e = new BoardEngine({ stage, mode: "explainer", measure: estimateWidth });
    e.setSource(src, false);
    e.goTo(0);
    e.step(1);
    expect(e.getState().current).toBe(1);
    expect(stage.log.every((l) => l.dur === 0)).toBe(true);
  });

  it("adds a slider only when its step plays", () => {
    const stage = new FakeStage();
    const e = new BoardEngine({ stage, mode: "explainer", measure: estimateWidth });
    e.setSource(`step "one"\n${lines(1)}\nstep "two"\nslider a 0 1\n${lines(1, 3)}`, false);
    e.goTo(0);
    expect(stage.log.map((l) => l.type)).toEqual(["add"]);
    e.goTo(1);
    expect(stage.log.map((l) => l.type)).toEqual(["add", "slider", "add"]);
  });

  it("merges commands written before the first step into step 1", () => {
    const stage = new FakeStage();
    const e = new BoardEngine({ stage, mode: "explainer", measure: estimateWidth });
    e.setSource(`${lines(1)}\nstep "first"\n${lines(1, 3)}`, false);
    expect(e.getState().steps).toEqual([{ caption: "first", complete: true }]);
  });
});
