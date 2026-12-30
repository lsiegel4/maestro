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
- Known tags: `board`, `explainer`, `quiz`, `exercise`, `worked`, `teachback`, `choices`, `skills`, `remember`, `mastery`, `verdict`.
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
| point | `point PX PY [#id] [label="..."] [color=]` (math coordinates on current axes) |
| slider | `slider NAME MIN MAX [value=] [step=] [play] [label="..."] [color=]` (interactive, see below) |
| goal | `goal "CONDITION" "what to do"` (interactive, see below) |
| draggable point | `point PX PY #id drag [snap=] [on="EXPR in x"]` (interactive, see below) |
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

**Interactive boards.** Sliders and draggable points define variables that the rest of
the drawing can use, so it updates as the student moves them.

```
<board title="Slope along a curve">
axes 80 60 520 460 -3 3 -1 9 grid
plot "x^2" color=yellow
point 1 1 #P on="x^2" color=pink
plot "2P.x(x - P.x) + P.x^2" color=blue dashed
text 660 160 "slope at P: {2P.x}" size=lg color=pink
</board>
```

- A slider's `NAME` is a lowercase variable (not `x` or a function/constant name).
  Default value is MIN, default step about a hundredth of the range.
- A draggable `#P` gives `P.x` and `P.y`. `on=` keeps it on a curve and implies `drag`.
  Without a `label=` it shows its live coordinates. It needs `axes` first.
- Variables work in `plot` expressions and their `from=`/`to=` (`to=t` draws a curve as
  time runs), in quoted `point` coordinates
  (`point "a" "a^2"`) and inside `{...}` in `text` and point labels. Braces that don't
  use a variable stay literal. Declare before use: a line with an unknown variable is skipped.
- `play` on a slider adds a play button that sweeps it from MIN to MAX, for things that
  change over time (name it `t`). One unit takes a second, but a sweep always takes 3 to 10
  seconds. Nothing plays until the student presses the button.
- `goal "a > 2 and b = 0" "words"` gives the student something to make happen. The condition
  compares expressions over the variables with `< > <= >= =`, joined by `and`. It is checked
  when the student stops moving a control and on every frame of a sweep, which stops on
  success. A board has one goal; a later one replaces it. Its result goes in the note below:
  `...; goal "words" reached in 3 tries`.
- What the student sets goes to the tutor with their next message as a hidden note:
  `[board] On "title", the student set: a = 1.5, b = 0; P = (2, 4)`.

**Photos.** `<board photo="2" title="...">` pins the chat's second photo to the board, and the
commands draw on top of it. Photos are numbered through a chat in the order they were sent.
With each new one the tutor gets a hidden note with its number and size:
`[photo] This is photo 2: on a board it is 750 wide x 1000 tall.` That size is the board's
canvas: the photo's shape with its longer side 1000 (`src/shared/photos.ts`). Marks get a
dark edge and text a slate label so they show on any picture, and `point` needs no axes: it
sits at board units. An unknown number pins the latest photo; with no photos in the chat
it's a plain board.

The tutor can also look up a picture: its one tool, `picture`, takes the title of an English
Wikipedia article and returns that article's main picture (freely licensed ones only). It joins
the chat as the next photo, saved with the tutor's message, and the board shows a link to its
source. Only the title is sent to Wikipedia (`src/server/pictures.ts`).

**Predict first.** Either tag takes `predict="question"` and an optional
`options="A|B|C"` (2-5 choices; without it the student types a free-text guess). The
board panel hides the drawing behind the question until the student commits, then
draws or plays it. The guess is shown under the board ("You predicted: ...") and sent
to the tutor with the student's next message as a hidden note:
`[prediction] Before seeing "title", the student predicted: ...`. The gate only
applies while the board belongs to the latest tutor reply; older boards open normally.

```
<explainer title="Why the ice lattice is roomy" predict="When water freezes, do its molecules pack closer or spread apart?" options="Closer together|Further apart|About the same">
step "..."
</explainer>
```

## `<quiz>`

Body is one JSON object. Graded instantly in the browser where possible.

