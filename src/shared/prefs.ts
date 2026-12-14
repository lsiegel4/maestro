// Tools and techniques a student can ask to see more of. A tilt, never a filter: the tutor
// leans toward these when they fit and still uses anything else that teaches better.

export const LEARNING_PREFS = [
  { id: "board", label: "Drawings", tutor: "chalkboard drawings (<board>)" },
  { id: "explainer", label: "Animations", tutor: "step-by-step animated explainers (<explainer>)" },
  { id: "quiz", label: "Quizzes", tutor: "quick quizzes (<quiz>)" },
  { id: "exercise", label: "Practice problems", tutor: "hands-on exercises (<exercise>)" },
  { id: "choices", label: "Tap to answer", tutor: "one-tap answers (<choices>)" },
  { id: "analogy", label: "Analogies", tutor: "everyday analogies" },
  { id: "example", label: "Worked examples", tutor: "worked examples (<worked>)" },
] as const;

export type LearningPref = (typeof LEARNING_PREFS)[number]["id"];

export const isLearningPref = (v: unknown): v is LearningPref => LEARNING_PREFS.some((p) => p.id === v);

/** Known ids only, in list order, without repeats (anything that isn't a list gives none). */
export function normalizePrefs(ids: unknown): LearningPref[] {
  if (!Array.isArray(ids)) return [];
  return LEARNING_PREFS.filter((p) => ids.includes(p.id)).map((p) => p.id);
}
