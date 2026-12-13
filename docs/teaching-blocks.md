# Teaching blocks

The tutor does not call tools. It writes **teaching blocks** inline in its streamed
reply, and the UI renders them live as tokens arrive. This costs no extra model
round trip and works the same for every provider (Claude Code, Codex, raw API).

This file is the contract between three parties: the tutor prompt
(`src/server/tutor-prompt.ts`), the stream segmenter (`src/shared/blocks.ts`), and the
renderers (`src/web/board`, `src/web/blocks`). Change all three together.

## Framing rules

- A block opens with a line that is exactly `<tag attr="value" ...>` and closes with
  a line that is exactly `</tag>`. Leading/trailing whitespace on those lines is ignored.
- Known tags: `board`, `explainer`, `quiz`, `exercise`, `choices`, `skills`, `remember`.
  Anything else is plain text.
- Text outside blocks is light Markdown: paragraphs, `**bold**`, `*italic*`,
  `` `code` ``, fenced code blocks, `-` lists, inline math `$...$`, display math `$$...$$`.
- A block that never closes (stream cut off) is rendered with whatever arrived.

## `<board>` and `<explainer>`: the chalkboard

```
<board title="Forces on a resting block">
rect 400 300 200 100 #block label="block"
arrow 500 300 500 160 color=blue label="normal force N"
arrow 500 400 500 540 color=pink label="weight mg"
text 760 120 "What balances what?" size=lg color=yellow
</board>
```

- Canvas is **1000 × 600** logical units, origin top-left, y grows downward.
- One command per line. Each line renders (with a short draw-on animation) as soon as
  the line is complete, so the board fills in while the tutor is still talking.
- Tokens: numbers, `"double quoted strings"`, `key=value` options (value may be
  quoted), bare flags (`dashed`, `fill`, `smooth`, `closed`, `both`, `grid`,
  `directed`), and an optional `#id` used to refer to the element later.
- Colors (chalk palette): `white` (default), `yellow`, `pink`, `blue`, `green`,
  `orange`, `dim`.
- Sizes for text/eq: `sm`, `md` (default), `lg`, `xl`.
- Unknown commands or malformed lines are skipped silently (never crash the board).

| Command | Syntax |
|---|---|
| text | `text X Y "words" [size=] [align=start\|middle\|end] [color=]` |
| eq | `eq X Y "LaTeX" [size=] [color=]` (KaTeX) |
| line | `line X1 Y1 X2 Y2 [color=] [dashed]` |
| arrow | `arrow X1 Y1 X2 Y2 [label="..."] [color=] [dashed] [both]` |
| rect | `rect X Y W H [label="..."] [color=] [fill]` |
| circle | `circle CX CY R [label="..."] [color=] [fill]` |
| dot | `dot X Y [label="..."] [color=]` |
| path | `path X1 Y1 X2 Y2 X3 Y3 ... [color=] [smooth] [closed] [dashed]` |
| node | `node X Y "label" #id [color=]` (box sized to its label, centered on X Y) |
| edge | `edge #from #to [label="..."] [directed] [dashed] [color=]` (border to border) |
| table | `table X Y "h1\|h2\|h3" "a\|b\|c" ...` (first row is the header) |
| axes | `axes X Y W H XMIN XMAX YMIN YMAX [xlabel="x"] [ylabel="y"] [grid]` (becomes the current plot frame) |
| plot | `plot "EXPR in x" [color=] [from=A] [to=B]` (on current axes; `sin cos tan exp ln log sqrt abs pi e ^`) |
| point | `point PX PY [label="..."] [color=]` (math coordinates on current axes) |
| highlight | `highlight #id [color=]` (pulse an element to draw attention) |
| erase | `erase #id` (fade it out) |
| move | `move #id DX DY` (animated translate, mostly for explainers) |
| clear | `clear` (wipe the board) |
| step | `step "caption"` (explainer only: starts a new step with a spoken-style caption) |
| wait | `wait SECONDS` (explainer only: pause playback) |

