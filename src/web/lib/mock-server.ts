// Dev-only fake server for exercising the UI without the real one. Open the page with:
//   ?mock             ready, with two old chats
//   ?mock=login       Claude Code installed but not logged in ("Check again" fixes it)
//   ?mock=install     Claude Code not installed
//   ?mock=error       replies fail halfway
// Only loaded via dynamic import behind import.meta.env.DEV (see main.tsx).

import type { ChatMessage, ClientMsg, ProviderStatus, ServerMsg, SessionSummary } from "../../shared/protocol";
import { MODEL_OPTIONS } from "../../shared/protocol";
import { topicKey, type CardGroup, type ReviewCard, type Situation } from "../../shared/review";
import type { WaitState } from "../../shared/waiting";
import { setSocketFactory, type SocketLike } from "./socket";

const REPLIES = [
  `Before ice, let's pin down what makes *anything* float. Here is a block resting in water.
<board title="Forces on a floating block">
line 100 300 900 300 color=blue dashed
rect 400 220 200 120 #block label="block"
arrow 500 220 500 90 color=green label="buoyant force"
arrow 500 340 500 480 color=pink label="weight"
text 780 120 "What balances what?" size=lg color=yellow
</board>
A quick check on what you already know:
<quiz>
{"questions":[{"type":"mcq","q":"An object floats in water when it is…","choices":["lighter than water","less dense than water","smaller than the container"],"answer":1,"explain":"Floating compares density: mass per volume."},{"type":"cloze","q":"Density is mass divided by ___.","answers":[["volume"]]}]}
</quiz>
<skills topic="Why ice floats">
Density = 2
Buoyancy = 1
Hydrogen bonding = 0
States of matter = 2
</skills>
When water freezes in an ice tray, does it take up **more** or **less** space than it did as liquid?
<choices>
More space
Less space
The same
</choices>`,
  `Think of a glass bottle of water left in the freezer. What happens to the bottle?

Density is $\\rho = \\frac{m}{V}$. Freezing keeps the mass $m$ the same:
$$\\rho_{ice} = \\frac{m}{V_{ice}}, \\quad V_{ice} > V_{water}$$
<board extend>
text 200 540 "ice: same m, bigger V" color=green
</board>
<skills>
Density = 3
</skills>
So if $V$ grows and $m$ stays put, what happens to $\\rho$?
<choices>
It goes up
It goes down
</choices>`,
  `Right, $\\rho$ goes down, so ice is less dense than the water around it. Let's make that concrete in code.
<exercise lang="python" title="Density check">
{"prompt":"Write \`density(m, v)\` that returns mass divided by volume.","starter":"def density(m, v):\\n    pass\\n","tests":[{"call":"density(10, 2)","expect":5}],"hint":"It's one division."}
</exercise>
Here is why the ice lattice is roomy:
<explainer title="Why the ice lattice is roomy" predict="When water freezes, do its molecules pack closer or spread apart?" options="Closer together|Further apart|About the same">
step "In liquid water, molecules tumble close together."
dot 300 300
dot 330 310
dot 310 340
step "As water freezes, hydrogen bonds lock molecules into a hexagon."
path 500 200 580 250 580 350 500 400 420 350 420 250 closed color=blue
step "The hexagons leave open space, so the same mass fills more volume."
text 500 300 "space" color=yellow
</explainer>
Which part of the molecule do you think makes those bonds?`,
  `You've got the whole chain now. Let's check it holds up: explain it to someone who has it backwards.
<teachback to="Sam" title="Why ice floats">
{"prompt":"Ice floats because it’s lighter than water, right? But a big iceberg is heavy... so why doesn’t it sink?","points":["floating depends on density (mass per volume), not weight","water expands when it freezes, so ice is less dense","the iceberg displaces water weighing as much as it does"]}
</teachback>`,
  `Let's put numbers on it. Step through this one; a couple of steps are yours.
<worked title="Does the block float?">
{"problem":"A block has mass 600 g and volume 800 cm³. Does it float in water (1 g/cm³)?","steps":[{"text":"Density is mass over volume.","math":"\\\\rho = \\\\frac{600}{800}"},{"text":"Do the division.","prompt":"\\\\rho =","answer":"0.75"},{"math":"0.75 < 1 \\\\text{, so it floats}","fade":"text"}]}
</worked>`,
  `Now one without the steps.
<quiz>
{"questions":[{"type":"expr","q":"Ice is 0.92 g/cm³. How many cm³ does 46 g of ice fill?","answer":"50"},{"type":"expr","q":"A block of mass 300 g has volume $x$ cm³. Write its density.","answer":"300/x","vars":["x"],"explain":"Density is mass over volume."}]}
</quiz>`,
  `Last one: play with the curve. Move $a$ and drag P, then tell me where the slope is zero.
<board title="Slope along a curve">
slider a 0.5 2 value=1 step=0.1 label="steepness a"
axes 80 60 520 460 -3 3 -1 9 grid
plot "a x^2" color=yellow
point 1 1 #P on="a x^2" color=pink
plot "2a P.x (x - P.x) + a P.x^2" color=blue dashed
text 660 160 "slope at P: {2a P.x}" size=lg color=pink
</board>`,
];

