// Imperative SVG renderer. React never re-renders board elements: the stage appends one
// <g> per element as its line arrives and animates it with the Web Animations API
// (stroke-dashoffset draw-on, clip wipe for text). Animations only use `fill: backwards`,
// so once one ends the element is simply in its static, fully drawn state.

import katex from "katex";
import { chalkEllipse, rng, type Box, type Pt } from "./geometry";
import { LINE_HEIGHT } from "./measure";
import type { ChalkColor } from "./parse";
import { BOARD_W, FULL_SIZE, type Action, type BoardSize, type EqPrim, type Prim, type SceneElement, type StrokePrim, type TextPrim } from "./scene";
import { GRAIN_UNITS, grainUrl, type Palette } from "./texture";

const NS = "http://www.w3.org/2000/svg";
/** Marks on a photo are drawn heavier, with a dark edge, so they show on any picture. */
export const PHOTO_STROKE = 1.5;
export const PHOTO_HALO = 3;
/** The student's ink on a photo: a color the tutor can't use, so their marks don't mix. */
export const PHOTO_INK = "#c39bff";
export const PHOTO_PLATE_PAD = 8;
const DRAW_EASE = "cubic-bezier(.4,.12,.3,1)";

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const el = document.createElementNS(NS, tag);
  for (const k in attrs) el.setAttribute(k, String(attrs[k]));
  return el;
}

interface Entry {
  el: SceneElement;
  outer: SVGGElement;
  inner: SVGGElement;
  nodes: (SVGElement | null)[];
  offset: Pt;
}

/** A photo pinned to the board; it fills the board from the top-left corner. */
export interface BoardPhoto extends BoardSize {
  url: string;
}

export class Stage {
  readonly svg: SVGSVGElement;
  private size: BoardSize;
  private patterns: SVGDefsElement;
  private temp: SVGDefsElement;
  private titleLayer: SVGGElement;
  private layer: SVGGElement;
  private rings: SVGGElement;
  private entries = new Map<number, Entry>();
  private anims = new Set<Animation>();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private paused = false;
  private uid = 0;
  private readonly canAnimate: boolean;
  /** Told about everything drawn so the view can follow it (see camera.ts). */
  private camera?: { include(box: Box, instant: boolean): void; reset(instant: boolean): void };

  constructor(
    host: HTMLElement,
    private palette: Palette,
    private slate: string,
    private prefix: string,
    private photo: BoardPhoto | null = null,
  ) {
    this.size = photo ?? FULL_SIZE;
    this.svg = svg("svg", { viewBox: `0 0 ${this.size.w} ${this.size.h}`, class: "mb-svg", role: "img", "aria-label": "Chalkboard" });
    this.patterns = svg("defs");
    this.temp = svg("defs");
    this.titleLayer = svg("g", { class: "mb-title" });
    this.layer = svg("g");
    this.rings = svg("g");
    this.svg.append(this.patterns, this.temp, this.titleLayer, this.layer, this.rings);
    for (const c of Object.keys(palette) as ChalkColor[]) {
      const url = grainUrl(palette[c]);
      if (!url) continue;
      const p = svg("pattern", { id: this.patternId(c), patternUnits: "userSpaceOnUse", width: GRAIN_UNITS, height: GRAIN_UNITS });
      const img = svg("image", { href: url, width: GRAIN_UNITS, height: GRAIN_UNITS, preserveAspectRatio: "none" });
      p.append(img);
      this.patterns.append(p);
    }
    if (photo) this.pin(photo);
    host.append(this.svg);
    this.canAnimate = typeof Element !== "undefined" && typeof Element.prototype.animate === "function";
  }

  private pin(photo: BoardPhoto) {
    const area = { x: -200, y: -200, width: photo.w + 400, height: photo.h + 400 };
    const halo = svg("filter", { id: `${this.prefix}-halo`, filterUnits: "userSpaceOnUse", ...area });
    const merge = svg("feMerge");
    merge.append(svg("feMergeNode", { in: "edge" }), svg("feMergeNode", { in: "SourceGraphic" }));
    halo.append(
      svg("feMorphology", { in: "SourceAlpha", operator: "dilate", radius: PHOTO_HALO, result: "wide" }),
      svg("feFlood", { "flood-color": this.slate, "flood-opacity": 0.8 }),
      svg("feComposite", { in2: "wide", operator: "in", result: "edge" }),
      merge,
    );
    this.patterns.append(halo);
    this.layer.setAttribute("filter", `url(#${this.prefix}-halo)`);
    this.svg.insertBefore(svg("image", { href: photo.url, width: photo.w, height: photo.h, preserveAspectRatio: "none" }), this.titleLayer);
  }