`<board extend>` adds to the most recent board instead of starting a fresh one, so a
diagram can grow over several turns.

`<explainer title="...">` is an animated walkthrough ("video"): the same commands,
grouped by `step` lines. The player starts as soon as the first step has streamed,
shows the caption under the board, and has play/pause, replay and step scrubbing.

## `<quiz>`

Body is one JSON object. Graded instantly in the browser where possible.

```
<quiz>
{"questions":[
  {"type":"mcq","q":"Ice floats because it is…","choices":["heavier","less dense","colder"],"answer":1,"explain":"Floating compares density, not weight."},
  {"type":"multi","q":"Which are true?","choices":["A","B","C"],"answer":[0,2]},
  {"type":"cloze","q":"Ice is less ___ than liquid water.","answers":[["dense"]]},
  {"type":"order","q":"Order the steps of freezing","items":["cooling","bonds lock","lattice forms"]},
  {"type":"short","q":"Explain why lakes freeze top-down.","rubric":"mentions density max at 4°C"}
]}
</quiz>
```

- `mcq`: `answer` is the index. `multi`: array of indices. `cloze`: one `___` per
  blank, `answers[i]` lists accepted answers for blank i (case/space-insensitive).
  `order`: `items` are given in the correct order; the UI shuffles them.
  `short`: free text, graded by the tutor using `rubric` (never shown to the student).
- `explain` is shown only after the student gets it right or misses twice.
- Instead of a single Check button, mcq/multi/cloze answers are submitted with a
  confidence tap: "Guess", "Think so" or "Sure". Each attempt in the result carries
  `(guess)`, `(think)` or `(sure)`; confident errors are the most useful signal.
- When the student submits, the UI sends a compact result message back to the tutor
  (see `formatQuizResult` in `src/web/blocks/format.ts`), and the tutor follows up Socratically.

## `<exercise>`

Body is one JSON object.

```
<exercise lang="python" title="Sum of squares">
{"prompt":"Write `sum_squares(n)` returning 1² + … + n².","starter":"def sum_squares(n):\n    pass\n","tests":[{"call":"sum_squares(3)","expect":14}],"hint":"What does range(1, n+1) give you?"}
</exercise>
```

- `lang`: `js`, `python` or `text`. Code runs in the browser (JS in a Web Worker,
  Python in Pyodide loaded on first use) with a timeout, inside a sandboxed iframe with
  an opaque origin: it can't reach the app, its storage or the local server. `text` exercises (math work,
  writing, translation) are a text area sent to the tutor.
- `tests` compare `call` evaluated in the student's code against `expect` (deep equal).
- Results go back to the tutor as a compact message, including the student's code.

## `<choices>`

Quick replies, one per line. Tapping one sends it as the student's message.

```
<choices>
It gets denser
It gets less dense
No change
</choices>
```

## `<skills>`

The learner's skill map, levels 0–5 (0 unaware, 1 heard of it, 2 can follow,
3 can do with help, 4 independent, 5 can teach it). One `Name = level` per line.
Later blocks update levels by name; a `topic` attribute names the map.

```
<skills topic="Buoyancy">
Density = 2
Hydrogen bonding = 1
Archimedes' principle = 0
</skills>
```

## `<remember>`

Recall cards for spaced review, as `Q:` / `A:` line pairs (a line without a prefix
continues the field above). The tutor adds one right after the student works out a
key idea; the answer is the student's own conclusion. The transcript shows only
"Saved for review" with the question. Cards are stored locally (SQLite), scheduled
with FSRS (day-level intervals), offered on the start screen as a short warm-up,
and deleted with their chat. A question repeated in the same chat is not added twice.

```
<remember topic="Buoyancy">
Q: Why does ice float on water?
A: Ice is less dense than liquid water, so it displaces its own weight before fully sinking.
</remember>
```