const SITUATIONS: Record<string, Situation> = {
  k1: { text: "Four friends are planning a trip. Each has said, \u201cI\u2019ll confirm once the friend I\u2019m watching confirms,\u201d as drawn. All four keep their word. A month later, what has happened to the trip, and why?", board: 'text 250 130 "Hui Min" size=lg align=middle\ntext 750 130 "Tariq" size=lg align=middle\ntext 750 490 "Sofia" size=lg align=middle\ntext 250 490 "Kofi" size=lg align=middle\narrow 360 120 650 120 label="watches"\narrow 750 180 750 430\narrow 650 480 360 480\narrow 250 430 250 180' },
  k2: { text: "Your friend runs `dive(2)` and expects it to stop after three lines. What happens instead, and why?", code: 'def dive(n):\n    if n == 0:\n        return\n    print("in", n)\n    dive(n)' },
  k3: { text: "Lucía tells you: \u201cEvery summer we ___ (ir) to my grandmother\u2019s house.\u201d Your classmate writes *fuimos*. What do you tell them, and why?" },
};

const now = Date.now();
const MIN = 60_000;

function provider(mode: string, fixed: boolean): ProviderStatus {
  const base = { id: "claude-code" as const, label: "Claude Code", models: MODEL_OPTIONS };
  if (fixed || (mode !== "login" && mode !== "install")) return { ...base, installed: true, loggedIn: true, version: "2.4.1", plan: "pro" };
  if (mode === "install")
    return { ...base, installed: false, loggedIn: false, problem: "Install Claude Code:\n`npm install -g @anthropic-ai/claude-code`\nThen run `claude` once and log in." };
  return { ...base, installed: true, loggedIn: false, version: "2.4.1", problem: "Or sign in from a terminal: run `claude auth login`, then press Check again." };
}

const MOCK_AFTER = "Claude says only the newest link works and it expires after an hour. That’s the rule you described.";
/** Smaller steps, then an everyday case. */
const MOCK_REPLIES = [
  "The newest one works, yes. Say someone else gets into their old email. What does the first link let that person do?",
  "Take just that person, with the first link in front of them. What happens when they click it?",
  "Leave the shop for a moment. You lose your house key and have a new lock put in. Why change the lock, and not only cut a new key?",
];

class MockSocket implements SocketLike {
  readyState = 0;
  onopen: SocketLike["onopen"] = null;
  onclose: SocketLike["onclose"] = null;
  onerror: SocketLike["onerror"] = null;
  onmessage: SocketLike["onmessage"] = null;

