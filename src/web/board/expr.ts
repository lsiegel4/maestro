// Small, safe math expression compiler for `plot` (recursive descent, no eval).
// Supports + - * / ^, unary minus, implicit multiplication (2x, 2(x+1), (x+1)(x-1), 2pi x),
// |x|, functions and the constants pi, e, tau. The only variable is x.

type Fn = (x: number) => number;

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

// Longest names first so `asin` wins over `sin`, `exp` over `e`.
const NAMES = [...Object.keys(FUNCS), ...Object.keys(CONSTS), "x"].sort((a, b) => b.length - a.length);

type Tok =
  | { k: "num"; v: number }
  | { k: "fn"; v: string }
  | { k: "const"; v: number }
  | { k: "x" }
  | { k: "op"; v: string };

class ExprError extends Error {}

function lex(src: string): Tok[] {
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
      if (!m) throw new ExprError("bad number");
      // Do not swallow `e` as an exponent when it is really Euler's number (`2e` or `2ex`).
      let text = m[0];
      if (m[2] === undefined || !/^e[-+]?\d/.test(m[2])) text = m[1]!;
      out.push({ k: "num", v: Number(text) });
      i += text.length;
      continue;
    }
    if (/[a-z]/.test(c)) {
      let j = i;
      while (j < s.length && /[a-z0-9_]/.test(s[j]!)) j++;
      const word = s.slice(i, j);
      // Split a run of letters into known names: `pix` -> pi x, `xsin` -> x sin.
      let pos = 0;
      while (pos < word.length) {
        const rest = word.slice(pos);
        const name = NAMES.find((n) => rest.startsWith(n));
        if (!name) {
          // Trailing digits after a name (`x2`) multiply: treat as a number.
          const d = /^\d+(\.\d+)?/.exec(rest);
          if (d) {
            out.push({ k: "num", v: Number(d[0]) });
            pos += d[0].length;
            continue;
          }
          throw new ExprError(`unknown name ${rest}`);
        }
        if (name === "x") out.push({ k: "x" });
        else if (name in CONSTS) out.push({ k: "const", v: CONSTS[name]! });
        else out.push({ k: "fn", v: name });
        pos += name.length;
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
        left = (x) => l(x) + r(x);
      } else if (this.isOp("-")) {
        this.i++;
        const l = left;
        const r = this.term();
        left = (x) => l(x) - r(x);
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
        left = (x) => l(x) * r(x);
      } else if (this.isOp("/")) {
        this.i++;
        const l = left;
        const r = this.unary();
        left = (x) => l(x) / r(x);
      } else if (this.startsFactor()) {
        const l = left;
        const r = this.power();
        left = (x) => l(x) * r(x);
      } else return left;
    }
  }

  unary(): Fn {
    if (this.isOp("-")) {
      this.i++;
      const f = this.unary();
      return (x) => -f(x);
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
      return (x) => Math.pow(base(x), exp(x));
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
      case "x":
        return (x) => x;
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
            return (x) => Math.pow(fn(a(x)), exp(x));
          }
        } else {
          arg = this.power();
          // Allow `sin 2x`: absorb a directly following implicit factor.
          while (this.peek()?.k === "x" || this.peek()?.k === "const") {
            const l = arg;
            const r = this.power();
            arg = (x) => l(x) * r(x);
          }
        }
        const a = arg;
        return (x) => fn(a(x));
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
          return (x) => Math.abs(inner(x));
        }
        throw new ExprError(`unexpected ${t.v}`);
      }
    }
  }
}

/** Strips `y =` / `f(x) =` prefixes that models sometimes include. */
function stripLhs(src: string): string {
  return src.replace(/^\s*(y|f\s*\(\s*x\s*\)|[a-z]\s*\(\s*x\s*\))\s*=/i, "");
}

/** Compiles an expression in x. Returns null if it does not parse. Never throws. */
export function compileExpr(src: string): ((x: number) => number) | null {
  try {
    const toks = lex(stripLhs(src));
    if (toks.length === 0) return null;
    return new Parser(toks).parse();
  } catch {
    return null;
  }
}

/** Evaluates a constant expression (`pi`, `-2pi`, `3/4`). Null if invalid or it uses x. */
export function evalConst(src: string): number | null {
  try {
    const toks = lex(src);
    if (toks.length === 0 || toks.some((t) => t.k === "x")) return null;
    const v = new Parser(toks).parse()(0);
    return Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}
