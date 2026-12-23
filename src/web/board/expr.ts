// Small, safe math expression compiler (recursive descent, no eval). Used by `plot`, board
// sliders and draggable points, and answer checking.
// Supports + - * / ^, unary minus, implicit multiplication (2x, 2(x+1), (x+1)(x-1), 2pi x),
// |x|, functions and the constants pi, e, tau. Variables are named by the caller
// (lowercase; may contain dots, like `p.x`); `compileExpr` uses just x.

type Env = ArrayLike<number>;
type Fn = (env: Env) => number;

const FUNCS: Record<string, (v: number) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  arcsin: Math.asin,
  arccos: Math.acos,
  arctan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  sec: (v) => 1 / Math.cos(v),
  csc: (v) => 1 / Math.sin(v),
  cot: (v) => 1 / Math.tan(v),
  exp: Math.exp,
  ln: Math.log,
  log: Math.log10,
  log10: Math.log10,
  log2: Math.log2,
  sqrt: Math.sqrt,
  cbrt: Math.cbrt,
  abs: Math.abs,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  sign: Math.sign,
};

const CONSTS: Record<string, number> = { pi: Math.PI, e: Math.E, tau: 2 * Math.PI };

type Name = { n: string; kind: "var"; i: number } | { n: string; kind: "fn" } | { n: string; kind: "const" };

const BUILTIN_NAMES: Name[] = [
  ...Object.keys(FUNCS).map((n): Name => ({ n, kind: "fn" })),
  ...Object.keys(CONSTS).map((n): Name => ({ n, kind: "const" })),
];

/** Longest names first so `asin` wins over `sin`, `exp` over `e`; a variable wins a tie. */
function namesFor(vars: readonly string[]): Name[] {
  return [...vars.map((n, i): Name => ({ n, kind: "var", i })), ...BUILTIN_NAMES].sort((a, b) => b.n.length - a.n.length);
}

type Tok =
  | { k: "num"; v: number }
  | { k: "fn"; v: string }
  | { k: "const"; v: number }
  | { k: "var"; i: number }
  | { k: "op"; v: string };

class ExprError extends Error {}

/** Tokenizes `src`. With `unknown`, names it does not know are collected there instead of
 *  throwing (for lint messages). */
function lex(src: string, vars: readonly string[], unknown?: string[]): Tok[] {
  const names = namesFor(vars);
  const dotted = names.filter((n) => n.kind === "var" && n.n.includes("."));
  const s = src
    .replace(/\*\*/g, "^")
    .replace(/[−–]/g, "-")
    .replace(/[·×⋅]/g, "*")
    .replace(/÷/g, "/")
    .replace(/π/g, "pi")
    .replace(/√/g, "sqrt")
    .replace(/²/g, "^2")
    .replace(/³/g, "^3")
    .toLowerCase();
  const out: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i]!;
    if (c === " " || c === "\t") {
      i++;
      continue;
    }
    if (/[0-9.]/.test(c)) {
      const m = /^(\d+\.?\d*|\.\d+)(e[-+]?\d+)?/.exec(s.slice(i));
      if (!m) {
        if (!unknown) throw new ExprError("bad number");
        i++;
        continue;
      }
      // Do not swallow `e` as an exponent when it is really Euler's number (`2e` or `2ex`).
      let text = m[0];
      if (m[2] === undefined || !/^e[-+]?\d/.test(m[2])) text = m[1]!;
      out.push({ k: "num", v: Number(text) });
      i += text.length;
      continue;
    }
    if (/[a-z]/.test(c)) {
      // Dotted variables (`p.x`) are matched whole before splitting letter runs.
      const d = dotted.find((n) => s.startsWith(n.n, i));
      if (d && d.kind === "var") {
        out.push({ k: "var", i: d.i });
        i += d.n.length;
        continue;
      }
      let j = i;
      while (j < s.length && /[a-z0-9_]/.test(s[j]!)) j++;
      const word = s.slice(i, j);
      // Split a run of letters into known names: `pix` -> pi x, `xsin` -> x sin.
      let pos = 0;
      while (pos < word.length) {
        const rest = word.slice(pos);
        const name = names.find((n) => rest.startsWith(n.n));
        if (!name) {
          // Trailing digits after a name (`x2`) multiply: treat as a number.
          const d = /^\d+(\.\d+)?/.exec(rest);
          if (d) {
            out.push({ k: "num", v: Number(d[0]) });
            pos += d[0].length;
            continue;
          }
          if (!unknown) throw new ExprError(`unknown name ${rest}`);
          // Report the rest of the run (and a dotted suffix, as in `q.x`) as one name.
          const dot = /^\.[a-z_][a-z0-9_]*/.exec(s.slice(j));
          unknown.push(rest + (dot ? dot[0] : ""));
          if (dot) j += dot[0].length;
          break;
        }
        if (name.kind === "var") out.push({ k: "var", i: name.i });
        else if (name.kind === "const") out.push({ k: "const", v: CONSTS[name.n]! });
        else out.push({ k: "fn", v: name.n });
        pos += name.n.length;
      }
      i = j;
      continue;
    }
    if ("+-*/^()|[]{}".includes(c)) {
      const v = c === "[" || c === "{" ? "(" : c === "]" || c === "}" ? ")" : c;
      out.push({ k: "op", v });
      i++;
      continue;
    }
    throw new ExprError(`unexpected ${c}`);
  }
  return out;
}

