// Learning while Claude Code works: the student sends Claude Code a prompt in their own project,
// and Maestro asks one question about what is being built while they wait. They talk it through for as
// long as the student likes, also after Claude Code is done.

/** A project Claude Code was used in, and whether Maestro may read it to ask questions. */
export interface WaitProject {
  path: string;
  name: string;
  on: boolean;
}

/** got: a good answer the first time. nudged: later in the talk. stopped: the student left it there. */
export type WaitOutcome = "got" | "nudged" | "stopped";

/** What the student said ("" is "I'm not sure"), and Maestro's reply. */
export interface WaitTurn {
  said: string;
  reply: string;
}

export interface WaitQuestion {
  id: string;
  /** The project's name. */
  project: string;
  text: string;
  turns: WaitTurn[];
  /** The answer being judged now. */
  sent?: string;
  /** Set once the talk is over. `idea`: the idea worth keeping, only when they got it. */
  result?: { outcome: WaitOutcome; idea?: string; kept: boolean };
  /** Claude Code finished the task this question is about. */
  done: boolean;
  /** Once the talk is over: how their answer compares with what Claude Code reported, once there is something to say. */
  after?: string;
  /** Maestro couldn't judge the answer. */
  failed?: string;
}

export interface WaitState {
  /** Whether Claude Code has Maestro's plugin; null while that is being checked. */
  connected: boolean | null;
  /** The plugin is being added or removed. */
  connecting: boolean;
  problem?: string;
  projects: WaitProject[];
  /** The project Claude Code is working in right now. `writing`: a question is on its way.
   *  `quiet`: nothing about this task is worth asking. */
  working?: { project: WaitProject; phase: "writing" | "quiet" };
  /** Claude Code was just used in a project Maestro hasn't asked about yet. */
  ask?: WaitProject;
  question?: WaitQuestion;
}