  private sessions: SessionSummary[] = [
    { id: "old1", title: "How recursion works", provider: "claude-code", model: "sonnet", effort: "off", createdAt: now - 3 * 60 * MIN, updatedAt: now - 2 * 60 * MIN },
    { id: "old2", title: "Spanish preterite vs. imperfect", provider: "claude-code", model: "haiku", effort: "off", createdAt: now - 30 * 60 * MIN, updatedAt: now - 26 * 60 * MIN },
  ];
  private messages: Record<string, ChatMessage[]> = {
    old1: [
      { id: "o1u", sessionId: "old1", role: "user", text: "How recursion works", status: "done", createdAt: now - 3 * 60 * MIN },
      { id: "o1t", sessionId: "old1", role: "tutor", text: "Suppose `count(n)` prints n, then calls `count(n - 1)`. What does `count(3)` print, and when does it stop?", status: "done", createdAt: now - 3 * 60 * MIN },
    ],
    old2: [],
  };
  private replyIndex: Record<string, number> = {};
  private stream: { sessionId: string; messageId: string; timer: ReturnType<typeof setTimeout> } | null = null;
  private picking: { timer: ReturnType<typeof setTimeout>; requestId: string } | null = null;
  private fixed = false;
  private seq = 0;
  private cards: ReviewCard[] = [
    { id: "k1", topic: "How recursion works", front: "What stops a recursive function from calling itself forever?", back: "A base case: an input it answers directly, without another call." },
    { id: "k2", topic: "How recursion works", front: "What must each recursive call do to its input?", back: "Move it closer to the base case, or it never gets there." },
    { id: "k3", topic: "Spanish preterite vs. imperfect", front: "“Cuando era niño, ___ (jugar) al fútbol.” Which tense, and why?", back: "Imperfect (jugaba): a habit in the past, with no clear start or end." },
  ];
  private tried = new Set<string>();
  private wait: WaitState = { connected: false, connecting: false, projects: [] };
  private setWait(patch: Partial<WaitState>, after = 0): void {
    setTimeout(() => {
      this.wait = { ...this.wait, ...patch };
      this.emit({ t: "wait.state", wait: this.wait });
    }, after);
  }
  private deck = { cards: [] as ReviewCard[], paused: [] as string[], mastered: {} as Record<string, number>, groups: [] as CardGroup[] };
  private cardsList(): ServerMsg {
    if (!this.deck.cards.length) this.deck.cards = this.cards.slice();
    const due = Date.now();
    return { t: "cards.list", cards: this.deck.cards.map((c) => ({ ...c, due, forgot: c.id === "k2" })), paused: this.deck.paused, mastered: this.deck.mastered, groups: this.deck.groups };
  }
  private reviewStatus(): ServerMsg {
    return { t: "review.status", due: this.cards.length, total: 3, nextDue: this.cards.length ? null : Date.now() + 86_400_000, lookBack: this.cards.some((c) => c.id === "k3") };
  }

  constructor(private mode: string) {
    setTimeout(() => {
      this.readyState = 1;
      this.onopen?.({});
    }, 60);
  }

  send(data: string): void {
    const msg = JSON.parse(data) as ClientMsg;
    setTimeout(() => this.handle(msg), 10);
  }

  close(): void {
    this.readyState = 3;
    this.onclose?.({});
  }