class Parser {
  i = 0;
  absDepth = 0;
  constructor(private toks: Tok[]) {}

  peek(): Tok | undefined {
    return this.toks[this.i];
  }
  isOp(v: string): boolean {
    const t = this.peek();
    return t !== undefined && t.k === "op" && t.v === v;
  }
  expect(v: string) {
    if (!this.isOp(v)) throw new ExprError(`expected ${v}`);
    this.i++;
  }

  parse(): Fn {
    const f = this.expr();
    if (this.i < this.toks.length) throw new ExprError("trailing input");
    return f;
  }

  expr(): Fn {
    let left = this.term();
    for (;;) {
      if (this.isOp("+")) {
        this.i++;
        const l = left;
        const r = this.term();
        left = (e) => l(e) + r(e);
      } else if (this.isOp("-")) {
        this.i++;
        const l = left;
        const r = this.term();
        left = (e) => l(e) - r(e);
      } else return left;
    }
  }

  /** Can the next token start an implicitly multiplied factor? */
  startsFactor(): boolean {
    const t = this.peek();
    if (!t) return false;
    if (t.k === "op") return t.v === "(" || (t.v === "|" && this.absDepth === 0);
    return true;
  }

  term(): Fn {
    let left = this.unary();
    for (;;) {
      if (this.isOp("*")) {
        this.i++;
        const l = left;
        const r = this.unary();
        left = (e) => l(e) * r(e);
      } else if (this.isOp("/")) {
        this.i++;
        const l = left;
        const r = this.unary();
        left = (e) => l(e) / r(e);
      } else if (this.startsFactor()) {
        const l = left;
        const r = this.power();
        left = (e) => l(e) * r(e);
      } else return left;
    }
  }

  unary(): Fn {
    if (this.isOp("-")) {
      this.i++;
      const f = this.unary();
      return (e) => -f(e);
    }
    if (this.isOp("+")) {
      this.i++;
      return this.unary();
    }
    return this.power();
  }

  power(): Fn {
    const base = this.primary();
    if (this.isOp("^")) {
      this.i++;
      const exp = this.unary(); // right-associative, allows 2^-x
      return (e) => Math.pow(base(e), exp(e));
    }
    return base;
  }

  primary(): Fn {
    const t = this.peek();
    if (!t) throw new ExprError("unexpected end");
    this.i++;
    switch (t.k) {
      case "num": {
        const v = t.v;
        return () => v;
      }
      case "const": {
        const v = t.v;
        return () => v;
      }
      case "var": {
        const i = t.i;
        return (e) => e[i]!;
      }
      case "fn": {
        const fn = FUNCS[t.v]!;
        // `sin(x)`, or `sin x` / `sin 2x` without parentheses (binds a power: sin x^2 = sin(x^2)).
        let arg: Fn;
        if (this.isOp("(")) {
          this.i++;
          arg = this.expr();
          this.expect(")");
          // `sin(x)^2` means (sin x)^2.
          if (this.isOp("^")) {
            this.i++;
            const exp = this.unary();
            const a = arg;
            return (e) => Math.pow(fn(a(e)), exp(e));
          }
        } else {
          arg = this.power();
          // Allow `sin 2x`: absorb a directly following implicit factor.
          while (this.peek()?.k === "var" || this.peek()?.k === "const") {
            const l = arg;
            const r = this.power();
            arg = (e) => l(e) * r(e);
          }
        }
        const a = arg;
        return (e) => fn(a(e));
      }
      case "op": {
        if (t.v === "(") {
          const inner = this.expr();
          this.expect(")");
          return inner;
        }
        if (t.v === "|") {
          this.absDepth++;
          const inner = this.expr();
          this.absDepth--;
          this.expect("|");
          return (e) => Math.abs(inner(e));
        }
        throw new ExprError(`unexpected ${t.v}`);
      }
    }
  }
}