  private patternId(c: ChalkColor) {
    return `${this.prefix}-chalk-${c}`;
  }

  /** Paint with chalk grain, falling back to the flat color if the pattern is missing. */
  paint(c: ChalkColor): string {
    return `url(#${this.patternId(c)}) ${this.palette[c]}`;
  }

  destroy() {
    this.reset();
    this.svg.remove();
  }

  setCamera(camera: Stage["camera"]) {
    this.camera = camera;
  }

  setLabel(label: string) {
    this.svg.setAttribute("aria-label", label);
  }

  setTitle(el: SceneElement | null) {
    this.titleLayer.replaceChildren();
    if (!el) return;
    for (const p of el.prims) {
      const n = this.primNode(p);
      if (n) this.titleLayer.append(n);
    }
  }

  // ---------------------------------------------------------------- lifecycle

  /** Removes everything and cancels all animations (used on reset and explainer jumps). */
  reset() {
    for (const a of this.anims) a.cancel();
    this.anims.clear();
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.entries.clear();
    this.camera?.reset(true);
    this.layer.replaceChildren();
    this.rings.replaceChildren();
    this.temp.replaceChildren();
  }

  pause() {
    this.paused = true;
    for (const a of this.anims) if (a.playState === "running") a.pause();
  }

  resume() {
    this.paused = false;
    for (const a of this.anims) if (a.playState === "paused") a.play();
  }

  /** Redraws an element in place with new primitives: no animation. The camera only pulls back,
   *  when the element outgrows the view (a live label going from "2" to "−1.54"). */
  update(el: SceneElement) {
    const e = this.entries.get(el.key);
    if (!e) return;
    const nodes = el.prims.map((p) => this.primNode(p));
    e.inner.replaceChildren(...nodes.filter((n): n is SVGElement => n !== null));
    e.el = el;
    e.nodes = nodes;
    this.camera?.include({ x: el.box.x + e.offset[0], y: el.box.y + e.offset[1], w: el.box.w, h: el.box.h }, false);
  }

  /** An element's `move` offset (board units). */
  offsetOf(key: number): Pt {
    return this.entries.get(key)?.offset ?? [0, 0];
  }

  /** Elements currently on the board, in paint order, with their move offsets. */
  visible(): { el: SceneElement; offset: Pt }[] {
    return [...this.entries.values()].map((e) => ({ el: e.el, offset: e.offset }));
  }

  private track(a: Animation, onDone?: () => void): Animation {
    this.anims.add(a);
    if (this.paused) a.pause();
    a.finished.then(
      () => {
        this.anims.delete(a);
        onDone?.();
      },
      () => this.anims.delete(a),
    );
    return a;
  }

  // ---------------------------------------------------------------- actions

  /** Applies an action. `dur` 0 means instant (no animation). */
  apply(a: Action, dur: number) {
    const animate = dur > 0 && this.canAnimate;
    switch (a.type) {
      case "add":
        return this.add(a.el, animate ? dur : 0);
      case "highlight":
        return this.highlight(a.key, a.color, animate ? dur : 0);
      case "erase":
        return this.erase(a.key, animate ? dur : 0);
      case "move":
        return this.move(a.key, a.to, animate ? dur : 0);
      case "clear":
        for (const key of [...this.entries.keys()]) this.erase(key, animate ? dur : 0);
        this.camera?.reset(!animate);
        return;
      default:
        return;
    }
  }

  private add(el: SceneElement, dur: number) {
    const outer = svg("g");
    const inner = svg("g");
    outer.append(inner);
    const nodes = el.prims.map((p) => {
      const n = this.primNode(p);
      if (n) inner.append(n);
      return n;
    });
    const entry: Entry = { el, outer, inner, nodes, offset: [0, 0] };
    // A reused key cannot happen, but never leave a stale node behind.
    this.entries.get(el.key)?.outer.remove();
    this.entries.set(el.key, entry);
    this.layer.append(outer);
    this.camera?.include(el.box, dur <= 0);
    if (dur > 0) this.drawOn(entry, dur);
  }