  private emit(msg: ServerMsg): void {
    if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(msg) });
  }

  private handle(msg: ClientMsg): void {
    switch (msg.t) {
      case "hello":
        this.emit({ t: "providers", providers: [provider(this.mode, this.fixed)] });
        this.emit({ t: "sessions", sessions: this.sessions });
        this.emit(this.reviewStatus());
        return;
      case "review.check":
        return this.emit(this.reviewStatus());
      case "review.start":
        return this.emit({ t: "review.cards", cards: this.cards.slice() });
      case "review.prepare":
        msg.cardIds.forEach((cardId, i) => {
          this.tried.delete(cardId);
          // The Spanish one is a look-back at an answer from a month ago.
          const lookBack = cardId === "k3" && !msg.practice ? { day: 30, at: now - 30 * 86_400_000 } : undefined;
          setTimeout(() => this.emit({ t: "review.situation", cardId, situation: SITUATIONS[cardId] ?? SITUATIONS.k1!, lookBack }), 900 * (i + 1));
        });
        return;
      case "review.answer": {
        // The mock takes any answer of six words or more.
        const { cardId } = msg;
        const got = msg.text.trim().split(/\s+/).length >= 6;
        const again = this.tried.has(cardId);
        this.tried.add(cardId);
        setTimeout(() => {
          if (!got && !again) return this.emit({ t: "review.nudge", cardId, say: "Follow one step at a time: what is still waiting when the last one starts?" });
          if (!msg.practice) this.cards = this.cards.filter((c) => c.id !== cardId);
          const outcome = !got ? "missed" : again ? "nudged" : "got";
          const say = got ? "You saw that nothing ever comes back to the first one." : "Your answer leaves open what the first one is waiting for.";
          const then = cardId === "k3" && !msg.practice ? { answer: "fuimos sounds right to me? it already happened", got: false } : undefined;
          this.emit({ t: "review.result", cardId, outcome, say, then, due: msg.practice ? undefined : Date.now() + (got && !again ? 5 : 2) * 86_400_000 });
          this.emit(this.reviewStatus());
        }, 1200);
        return;
      }
      case "review.talk": {
        const { cardId, text } = msg;
        const got = (text ?? "").trim().split(/\s+/).length >= 6;
        const say = got ? "You saw that nothing ever comes back to the first one." : text === undefined ? "You had the first one waiting, and that holds. What exactly is it waiting for?" : "Set this aside for a moment. You ask a friend, who asks a friend, and so on, and nobody ever knows. What do you hear back?";
        setTimeout(() => this.emit({ t: "review.reply", cardId, say, got }), 1200);
        return;
      }
      case "review.end":
        return;
      case "wait.open":
        return this.setWait({});
      case "wait.connect":
        // Connecting is followed by a task in a new project; saying yes to it brings a question.
        this.setWait({ connecting: true });
        return this.setWait({ connected: msg.on, connecting: false, ask: msg.on ? { path: "/Users/you/code/shop-app", name: "shop-app", on: false } : undefined, question: undefined, working: undefined }, 900);
      case "wait.project": {
        const project = { path: msg.path, name: "shop-app", on: msg.on };
        this.setWait({ projects: [project], ask: undefined, question: undefined, working: msg.on ? { project, phase: "writing" } : undefined });
        if (!msg.on) return;
        const text = "A customer asks for a password reset link. It’s slow, so they ask again, and now both emails arrive. Which link should still work, and why?";
        this.setWait({ working: undefined, question: { id: "w1", project: "shop-app", text, turns: [], done: false } }, 2000);
        setTimeout(() => {
          const q = this.wait.question;
          if (q) this.setWait({ question: { ...q, done: true, after: q.result && MOCK_AFTER } });
        }, 14_000);
        return;
      }
      case "wait.answer": {
        const q = this.wait.question!;
        this.setWait({ question: { ...q, sent: msg.text } });
        setTimeout(() => {
          const now = this.wait.question!;
          const got = msg.text.trim().split(/\s+/).length >= 6;
          if (now.result) return;
          const reply = got ? "You saw that every link left working is a spare key." : MOCK_REPLIES[Math.min(now.turns.length, MOCK_REPLIES.length - 1)]!;
          const next = { ...now, sent: undefined, turns: [...now.turns, { said: msg.text, reply }] };
          if (!got) return this.setWait({ question: next });
          const result = { outcome: now.turns.length ? ("nudged" as const) : ("got" as const), idea: "When you replace a key, stop the old one from working.", kept: false };
          this.setWait({ question: { ...next, result, after: now.done ? MOCK_AFTER : undefined } });
        }, 1200);
        return;
      }
      case "wait.keep": {
        const q = this.wait.question!;
        return this.setWait({ question: { ...q, result: { ...q.result!, kept: true } } });
      }
      case "wait.stop": {
        const q = this.wait.question!;
        return this.setWait({ question: { ...q, sent: undefined, result: { outcome: "stopped", kept: false }, after: q.done ? MOCK_AFTER : undefined } });
      }
      case "wait.skip":
        return this.setWait({ question: undefined });
      case "wait.hold":
        return;
      case "cards.list":
        return this.emit(this.cardsList());
      case "card.edit":
        this.deck.cards = this.deck.cards.map((c) => (c.id === msg.cardId ? { ...c, front: msg.front, back: msg.back } : c));
        return this.emit(this.cardsList());
      case "card.delete":
        this.deck.cards = this.deck.cards.filter((c) => c.id !== msg.cardId);
        return this.emit(this.cardsList());
      case "topic.pause": {
        const key = topicKey(msg.topic);
        this.deck.paused = msg.paused ? [...this.deck.paused, key] : this.deck.paused.filter((k) => k !== key);
        return this.emit(this.cardsList());
      }
      case "group.save":
        this.deck.groups = [...this.deck.groups, { id: `g${++this.seq}`, name: msg.name, topics: msg.topics }];
        return this.emit(this.cardsList());
      case "group.delete":
        this.deck.groups = this.deck.groups.filter((g) => g.id !== msg.groupId);
        return this.emit(this.cardsList());
      case "provider.login":
        // Pretend the browser sign-in takes a couple of seconds.
        this.emit({ t: "providers", providers: [{ ...provider(this.mode, false), signingIn: true, signInUrl: "https://claude.ai/" }] });
        setTimeout(() => {
          this.fixed = true;
          this.emit({ t: "providers", providers: [provider(this.mode, true)] });
        }, 2500);
        return;
      case "providers.refresh":
        setTimeout(() => {
          this.fixed = true;
          this.emit({ t: "providers", providers: [provider(this.mode, true)] });
        }, 700);
        return;
      case "session.create": {
        const id = `s${++this.seq}`;
        const title = (msg.firstMessage ?? "New chat").slice(0, 60);
        const s: SessionSummary = { id, title, provider: "claude-code", model: msg.model ?? "sonnet", effort: msg.effort ?? "off", createdAt: Date.now(), updatedAt: Date.now() };
        this.sessions.unshift(s);
        this.messages[id] = [];
        this.emit({ t: "session.created", session: s, requestId: msg.requestId });
        this.emit({ t: "sessions", sessions: this.sessions });
        if (msg.firstMessage || msg.firstMeta) this.userTurn(id, msg.firstMessage ?? "", msg.firstMeta);
        return;
      }
      case "session.open": {
        const s = this.sessions.find((x) => x.id === msg.sessionId);
        if (!s) return this.emit({ t: "error", message: "That chat no longer exists.", sessionId: msg.sessionId });
        this.emit({ t: "session.state", session: s, messages: this.messages[s.id] ?? [] });
        return;
      }
      case "session.update": {
        const s = this.sessions.find((x) => x.id === msg.sessionId);
        if (!s) return;
        Object.assign(s, { model: msg.model ?? s.model, effort: msg.effort ?? s.effort, title: msg.title ?? s.title });
        this.emit({ t: "sessions", sessions: this.sessions });
        return;
      }
      case "session.delete":
        this.sessions = this.sessions.filter((x) => x.id !== msg.sessionId);
        this.emit({ t: "sessions", sessions: this.sessions });
        return;
      case "message.send":
        if (this.stream) return this.emit({ t: "error", message: "Maestro is still replying. Wait for it to finish or stop it first.", sessionId: msg.sessionId });
        this.userTurn(msg.sessionId, msg.text, msg.meta);
        return;
      case "turn.interrupt":
        if (this.stream?.sessionId === msg.sessionId) this.finish("interrupted");
        return;
      case "prefs.set":
        return;
      case "folder.pick": {
        // As if the student chose a folder in the system's folder window.
        const requestId = msg.requestId;
        const timer = setTimeout(() => {
          this.picking = null;
          this.emit({ t: "folder.result", requestId, folder: { path: "/Users/you/code/snake-game", name: "snake-game" } });
        }, 3500);
        this.picking = { timer, requestId };
        return;
      }
      case "voice.start":
        this.emit({ t: "voice.end", voiceId: msg.voiceId, error: "Voice typing needs the real Maestro server; the mock doesn't have it." });
        return;
      case "voice.audio":
      case "voice.stop":
        return;
      case "folder.cancel":
        if (this.picking) {
          clearTimeout(this.picking.timer);
          this.emit({ t: "folder.result", requestId: this.picking.requestId, cancelled: true });
          this.picking = null;
        }
        return;
      case "folder.check": {
        const path = msg.path.trim().replace(/\/+$/, "");
        const name = path.split(/[\\/]/).pop() ?? "";
        const result = !/^(\/|[A-Za-z]:\\|~)/.test(path)
          ? { error: "Type the folder's full path, starting from the top of the drive." }
          : !name || path === "~" || /^\/(Users|home)\/[^/]+$/.test(path)
            ? { error: "That would share your whole home folder. Choose a project folder instead." }
            : { folder: { path, name } };
        this.emit({ t: "folder.result", requestId: msg.requestId, ...result });
        return;
      }
      case "material.page":
        console.info(`[mock] page ${msg.page} of ${msg.pages} of ${msg.name}: ${msg.text.length} chars of text, ${Math.round(msg.image.length / 1024)} KB image`);
        return;
      case "turn.retry": {
        const list = this.messages[msg.sessionId];
        const last = list?.at(-1);
        const user = list?.findLast((m) => m.role === "user");
        if (!list || !last || last.role !== "tutor" || !user) return;
        list.pop();
        this.emit({ t: "message.removed", sessionId: msg.sessionId, messageId: last.id });
        this.userTurn(msg.sessionId, user.text, user.meta, true);
        return;
      }
    }
  }

  private userTurn(sessionId: string, text: string, meta?: ChatMessage["meta"], isRetry = false): void {
    // Interface notes (a prediction, board settings) only go to the tutor; log them for dev checks.
    if (meta?.notes) console.info("[mock] notes for the tutor:", meta.notes);
    if (!isRetry) {
      const user: ChatMessage = { id: `m${++this.seq}`, sessionId, role: "user", text, meta, status: "done", createdAt: Date.now() };
      this.messages[sessionId]!.push(user);
      this.emit({ t: "message.added", message: user });
    }
    this.emit({ t: "session.status", sessionId, warm: true, busy: true });
    const i = this.replyIndex[sessionId] ?? 0;
    this.replyIndex[sessionId] = i + 1;
    const reply = REPLIES[i % REPLIES.length]!;
    const tutor: ChatMessage = { id: `m${++this.seq}`, sessionId, role: "tutor", text: "", status: "streaming", createdAt: Date.now() };
    this.messages[sessionId]!.push(tutor);
    let pos = 0;
    const failAt = this.mode === "error" ? Math.floor(reply.length / 2) : Infinity;
    const tick = () => {
      if (pos >= failAt) return this.finish("error", "Claude Code exited unexpectedly");
      if (pos >= reply.length) return this.finish("done");
      const n = 3 + Math.floor(Math.random() * 10);
      const chunk = reply.slice(pos, pos + n);
      pos += n;
      tutor.text += chunk;
      this.emit({ t: "tutor.delta", sessionId, messageId: tutor.id, text: chunk });
      this.stream!.timer = setTimeout(tick, 18 + Math.random() * 30);
    };
    // Like the real tutor: a short hidden-reasoning pause, then the reply streams. With an
    // attached PDF it first "reads" a page, as the real tutor does with its file tools.
    const file = meta?.files?.[0];
    const folder = meta?.folders?.[0];
    this.stream = { sessionId, messageId: tutor.id, timer: setTimeout(() => {
      this.emit({ t: "session.status", sessionId, warm: true, busy: true, thinking: true });
      const start = () => {
        this.emit({ t: "session.status", sessionId, warm: true, busy: true });
        this.emit({ t: "message.added", message: { ...tutor } });
        tick();
      };
      this.stream!.timer = setTimeout(() => {
        if (folder) {
          this.emit({ t: "session.status", sessionId, warm: true, busy: true, activity: `Looking through ${folder.name}` });
          this.stream!.timer = setTimeout(() => {
            this.emit({ t: "session.status", sessionId, warm: true, busy: true, activity: `Reading ${folder.name}/src/main.js` });
            this.stream!.timer = setTimeout(start, 1200);
          }, 900);
          return;
        }
        if (!file) return start();
        this.emit({ t: "session.status", sessionId, warm: true, busy: true, activity: `Searching ${file.name}` });
        this.stream!.timer = setTimeout(() => {
          this.emit({ t: "session.status", sessionId, warm: true, busy: true, activity: `Reading ${file.name}, page ${Math.min(2, file.pages)}` });
          this.stream!.timer = setTimeout(start, 1200);
        }, 900);
      }, 1200);
    }, 300) };
  }

  private finish(status: ChatMessage["status"], error?: string): void {
    const st = this.stream;
    if (!st) return;
    clearTimeout(st.timer);
    this.stream = null;
    const m = this.messages[st.sessionId]?.find((x) => x.id === st.messageId);
    if (m) Object.assign(m, { status, error });
    const s = this.sessions.find((x) => x.id === st.sessionId);
    if (s) s.updatedAt = Date.now();
    this.emit({ t: "tutor.done", sessionId: st.sessionId, messageId: st.messageId, status, error, timing: { ttftMs: 1500 } });
    this.emit({ t: "session.status", sessionId: st.sessionId, warm: true, busy: false });
  }
}

export function installMockServer(mode: string): void {
  let socket: MockSocket | null = null;
  // One fake server per page; reconnects reuse its state.
  setSocketFactory(() => {
    if (socket) {
      const s = socket;
      s.readyState = 0;
      setTimeout(() => {
        s.readyState = 1;
        s.onopen?.({});
      }, 60);
      return s;
    }
    return (socket = new MockSocket(mode));
  });
  console.info("[maestro] Using the mock server. Modes: ?mock, ?mock=login, ?mock=install, ?mock=error");
}