```
<quiz>
{"questions":[
  {"type":"mcq","q":"Ice floats because it is…","choices":["heavier","less dense","colder"],"answer":1,"explain":"Floating compares density, not weight."},
  {"type":"multi","q":"Which are true?","choices":["A","B","C"],"answer":[0,2]},
  {"type":"cloze","q":"Ice is less ___ than liquid water.","answers":[["dense"]]},
  {"type":"order","q":"Order the steps of freezing","items":["cooling","bonds lock","lattice forms"]},
  {"type":"short","q":"Explain why lakes freeze top-down.","rubric":"mentions density max at 4°C"},
  {"type":"expr","q":"Expand $2(x+1)$","answer":"2x+2","vars":["x"]}
]}
</quiz>
```

- `mcq`: `answer` is the index. `multi`: array of indices. `cloze`: one `___` per
  blank, `answers[i]` lists accepted answers for blank i (case/space-insensitive).
  `order`: `items` are given in the correct order; the UI shuffles them.
  `short`: free text, graded by the tutor using `rubric` (never shown to the student).
  `expr`: typed math graded by value (`src/web/blocks/equiv.ts`): `answer` is a string or
  array, `vars` optional (default: the letters in the answer). `2(x+1)` matches `2x+2`,
  so ask for a value, not a form. No answer key: sent to the tutor to judge.
- `explain` is shown only after the student gets it right or misses twice.
- Instead of a single Check button, mcq/multi/cloze/expr answers are submitted with a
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

## `<worked>`

A worked example the student steps through, with steps faded for them to do. Body is
one JSON object.

```
<worked title="Solving a two-step equation">
{"problem":"Solve $2x + 3 = 11$.",
 "steps":[
  {"text":"Subtract 3 from both sides.","math":"2x = 8"},
  {"text":"Divide both sides by 2.","prompt":"x =","answer":"4"},
  {"math":"x = 4","fade":"text"}
 ]}
</worked>
```

- Fully worked step: `text` (Markdown) and `math` (TeX, display math).
- Faded result: has `answer` (string, number or array; graded by value like `expr`),
  optional `prompt` (TeX before the input) and `vars`. Two misses offer "Show this step".
- Faded move: `"fade":"text"`. The `math` is shown and the student writes the move.
- The intended use is backward fading: a fully worked example, then the same kind of
  problem with the last step faded, then more, until the student solves one alone.
- A block with faded steps sends `[worked result] "title": N of M faded steps done by
  the student` with each faded step's attempts (see `formatWorkedResult` in
  `src/web/blocks/format.ts`). A fully worked one sends nothing.

## `<teachback>`

Teach it back: a classmate is stuck and the student explains the idea to them. Body is
one JSON object (a plain-text body is taken as the prompt).

```
<teachback to="Sam" title="Why ice floats">
{"prompt":"Ice floats because it's lighter than water, right? But a big iceberg is heavy... so why doesn't it sink?","points":["floating depends on density, not weight","ice is less dense than water","the hydrogen-bonded lattice is open"]}
</teachback>
```

- `to` is the classmate's first name (default "a classmate"); `prompt` is their
  confusion in their own voice; `points` are what a complete explanation covers and are
  never shown to the student.
- The student needs at least 8 words to send. The result goes back as
  `[teachback] The student explained "title" to Sam.` with the classmate's prompt, the
  explanation and the points (see `formatTeachBackResult` in `src/web/blocks/teachback.ts`).
  The tutor answers as the classmate with one naive follow-up at the biggest gap, or
  confirms and adds a `<remember>` card once every point is covered.

## `<mastery>` and `<verdict>`

The final check on a topic. The tutor offers it when every subskill is at 4 or 5, or the
student asks for it from the skill map.

```
<mastery topic="Quadratic equations">
{"questions":[{"skill":"Factoring","kind":"Solve it from scratch","q":"Solve $x^2-5x+6=0$ by factoring.","rubric":"x = 2 and x = 3"}]}
</mastery>
```

- Questions show one at a time, typed answers only, no feedback. The message box and the board
  are hidden meanwhile. Stopping early sends nothing.
- All answers go back together as `[mastery check] topic` (`formatAnswers` in
  `src/shared/mastery.ts`). `retry` marks a second try at a small slip: `[mastery check, second try]`.
- The tutor marks every skill asked about, `Skill = pass (note)` or `Skill = miss (note)`:

```
<verdict topic="Quadratic equations">
Factoring = pass (solved one from scratch)
Square roots of both sides = miss (Sam's work has a gap you didn't spot)
</verdict>
```