/** Strips `y =` / `f(x) =` prefixes that models sometimes include. */
export function stripLhs(src: string): string {
  return src.replace(/^\s*(y|f\s*\(\s*x\s*\)|[a-z]\s*\(\s*x\s*\))\s*=/i, "");
}

/** Compiles an expression over `vars` (lowercase names). Returns null if it does not parse,
 *  or uses a name it doesn't know. Never throws. The result takes the variables' values in
 *  the same order as `vars`. */
export function compileExprIn(src: string, vars: readonly string[]): ((values: ArrayLike<number>) => number) | null {
  try {
    const toks = lex(src, vars);
    if (toks.length === 0) return null;
    return new Parser(toks).parse();
  } catch {
    return null;
  }
}

/** Compiles an expression in x (for `plot`). Returns null if it does not parse. Never throws. */
export function compileExpr(src: string): ((x: number) => number) | null {
  const f = compileExprIn(stripLhs(src), ["x"]);
  if (!f) return null;
  const env = [0];
  return (x) => {
    env[0] = x;
    return f(env);
  };
}

/**
 * Compiles a condition over `vars` for `goal`: comparisons (< > <= >= =, chainable as in
 * "1 < a < 3") joined with "and". `=` allows for rounding. Null if it does not parse.
 */
export function compileCondition(src: string, vars: readonly string[]): ((values: ArrayLike<number>) => boolean) | null {
  const tests: ((values: ArrayLike<number>) => boolean)[] = [];
  for (const part of src.replace(/≤/g, "<=").replace(/≥/g, ">=").split(/\band\b|&&/i)) {
    const ops = part.match(/<=|>=|==|<|>|=/g);
    const sides = part.split(/<=|>=|==|<|>|=/).map((s) => compileExprIn(s, vars));
    if (!ops || sides.some((f) => !f)) return null;
    ops.forEach((op, i) => {
      const l = sides[i]!;
      const r = sides[i + 1]!;
      tests.push((e) => {
        const d = l(e) - r(e);
        const same = Math.abs(d) <= 1e-6 * Math.max(1, Math.abs(r(e)));
        if (op === "<") return d < 0 && !same;
        if (op === ">") return d > 0 && !same;
        if (op === "<=") return d < 0 || same;
        if (op === ">=") return d > 0 || same;
        return same;
      });
    });
  }
  return (e) => tests.every((t) => t(e));
}

/** The expressions a condition compares, for checking the names it uses. */
export function conditionSides(src: string): string[] {
  return src.split(/\band\b|&&|<=|>=|==|[<>=≤≥]/i).filter((s) => s.trim());
}

/** Evaluates a constant expression (`pi`, `-2pi`, `3/4`). Null if invalid or it uses a variable. */
export function evalConst(src: string): number | null {
  const f = compileExprIn(src, []);
  if (!f) return null;
  const v = f([]);
  return Number.isFinite(v) ? v : null;
}

/** The names from `vars` that `src` uses, in `vars` order. Null if `src` does not lex. */
export function exprVars(src: string, vars: readonly string[]): string[] | null {
  try {
    const used = new Set<number>();
    for (const t of lex(src, vars)) if (t.k === "var") used.add(t.i);
    return vars.filter((_, i) => used.has(i));
  } catch {
    return null;
  }
}

/** Names in `src` that are neither in `vars` nor built in (`b` in "a x + b" when only a is known). */
export function unknownNames(src: string, vars: readonly string[]): string[] {
  const out: string[] = [];
  try {
    lex(src, vars, out);
  } catch {
    /* other syntax errors are not about names */
  }
  return [...new Set(out)];
}
