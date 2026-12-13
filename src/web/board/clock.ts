// Pausable timers: the explainer freezes its schedule when the student pauses.

interface Timer {
  fn: () => void;
  remaining: number;
  started: number;
  handle: ReturnType<typeof setTimeout> | undefined;
}

export class Clock {
  private timers = new Set<Timer>();
  private _paused = false;

  get paused() {
    return this._paused;
  }

  /** Runs `fn` after `ms` of unpaused time. Returns a cancel function. */
  after(ms: number, fn: () => void): () => void {
    const t: Timer = { fn, remaining: Math.max(0, ms), started: 0, handle: undefined };
    this.timers.add(t);
    if (!this._paused) this.arm(t);
    return () => {
      clearTimeout(t.handle);
      this.timers.delete(t);
    };
  }

  private arm(t: Timer) {
    t.started = Date.now();
    t.handle = setTimeout(() => {
      this.timers.delete(t);
      t.fn();
    }, t.remaining);
  }

  pause() {
    if (this._paused) return;
    this._paused = true;
    const now = Date.now();
    for (const t of this.timers) {
      clearTimeout(t.handle);
      t.remaining = Math.max(0, t.remaining - (now - t.started));
    }
  }

  resume() {
    if (!this._paused) return;
    this._paused = false;
    for (const t of this.timers) this.arm(t);
  }

  clear() {
    for (const t of this.timers) clearTimeout(t.handle);
    this.timers.clear();
  }

  get pending(): number {
    return this.timers.size;
  }
}