  private erase(key: number, dur: number) {
    const e = this.entries.get(key);
    if (!e) return;
    this.entries.delete(key);
    if (dur <= 0) {
      e.outer.remove();
      return;
    }
    this.track(e.outer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: dur, easing: "ease-in", fill: "forwards" }), () => e.outer.remove());
  }

  private move(key: number, to: Pt, dur: number) {
    const e = this.entries.get(key);
    if (!e) return;
    const from = e.offset;
    e.offset = to;
    this.camera?.include({ x: e.el.box.x + to[0], y: e.el.box.y + to[1], w: e.el.box.w, h: e.el.box.h }, dur <= 0);
    const tf = (o: Pt) => `translate(${o[0]}px, ${o[1]}px)`;
    e.outer.style.transform = tf(to);
    if (dur > 0) this.track(e.outer.animate([{ transform: tf(from) }, { transform: tf(to) }], { duration: dur, easing: "cubic-bezier(.45,.05,.25,1)" }));
  }

  private highlight(key: number, color: ChalkColor, dur: number) {
    const e = this.entries.get(key);
    if (!e || dur <= 0) return;
    const b = this.boxOf(e);
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    const rx = Math.max(b.w / 2 + 18, 30);
    const ry = Math.max(b.h / 2 + 16, 24);
    const pts = chalkEllipse(cx, cy, rx * 1.04, ry * 1.08, rng(key * 7919 + this.uid++), 0.45);
    let d = "";
    let len = 0;
    pts.forEach((p, i) => {
      d += `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
      if (i) len += Math.hypot(p[0] - pts[i - 1]![0], p[1] - pts[i - 1]![1]);
    });
    const ring = svg("path", { d, fill: "none", stroke: this.paint(color), "stroke-width": 3.4, "stroke-linecap": "round", "stroke-linejoin": "round", "stroke-opacity": 0.95 });
    this.rings.append(ring);
    const total = Math.max(dur, 700);
    this.dash(ring, len, 3.4, 0, total * 0.3);
    this.track(ring.animate([{ opacity: 1 }, { opacity: 1, offset: 0.72 }, { opacity: 0 }], { duration: total, fill: "forwards" }), () => ring.remove());

    e.inner.style.transformBox = "fill-box";
    e.inner.style.transformOrigin = "center";
    this.track(
      e.inner.animate(
        [
          { transform: "scale(1)", opacity: 1 },
          { transform: "scale(1.04)", opacity: 0.6, offset: 0.16 },
          { transform: "scale(1)", opacity: 1, offset: 0.34 },
          { transform: "scale(1.04)", opacity: 0.6, offset: 0.5 },
          { transform: "scale(1)", opacity: 1, offset: 0.68 },
          { transform: "scale(1)", opacity: 1 },
        ],
        { duration: total, easing: "ease-in-out" },
      ),
    );
  }

  /** Static attention ring for reduced motion: appears, then disappears, no movement. */
  staticHighlight(key: number, color: ChalkColor) {
    const e = this.entries.get(key);
    if (!e) return;
    const b = this.boxOf(e);
    const pts = chalkEllipse(b.x + b.w / 2, b.y + b.h / 2, Math.max(b.w / 2 + 18, 30), Math.max(b.h / 2 + 16, 24), rng(key), 0.45);
    const ring = svg("path", {
      d: pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(""),
      fill: "none",
      stroke: this.paint(color),
      "stroke-width": 3.4,
      "stroke-linecap": "round",
    });
    this.rings.append(ring);
    const t = setTimeout(() => {
      ring.remove();
      this.timers.delete(t);
    }, 1600);
    this.timers.add(t);
  }

  /** Element bounds in board units, including its move offset (eq measured from the DOM). */
  private boxOf(e: Entry): Box {
    let b = e.el.box;
    e.el.prims.forEach((p, i) => {
      if (p.t !== "eq") return;
      const fo = e.nodes[i] as SVGForeignObjectElement | null;
      const m = fo?.querySelector<HTMLElement>(".mb-eq");
      if (!fo || !m || !m.offsetWidth) return;
      const fx = Number(fo.getAttribute("x"));
      const fy = Number(fo.getAttribute("y"));
      const real = { x: fx + m.offsetLeft, y: fy + m.offsetTop, w: m.offsetWidth, h: m.offsetHeight };
      b = e.el.prims.length === 1 ? real : unite(b, real);
    });
    return { x: b.x + e.offset[0], y: b.y + e.offset[1], w: b.w, h: b.h };
  }

  // ---------------------------------------------------------------- nodes

  private primNode(p: Prim): SVGElement | null {
    switch (p.t) {
      case "stroke": {
        const n = svg("path", {
          d: p.d,
          fill: "none",
          stroke: this.paint(p.color),
          "stroke-width": this.photo ? p.width * PHOTO_STROKE : p.width,
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "stroke-opacity": p.alpha,
        });
        if (p.dashed) n.setAttribute("stroke-dasharray", `${(p.width * 3.4).toFixed(1)} ${(p.width * 2.9).toFixed(1)}`);
        return n;
      }
      case "fill":
        return svg("path", { d: p.d, fill: this.paint(p.color), "fill-opacity": p.alpha, stroke: "none" });
      case "text":
        return this.photo ? this.plate(p, this.textNode(p)) : this.textNode(p);
      case "eq":
        return this.eqNode(p);
    }
  }

  /** Text on a photo sits on a slate label. */
  private plate(p: TextPrim, text: SVGTextElement): SVGGElement {
    const g = svg("g");
    const pad = PHOTO_PLATE_PAD;
    g.append(svg("rect", { x: p.box.x - pad, y: p.box.y - pad / 2, width: p.box.w + pad * 2, height: p.box.h + pad, rx: 8, fill: this.slate, "fill-opacity": 0.9 }), text);
    return g;
  }

  private textNode(p: TextPrim): SVGTextElement {
    const t = svg("text", {
      x: p.x,
      y: p.y,
      "font-size": p.size,
      "text-anchor": p.anchor,
      "dominant-baseline": "central",
      fill: this.paint(p.color),
      "fill-opacity": p.alpha,
    });
    if (p.lines.length === 1) {
      t.textContent = p.lines[0]!;
    } else {
      const lh = p.size * LINE_HEIGHT;
      const y0 = p.y - ((p.lines.length - 1) * lh) / 2;
      p.lines.forEach((line, i) => {
        const span = svg("tspan", { x: p.x, y: (y0 + i * lh).toFixed(1) });
        span.textContent = line;
        t.append(span);
      });
    }
    return t;
  }

  private eqNode(p: EqPrim): SVGForeignObjectElement {
    const W = BOARD_W;
    const H = 400;
    const fx = p.anchor === "start" ? p.x : p.anchor === "middle" ? p.x - W / 2 : p.x - W;
    const fo = svg("foreignObject", { x: fx.toFixed(1), y: (p.y - H / 2).toFixed(1), width: W, height: H, class: "mb-fo" });
    const wrap = document.createElement("div");
    wrap.className = `mb-eq-wrap mb-eq-${p.anchor}`;
    const m = document.createElement("div");
    m.className = "mb-eq";
    m.style.fontSize = `${(p.size * 0.86).toFixed(1)}px`;
    m.style.color = this.palette[p.color];
    m.setAttribute("aria-label", p.tex);
    try {
      m.innerHTML = katex.renderToString(p.tex, { throwOnError: false, errorColor: this.palette.pink, output: "html", strict: "ignore", trust: false });
    } catch {
      m.textContent = p.tex;
    }
    wrap.append(m);
    fo.append(wrap);
    return fo;
  }

  // ---------------------------------------------------------------- draw-on

  private dash(path: SVGElement, len: number, width: number, delay: number, duration: number): Animation {
    const L = Math.max(0.5, len);
    const pattern = `${L.toFixed(1)}px ${(L + width * 4).toFixed(1)}px`;
    return this.track(
      path.animate(
        [
          { strokeDasharray: pattern, strokeDashoffset: `${(L + width).toFixed(1)}px` },
          { strokeDasharray: pattern, strokeDashoffset: "0px" },
        ],
        { duration, delay, easing: DRAW_EASE, fill: "backwards" },
      ),
    );
  }

  private strokeOn(node: SVGElement, p: StrokePrim, delay: number, duration: number) {
    if (!p.dashed) {
      this.dash(node, p.len, p.width, delay, duration);
      return;
    }
    // Dashed strokes already use stroke-dasharray, so reveal them through a mask instead.
    const id = `${this.prefix}-m${this.uid++}`;
    const mask = svg("mask", { id, maskUnits: "userSpaceOnUse", x: -200, y: -200, width: this.size.w + 400, height: this.size.h + 400 });
    const mp = svg("path", { d: p.d, fill: "none", stroke: "#fff", "stroke-width": p.width + 8, "stroke-linecap": "round", "stroke-linejoin": "round" });
    mask.append(mp);
    this.temp.append(mask);
    node.setAttribute("mask", `url(#${id})`);
    const a = this.dash(mp, p.len, p.width + 8, delay, duration);
    a.finished.then(
      () => {
        node.removeAttribute("mask");
        mask.remove();
      },
      () => {},
    );
  }

  private fadeIn(node: Element, delay: number, duration: number) {
    this.track(node.animate([{ opacity: 0 }, { opacity: 1 }], { duration, delay, easing: "ease-out", fill: "backwards" }));
  }

  /** Left-to-right wipe, like the words being written. */
  private textOn(node: SVGElement, box: Box, size: number, delay: number, duration: number) {
    const id = `${this.prefix}-c${this.uid++}`;
    const clip = svg("clipPath", { id, clipPathUnits: "userSpaceOnUse" });
    const pad = size * 0.6;
    const x = box.x - pad;
    const r = svg("rect", { x: x.toFixed(1), y: (box.y - pad).toFixed(1), width: (box.w + pad * 2).toFixed(1), height: (box.h + pad * 2).toFixed(1) });
    r.style.transformBox = "view-box";
    r.style.transformOrigin = `${x.toFixed(1)}px 0px`;
    clip.append(r);
    this.temp.append(clip);
    node.setAttribute("clip-path", `url(#${id})`);
    const a = this.track(r.animate([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], { duration, delay, easing: "cubic-bezier(.3,.1,.45,1)", fill: "backwards" }));
    this.track(node.animate([{ opacity: 0.25 }, { opacity: 1 }], { duration, delay, fill: "backwards" }));
    a.finished.then(
      () => {
        node.removeAttribute("clip-path");
        clip.remove();
      },
      () => {},
    );
  }

  private eqOn(fo: SVGForeignObjectElement, delay: number, duration: number) {
    const m = fo.querySelector<HTMLElement>(".mb-eq");
    if (!m) return;
    this.track(
      m.animate(
        [
          { clipPath: "inset(-20% 100% -20% -2%)", opacity: 0.3 },
          { clipPath: "inset(-20% -2% -20% -2%)", opacity: 1 },
        ],
        { duration, delay, easing: "cubic-bezier(.3,.1,.45,1)", fill: "backwards" },
      ),
    );
  }

  /** Schedules each primitive: strokes in sequence by length, then fills and text. */
  private drawOn(e: Entry, dur: number) {
    const prims = e.el.prims;
    let strokeLen = 0;
    let textWeight = 0;
    for (const p of prims) {
      if (p.t === "stroke" && !p.fade) strokeLen += p.len;
      else if (p.t === "text" && !p.fade) textWeight += 4 + p.lines.reduce((s, l) => s + l.length, 0);
      else if (p.t === "eq") textWeight += 4 + Math.min(30, p.tex.length);
    }
    const hasStrokes = strokeLen > 0;
    const hasText = textWeight > 0;
    const strokeEnd = hasStrokes ? (hasText ? dur * 0.62 : dur) : 0;
    const textStart = hasStrokes ? strokeEnd * 0.7 : 0;
    const textSpan = dur - textStart;
    let ts = 0; // stroke cursor (ms)
    let tt = textStart; // text cursor (ms)
    prims.forEach((p, i) => {
      const node = e.nodes[i];
      if (!node) return;
      if (p.t === "stroke") {
        if (p.fade) this.fadeIn(node, dur * 0.25, dur * 0.6);
        else {
          const share = (strokeEnd * p.len) / strokeLen;
          this.strokeOn(node, p, ts, Math.max(share, 16));
          ts += share;
        }
      } else if (p.t === "fill") {
        const start = hasStrokes ? strokeEnd * 0.5 : 0;
        this.fadeIn(node, start, Math.max(dur - start, 120));
      } else if (p.t === "text") {
        if (p.fade) this.fadeIn(node, dur * 0.35, dur * 0.55);
        else {
          const share = (textSpan * (4 + p.lines.reduce((s, l) => s + l.length, 0))) / textWeight;
          this.textOn(node, p.box, p.size, tt, Math.max(share, 60));
          tt += share;
        }
      } else if (p.t === "eq") {
        const share = (textSpan * (4 + Math.min(30, p.tex.length))) / textWeight;
        this.eqOn(node as SVGForeignObjectElement, tt, Math.max(share, 80));
        tt += share;
      }
    });
  }
}

function unite(a: Box, b: Box): Box {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}