- The app decides whether the topic is mastered (`selectVerdicts`): the verdict must follow
  submitted answers, pass everything and cover every skill asked about, or on a recheck everything
  missed last time. The topic is then marked mastered. Its cards stay in review, so the ideas don't fade.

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
3 can do with help, 4 independent, 5 can teach it). One `Name = level` per line,
optionally followed by a note in parentheses about a mistake that keeps coming back.
Later blocks update a line by name (level and note: a line without a note clears it);
a `topic` attribute names the map. Notes are for the tutor and aren't shown in the map.

```
<skills topic="Buoyancy">
Density = 2 (mixes up density and weight)
Hydrogen bonding = 1
Archimedes' principle = 0
</skills>
```

The first message of a new chat carries a hidden `[history]` note built from earlier
chats (src/server/history.ts): per topic, the latest levels and notes, plus review cards
the student forgot or missed at their latest review. At most 6 topics, most recent first,
about 1500 characters. Deleting a chat removes it from the history.

## Student files

Students can attach photos and PDFs (attach menu, paste, or drag and drop) and share
code folders from their computer (attach menu).

- **Photos** are shrunk in the browser (at most 1568 px on the long side, JPEG) and sent
  with the message as images, up to 4 per message.
- **PDFs** (up to 50 pages) are read in the browser with PDF.js. Each page's text and a
  JPEG of the page are uploaded (`material.page`) and stored in that chat's folder,
  `~/.maestro/materials/<chat id>/<file>/page-01.txt` and `page-01.jpg`. The message
  carries a hidden note:
  `[material] The student added notes.pdf (20 pages). Its pages are in …/notes/: …`
- **Code folders** are chosen in the system's folder window (macOS: `osascript`
  `choose folder`; Windows: PowerShell's `FolderBrowserDialog`) or typed as a path (the
  only way on Linux for now). The server checks each folder (`checkFolder`): not a whole
  drive, the home folder or a folder above it, a private settings folder (`~/.ssh`,
  `~/.config`, `~/Library`…) or Maestro's own folder. A chat's folders are listed in
  `folders.json` in its materials folder, and the message carries a hidden note:
  `[folder] The student shared their folder "app" at /Users/…/app/. …`
- Only a chat with a PDF or a folder gets file tools (`Read`, `Grep`, `Glob`), confined
  to its own materials folder and its shared folders (`--restricted --add-dir <folders…>
  --permission-prompts none`), read-only. Deny rules (`SECRET_FILES`: `.env`, keys,
  `.git/`, `.ssh/`…) hide private files from all three tools. The tutor searches the
  text and opens only the pages or files it needs, so nothing rides along in every turn.
  Tools and folders are fixed when Claude Code starts, so the first PDF or folder in a
  chat restarts its process (resuming the conversation). While it reads, the student
  sees "Reading notes.pdf, page 4" or "Reading app/src/main.js".
- Deleting a chat deletes its materials folder and forgets its shared folders (the
  folders themselves are never touched).

## `<remember>`

Recall cards for spaced review, as `Q:` / `A:` line pairs (a line without a prefix
continues the field above). The tutor adds one right after the student works out a
key idea; the answer is the student's own conclusion. The transcript shows only
"Saved for review" with the question. Cards are stored locally (SQLite), scheduled
with FSRS (day-level intervals) and outlive their chat. A question repeated in the
same chat is not added twice.

The student never sees the same card twice. When ideas are due, the start screen
offers three at a time, and a separate review tutor (src/server/review-prompt.ts,
its own Claude Code process with no tools) writes a new situation for each, steering
clear of the ones it used before. The student types an answer, the tutor judges it,
and there is one nudge if it isn't right yet. The app sets the schedule: right first
time counts as Good, after a nudge as Hard, and a miss or "I don't remember" as Again.
Situations and the student's own words are kept in the `reviews` table. Practice on
the Cards screen works the same way without moving the schedule.

Look-backs (src/server/look-back.ts) are the one time a question repeats: 7, 30 and 90
days after an idea's first review, the student gets that first question again and then
sees both answers side by side. At most one a day, in the last spot of a sitting, starting
with ideas that weren't right the first time. It moves the schedule like any review.

```
<remember topic="Buoyancy">
Q: Why does ice float on water?
A: Ice is less dense than liquid water, so it displaces its own weight before fully sinking.
</remember>
```
