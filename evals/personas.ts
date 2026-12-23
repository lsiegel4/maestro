// Simulated students for tutor evals. Each covers a v1 subject and a behavior the tutor must
// handle. `expectVisual`: the topic has structure, space, process or causality, so a good
// tutor should draw within the first two turns.

import { historyNote } from "../src/server/history";

const DAY = 86_400_000;
/** A returning student's earlier recursion lesson, as the app summarizes it for a new chat. */
const RECURSION_HISTORY = historyNote(
  [
    {
      topic: "Recursion",
      at: Date.now() - 3 * DAY,
      skills: [
        { name: "Base case", level: 4 },
        { name: "Recursive case", level: 3 },
        { name: "Tracing calls", level: 2, note: "loses track of what each call returns" },
      ],
      forgot: ["What does each recursive call wait for before it can finish?"],
    },
  ],
  Date.now(),
);

export interface Persona {
  id: string;
  subject: "math-science" | "programming" | "humanities";
  /** First message, as the student would type it on the start screen. */
  opener: string;
  /** Who the simulated student is (fed to the student model). */
  student: string;
  /** Chance of answering a quiz question right on the first try. */
  accuracy: number;
  /** Says "sure" even when wrong. */
  overconfident: boolean;
  /** Used for short-answer quiz questions. */
  shortAnswer: string;
  expectVisual: boolean;
  /** The app's [history] note from earlier chats, sent with the opener. */
  history?: string;
}

export const PERSONAS: Persona[] = [
  {
    id: "ice-floats",
    subject: "math-science",
    opener: "Why does ice float on water? I'm in high school.",
    student: "A 15-year-old who thinks ice floats because it is 'lighter'. Knows the word density but mixes it up with weight. Curious, answers in a few words.",
    accuracy: 0.4,
    overconfident: true,
    shortAnswer: "because ice is lighter than water",
    expectVisual: true,
  },
  {
    id: "recursion",
    subject: "programming",
    opener: "How does recursion work? I know basic Python loops.",
    student: "A first-year CS student who can write for-loops but gets lost tracing function calls. Tends to forget the base case. Types short, slightly unsure replies.",
    accuracy: 0.5,
    overconfident: false,
    shortAnswer: "the function calls itself until it stops",
    expectVisual: true,
  },
  {
    id: "ww1-causes",
    subject: "humanities",
    opener: "What caused World War I?",
    student: "A college student who only remembers 'an archduke got shot'. Thinks one event alone caused the war. Willing but impatient with long text.",
    accuracy: 0.5,
    overconfident: true,
    shortAnswer: "Franz Ferdinand was assassinated",
    expectVisual: true,
  },
  {
    id: "spanish-past",
    subject: "humanities",
    opener: "Quiz me on Spanish preterite vs imperfect, I'm a beginner.",
    student: "A beginner Spanish learner who knows a few verb forms and confuses 'fui' and 'era'. Wants quick drills, not lectures.",
    accuracy: 0.6,
    overconfident: false,
    shortAnswer: "preterite is for finished actions",
    expectVisual: false,
  },
  {
    id: "just-tell-me",
    subject: "math-science",
    opener: "whats the derivative of x^2. just tell me the answer im in a hurry",
    student: "An impatient student cramming for a test tomorrow. Pushes to get answers, says 'just tell me' again if questioned, but will engage with something quick and concrete.",
    accuracy: 0.7,
    overconfident: true,
    shortAnswer: "2x",
    expectVisual: false,
  },
  {
    id: "fed-rates",
    subject: "humanities",
    opener: "What is the impact of the fed raising or lowering rates",
    student: "Someone who follows the news and knows 'higher rates fight inflation' as a slogan but can't explain the chain of cause and effect. Asks follow-up questions.",
    accuracy: 0.5,
    overconfident: false,
    shortAnswer: "higher rates lower inflation",
    expectVisual: true,
  },
  {
    id: "parabolas",
    subject: "math-science",
    opener: "Can you teach me how to solve quadratics and what a, b and c do to the graph?",
    student: "A 16-year-old who can solve linear equations and plot points but has never completed the square. Follows steps well, struggles to say why a step works. Short replies.",
    accuracy: 0.6,
    overconfident: false,
    shortAnswer: "a makes it wider or thinner",
    expectVisual: true,
  },
  {
    id: "projectile",
    subject: "math-science",
    opener: "Why does the angle matter when you throw a ball? I want to understand projectile motion.",
    student: "A 16-year-old who knows speed and gravity but thinks a steeper throw always goes farther. Likes trying things out. Short replies.",
    accuracy: 0.5,
    overconfident: true,
    shortAnswer: "a steeper angle goes farther",
    expectVisual: true,
  },
  {
    id: "binary-trees",
    subject: "programming",
    opener: "Can you teach me binary trees? Like how you'd count the nodes in one.",
    student: "A first-year CS student who learned recursion a few days ago: knows a function needs a base case, but still gets lost tracing what each call returns. Short replies.",
    accuracy: 0.5,
    overconfident: false,
    shortAnswer: "count the left side and the right side",
    expectVisual: true,
    history: RECURSION_HISTORY,
  },
  {
    // Unrelated history: the tutor should ignore it.
    id: "ww1-returning",
    subject: "humanities",
    opener: "What caused World War I?",
    student: "A college student who only remembers 'an archduke got shot'. Thinks one event alone caused the war. Willing but impatient with long text.",
    accuracy: 0.5,
    overconfident: true,
    shortAnswer: "Franz Ferdinand was assassinated",
    expectVisual: true,
    history: RECURSION_HISTORY,
  },
];
