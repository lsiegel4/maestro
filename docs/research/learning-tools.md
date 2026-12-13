# Learning tools for Maestro: research and proposals

*Researched 12 Dec 2026. Covers learning science, intelligent tutoring systems, LLM-tutor studies from 2024 to 2026, and techniques from existing learning products. It ends with 17 proposed tools and a ranked shortlist for v1.1. Effect sizes are as reported by each source. Lab and field numbers are not comparable (see "Reading effect sizes").*

---

## TL;DR

**Top 5 for v1.1**

1. **Spaced review queue (FSRS) with a 90-second warm-up.** Spacing and retrieval practice have the strongest evidence of anything here. Right now every Maestro session is an island. Reviews run in the browser with no model call, so they add no wait.
2. **Confidence-tap submit.** Replace "Submit" with "Guess / Think so / Sure". It costs no extra taps and catches confident errors, which are the ones most worth fixing. It also gives the scheduler a much better signal.
3. **Predict-first checkpoints.** Explainers and plots pause for a one-tap prediction before revealing the outcome. Watching passively inflates confidence; predicting first produces learning.
4. **Worked → faded examples with in-browser math checking.** This is the best-supported method for teaching procedures to novices. Checking typed math in the browser removes a model round trip and the risk of the model grading arithmetic wrong.
5. **Live parameters on the board.** Sliders and draggable points, each tied to a goal ("make it pass through both dots"). This is the "hands-on" mode for math and science, it runs entirely in the client, and it fits the board DSL.

**Deliberately not building:** (1) a "show me the solution" button or a homework photo-solver, (2) "learning style" profiles, (3) competitive or speed gamification (leaderboards, timers, hearts, loss-aversion streaks).

**Most surprising findings**

- **Unguarded AI raised practice scores 48% but cut exam scores 17%** once it was removed ([Bastani et al., PNAS 2025](https://doi.org/10.1073/pnas.2422633122)). The guarded "tutor" version mostly removed the harm. Answer-giving is the failure mode.
- **Students avoid Socratic help when it's optional.** In a 2-year RCT of Khanmigo, most students "declined it most of the time" once it wouldn't give answers. The effect was 0.06–0.08 SD per year, no more than Khan Academy without AI ([NBER w35620, 2026](https://www.nber.org/papers/w35620); [FutureEd](https://www.future-ed.org/students-tried-khanmigos-ai-tutor-most-didnt-want-its-help/)). In a separate trial, Socratic AI tutoring matched human tutors, but students solved fewer problems than they did with static hints (≈14 vs 19 per session), and there were no standardized-test gains ([Google/Eedi, Oct 2026](https://blog.google/products-and-platforms/products/education/impact-studies-uk-italy/)).
- **Feeling that you learned is a poor signal of whether you did.** Students in active-learning classes learned more but *felt* they learned less ([Deslauriers et al., PNAS 2019](https://pubmed.ncbi.nlm.nih.gov/31484770/)). Most learners think blocked practice beats interleaving when the opposite is true ([Kornell & Bjork 2008](https://doi.org/10.1111/j.1467-9280.2008.02127.x)). Watching a skill 20 times raises confidence without improving performance ([Kardas & O'Brien 2018](https://doi.org/10.1177/0956797617740646)). Maestro should not optimize for "that felt great".

---

## Reading effect sizes

Lab studies with short delays often report d ≈ 0.4–0.9. Field RCTs with standardized tests rarely exceed 0.2. In field education research, 0.05–0.20 SD is "medium" and above 0.20 is "large" ([Kraft 2020](https://doi.org/10.3102/0013189X20912798)). A 2026 World Bank background paper reportedly finds about 0.12 SD on average for AI tutoring RCTs, with a range of −0.09 to 0.55 ([PDF](https://thedocs.worldbank.org/en/doc/2fba81cd6cd60d2f54532fc7062395fb-0050062026/original/Can-EdTech-Close-Learning-Gaps.pdf); I could not open the full text, so treat that number as unconfirmed). The direction of an effect and its mechanism matter more for design than the exact numbers.

---

## 1. Learning science: what holds up

| Technique | Key evidence (date) | What it means for Maestro |
|---|---|---|
| **Retrieval practice** (testing effect) | Testing beats restudy at 1 week ([Roediger & Karpicke 2006](https://doi.org/10.1111/j.1467-9280.2006.01693.x)). Classroom meta-analysis g ≈ 0.50 over 222 studies ([Yang et al. 2021](https://doi.org/10.1037/bul0000309)). Transfers to new questions, d ≈ 0.40, mainly with elaborative feedback ([Pan & Rickard 2018](https://sc-pan.github.io/pdf/PR_2018.pdf)). Beat concept mapping even on a concept-map test ([Karpicke & Blunt 2011](https://pubmed.ncbi.nlm.nih.gov/21252317/)). | Maestro already quizzes within a session. The gap is retrieval *across* sessions. |
| **Spacing** | Practice testing and distributed practice are the only two techniques rated "high utility" ([Dunlosky et al. 2013](https://doi.org/10.1177/1529100612453266)). The best gap grows with how long you need to remember ([Cepeda et al. 2006](https://doi.org/10.1037/0033-2909.132.3.354)). | This needs a scheduler and a persistent store. |
| **Successive relearning** | Retrieve until correct once, then repeat in later spaced sessions. Large, durable gains ([Rawson & Dunlosky 2022](https://journals.sagepub.com/doi/full/10.1177/09637214221100484)). | Re-ask missed items before the session ends, then schedule them. |
| **Modern schedulers** | FSRS has been in Anki since 23.10 (2023). Anki's docs say it needs fewer reviews than SM-2 for the same retention ([Anki FAQ](https://docs.ankiweb.net/faqs/what-spaced-repetition-algorithm)). On about 350M reviews from about 10k users, FSRS-6 predicts recall better than SM-2 for 99.6% of users ([benchmark](https://expertium.github.io/Benchmark.html)). A TypeScript port exists ([ts-fsrs](https://open-spaced-repetition.github.io/ts-fsrs)). Duolingo's half-life regression raised daily engagement 12% ([Settles & Meeder 2016](https://aclanthology.org/P16-1174/)). Math Academy credits prerequisites implicitly when advanced topics use them ([FIRe](https://www.justinmath.com/individualized-spaced-repetition-in-hierarchical-knowledge-structures); vendor claims, not peer-reviewed). | Use ts-fsrs rather than building a scheduler. Implicit credit is a later refinement. |
| **Interleaving** | 787 7th-graders, unannounced test 61% vs 38%, d = 0.83 ([Rohrer et al. 2020](https://ies.ed.gov/ncee/wwc/Study/88770)). Meta-analysis g ≈ 0.42, but *negative* for word lists, g = −0.39 ([Brunmair & Richter 2019](https://pubmed.ncbi.nlm.nih.gov/31556629/)). | Mix problem *types* that need a choice of strategy. Don't interleave vocabulary. |
| **Self-explanation** | g = .55 over 64 studies ([Bisra et al. 2018](https://doi.org/10.1007/s10648-018-9434-x)). But in math worked-example studies, adding self-explanation prompts was associated with *smaller* effects ([Barbieri et al. 2023](https://link.springer.com/content/pdf/10.1007/s10648-023-09745-1.pdf)). | Use "why?" prompts sparingly. Cheap menu-style prompts ("which rule justifies this step?") work best alongside examples. |
| **Generation effect** | Generating beats reading, d ≈ 0.40 ([Bertsch et al. 2007](https://doi.org/10.3758/BF03193441)). Self-made flashcards beat premade ones, d ≈ 0.45 ([Pan et al. 2023](https://doi.org/10.1037/mac0000083); one earlier study disagrees). | Let students phrase or edit their own review cards. |
| **Pretesting / prequestions** | Guessing before instruction helps, even when the guesses are wrong, and learners don't notice the benefit ([Pan & Carpenter 2023](https://link.springer.com/10.1007/s10648-023-09814-5)). | "Guess first" before new material. This is a prompt-only change. |
| **Dual coding / multimedia** | Coherence (cut extras, median d ≈ 0.86), signaling (≈ 0.70), and segmenting (learner-paced chunks) ([Mayer](https://link.springer.com/10.1007/s10648-023-09842-1); [summary PDF](https://www.unh.edu/teaching-learning-resource-hub/sites/default/files/media/2023-06/itow-research-based-principles-for-designing-multimedia-instruction-mayer.pdf)). Interesting but irrelevant "seductive details" hurt learning, across 58 studies ([Sundararajan & Adesope 2020](https://doi.org/10.1007/s10648-020-09522-4)). | The board's "≤12 elements" rule is right. No decorative animation or mascots. Explainers should be learner-paced. |
| **Worked examples → fading** | Math meta-analysis g = 0.48 ([Barbieri et al. 2023](https://link.springer.com/content/pdf/10.1007/s10648-023-09745-1.pdf)). Backward fading plus prompts helps ([Atkinson, Renkl & Merrill 2003](https://doi.org/10.1037/0022-0663.95.4.774)). The benefit reverses as expertise grows ([Kalyuga et al. 2003](https://doi.org/10.1207/S15326985EP3801_4)). | Novices get full examples, and the support fades as skill rises. The skill level drives the fade. |
| **Productive failure** | Problem solving before instruction: g ≈ 0.37–0.58 when well designed, over 53 studies ([Sinha & Kapur 2021](https://doi.org/10.3102/00346543211019105)). Fails without that design fidelity. Tension with minimal-guidance critiques ([Kirschner, Sweller & Clark 2006](https://doi.org/10.1207/s15326985ep4102_1)). | Use it for *concept introduction* followed by a consolidation step, not for drilling procedures. |
| **Desirable difficulties** | Spacing, interleaving, testing, and variation feel harder but stick better ([Bjork & Bjork 2011](https://bjorklab.psych.ucla.edu/wp-content/uploads/sites/13/2016/04/EBjork_RBjork_2011.pdf)). | Tell students explicitly that it's supposed to feel harder. |
| **Metacognition / calibration** | Errors made with high confidence are *more* likely to be fixed after feedback ([Butterfield & Metcalfe 2001](https://doi.org/10.1037/0278-7393.27.6.1491)). Predicting before a demo beats watching it ([Crouch et al. 2004](https://www.compadre.org/portal/items/detail.cfm?ID=2329)). | Collect confidence. Ask for predictions before reveals. |
| **Mastery learning, 2-sigma** | Bloom's 2σ rested on two small graduate-student studies ([Bloom 1984](https://www.gwern.net/doc/psychology/1984-bloom.pdf); [critique](https://nintil.com/bloom-sigma/)). Mastery learning alone is roughly 0.5 SD. Human tutoring d = 0.79 vs step-based ITS d = 0.76 ([VanLehn 2011](https://eric.ed.gov/?id=EJ946764)). | Aim for step-level feedback and mastery gating, not "2σ". |
| **Learning by teaching** | Teaching after preparing to teach: g = 0.56, larger when the teaching is interactive ([Kobayashi 2019](https://doi.org/10.1111/jpr.12221)). Students try harder for a teachable agent than for themselves ([Chase et al. 2009](https://doi.org/10.1007/s10956-009-9180-4)). | Add a "teach it back" mode with a confused-peer persona. |
| **Comparison and misconceptions** | Case comparison d ≈ 0.50 ([Alfieri et al. 2013](https://doi.org/10.1080/00461520.2013.775712)). Comparing solution methods helps ([Rittle-Johnson & Star 2007](https://doi.org/10.1037/0022-0663.99.3.561)). Refutation texts g = 0.41 ([Schroeder & Kucera 2022](https://link.springer.com/article/10.1007/s10648-021-09656-z)). Incorrect examples alone are weaker than correct ones ([Barbieri 2023](https://link.springer.com/content/pdf/10.1007/s10648-023-09745-1.pdf)). | Tag misconceptions. Use "compare / find the error" *after* the basics. |
| **Feedback** | d = 0.48 overall ([Wisniewski et al. 2020](https://doi.org/10.3389/fpsyg.2019.03087)). In L2 classrooms, d = 0.57 immediate and 0.76 delayed, and prompts beat recasts ([Lyster & Saito 2010](https://doi.org/10.1017/S0272263109990520)). | Give immediate correctness, then a tutor follow-up. For languages, elicit self-correction when the form is known. |
| **Learning styles** | There is no evidence that matching instruction to a "style" helps ([Pashler et al. 2008](https://pubmed.ncbi.nlm.nih.gov/26162104/)). | Choose the modality by *content*, not by learner type (see the don'ts). |
| **Gamification** | Small positive effect on cognitive outcomes (g = .49), with small-sample caveats ([Sailer & Homner 2020](https://link.springer.com/article/10.1007/s10648-019-09498-w)). Expected tangible rewards undermine intrinsic motivation ([Deci, Koestner & Ryan 1999](https://doi.org/10.1037/0033-2909.125.6.627)). "Gaming the system" and premature hint requests predict worse learning ([Baker](https://learninganalytics.upenn.edu/ryanbaker/PSCS-gaming-v6.pdf); [An et al. 2026](https://www.cs.cmu.edu/afs/cs.cmu.edu/Web/People/bmclaren/pubs/AnEtAl-RevisitingTheHintButton-LAK2026.pdf)). | Show progress = mastery. Never reward speed or volume. |

**How the testing effect differs by subject type**

- **Facts, vocabulary, syntax, dates.** Retrieval plus spacing works best here. Producing the answer (cloze or typed) beats recognizing it. Don't interleave word lists.
- **Concepts** (science "why", humanities arguments). Retrieval with *elaborative feedback* transfers. "Explain/apply" prompts beat definition cards. Use refutation for misconceptions.
- **Procedures and problem solving** (math, programming). These have high "element interactivity". Some argue the testing effect shrinks here ([van Gog & Sweller 2015](https://link.springer.com/article/10.1007/s10648-015-9310-x); disputed in the same issue). The safe recipe is worked examples first for novices, then faded steps, then interleaved practice. For code, use Parsons problems and predict-the-output.

## 2. Intelligent tutoring systems: what worked

- **Step-level feedback is the active ingredient.** Step-based ITS come out about as good as human tutors (d 0.76 vs 0.79), and finer granularity added little beyond that ([VanLehn 2011](https://eric.ed.gov/?id=EJ946764)). Kulik and Fletcher found a median effect of 0.66 over 50 evaluations ([2016](https://doi.org/10.3102/0034654315581420)).
- **AutoTutor** used expectation-and-misconception tailored dialogue. It averaged about 0.8σ over reading the textbook, though other syntheses put it lower, around 0.3σ ([Nye, Graesser & Hu 2014](https://doi.org/10.1007/s40593-014-0029-5)).
- **Cognitive Tutor Algebra** showed no effect in year 1 and about +8 percentile points in year 2 in high schools ([Pane et al. 2014, RAND](https://www.rand.org/pubs/external_publications/EP50410.html)). The tool needs time to get adopted properly.
- **ASSISTments** gave immediate feedback on homework: g = .22, with larger gains for lower performers, and still about 0.1 SD a year later ([WestEd](https://www.wested.org/support/efficacy-of-assistments-online-homework-support-for-middle-school-mathematics-learning/); [AIED 2023](https://par.nsf.gov/servlets/purl/10438280)). Dosage was small (≈18 min/week).
- **Failure modes:** hint abuse and gaming. Students click through hints to reach the answer and learn less ([Baker](https://learninganalytics.upenn.edu/ryanbaker/PSCS-gaming-v6.pdf)).

## 3. LLM tutors, 2024–2026: what helped, what hurt

| Study (date) | Design | Result | Lesson for Maestro |
|---|---|---|---|
| [Bastani et al., PNAS](https://doi.org/10.1073/pnas.2422633122) (2025; [preprint](https://papers.ssrn.com/abstract=4895486) Jul 2024) | About 1,000 Turkish HS math students, GPT-4 "Base" vs "Tutor" | Base: +48% on practice, **−17% on the exam** after removal. Tutor guardrails largely removed the harm. | Never become an answer engine. |
| [Kestin et al., Sci. Reports](https://www.nature.com/articles/s41598-025-97652-6) (Jun 2025) | Harvard physics, crossover RCT, N = 194 | More than **2×** the median gain of an active-learning class, in less time (0.73–1.3 SD). The tutor was **given the instructor's step-by-step solutions** ([Hechinger](https://hechingerreport.org/proof-points-ai-tutor-harvard-physics/)). | Ground grading in known answers. Use it for first exposure to material. |
| [De Simone et al., World Bank](https://openknowledge.worldbank.org/entities/publication/15e1ff08-15ae-4f7a-b2a8-d146e6c113ee/full) (2025) | Nigeria, 6-week after-school English program, GPT-4 | 0.31 SD overall, 0.23 in English. Gains rose with attendance. | Dosage and regularity matter. |
| [Henkel et al.](https://arxiv.org/abs/2402.09809) (2024) | Rori, a WhatsApp math tutor in Ghana, 2×30 min/week for 8 months | About 0.36–0.37 SD (extra practice time is a confound) | Short, regular sessions work. |
| [Tutor CoPilot](https://arxiv.org/abs/2410.03017) (2024) | LLM suggestions given to human tutors | +4 pp mastery overall, +9 pp for weaker tutors | LLM coaching on *how to respond* helps. |
| [Lehmann et al.](https://arxiv.org/abs/2409.09047) (2024/25) | Coding lab experiments | Using the LLM as a *substitute* (having it produce solutions) lowered understanding. Using it as a *complement* (asking for explanations) raised it. LLMs widened the gap between high and low prior knowledge. | Design so the student does the work. |
| [Fan et al., BJET](https://arxiv.org/abs/2412.09315) (Dec 2024) | Essay revision with ChatGPT | Essays improved but knowledge and transfer did not: "metacognitive laziness" | A better product is not better learning. |
| [Eedi + Google DeepMind](https://arxiv.org/abs/2512.23633) (Dec 2025) | Exploratory RCT, N = 165, supervised LearnLM | At least as good as human tutors. +5.5 pp on novel problems. 0.1% of messages had factual errors. | Careful AI tutoring can match humans. |
| [Google/Eedi expanded RCT](https://blog.google/products-and-platforms/products/education/impact-studies-uk-italy/) (Oct 2026) | About 1,100 students, 10 weeks | Matched human tutors on in-platform work. **No standardized-test gains.** ~14 problems per session with AI tutoring vs ~19 with static hints. Guided rather than told in about 99% of sessions. | Socratic dialogue costs practice volume, so pair it with fast practice. |
| [Khanmigo, NBER](https://www.nber.org/papers/w35620) (Aug 2026) | 2-year cluster RCT, 18 Tennessee middle schools | 0.06–0.08 SD per year, the same as Khan Academy without AI. Students declined the help. | Optional help goes unused. Trigger help on mistakes. |
| [Khan Academy A/B tests](https://blog.khanacademy.org/?p=21314) (May 2026) | Millions of threads | Concise outputs cut about 3 s of latency. "Limit to work the student did" halved answer giveaways. A learning-history summary gave **+3.4%** next-item correctness, and a prerequisite review +2.7%. The raw transcript alone had no effect. | Inject a *compact learner summary*, not the full history. |
| [Anthropic Education Report](https://www.anthropic.com/news/anthropic-education-report-how-university-students-use-claude) (Apr 2025) | About 575k student conversations | About 47% were "direct" (seeking answers with minimal engagement) | The default pull is toward answers. |
| Learning modes: [Claude Learning mode](https://www.anthropic.com/news/introducing-claude-for-education) (Apr 2025), [Claude Code Learning style](https://code.claude.com/docs/en/output-styles) (`TODO(human)`), [ChatGPT Study mode](https://openai.com/index/chatgpt-study-mode/) (Jul 2025), [Gemini Guided Learning](https://blog.google/outreach-initiatives/education/guided-learning/) (Aug 2025), [LearnLM report](https://arxiv.org/abs/2412.16429) (Dec 2024) | Product launches | Socratic prompting, quizzes, and visuals. Study mode is just system instructions and is easy to toggle off. No published learning RCTs for these modes that I found. | Maestro's edge is real tools plus persistence, not prompting alone. |

**Distilled principles for Maestro**

1. **The student produces; the tutor never substitutes.** Maestro's prompt already gets this right.
2. **Ground correctness outside the model.** Use answer keys in the block JSON, in-browser checking, and code execution. LLMs make arithmetic slips; Kestin gave the tutor the solutions.
3. **Keep the volume of practice high.** Socratic turns are slow, so interleave dialogue with instant, client-graded items.
4. **Help should arrive at the moment of error**, not wait behind a button nobody presses.
5. **Track mastery outside the LLM** and inject a compact summary each session.
6. **Every reveal is preceded by a prediction or retrieval.**
7. **Latency is a learning feature.** Khan cut seconds from responses with concise output. Anything client-side should stay client-side.

## 4. Product techniques worth borrowing

| Product | Technique | Borrow as |
|---|---|---|
| [Anki](https://docs.ankiweb.net/faqs/what-spaced-repetition-algorithm) | FSRS, a "desired retention" setting, cloze, image occlusion, leech detection | The review queue. "Board occlusion" cards hide labels on a saved board. Leeches go back to the tutor. |
| [Quantum Country](https://notes.andymatuschak.org/zRxhtQqHvLpatPLB4BvzMRB) | The "mnemonic medium": review prompts embedded in the reading itself. About 95% accuracy once 5-day retention is shown (correlational). | The tutor writes 1–3 `<remember>` cards inline at the end of a learning beat. |
| [Duolingo](https://blog.duolingo.com/how-duolingo-streak-builds-habit) | Streak freeze, weekend protection, roleplay. Its own data links bingeing to quitting. Hearts penalize mistakes. | Weekly goals with rest days and language roleplay. **Avoid** hearts and loss-aversion notifications. |
| [Math Academy](https://mathacademy.com/how-our-ai-works) | Knowledge graph, diagnostic placement, implicit review credit, interleaved reviews, XP tied to effortful work | Credit prerequisites when advanced work uses them. Use interleaved review sets. |
| [Brilliant](https://brilliant.org/resources/choosing-brilliant/how-brilliant-teaches-math/) | Problem first, no videos, one idea per section, feedback while the reasoning is fresh, in-context hints | Micro-segments and predict-first. |
| [Khan Academy](https://blog.khanacademy.org/?p=21314) | Mastery levels. Khanmigo moved inline and now auto-appears after a wrong answer. | Auto-offer help after mistakes. |
| [Desmos](https://blog.desmos.com/articles/new-activity-marbleslides/) | Sliders. Marbleslides turns parameter play into a goal ("hit the stars"). Card sort. | Live parameters with a goal check. |
| 3Blue1Brown / Manim | Continuous transformations and "pause and ponder" | Explainer checkpoints and animated parameter sweeps. |
| [Python Tutor](https://pg.ucsd.edu/publications/Online-Python-Tutor-web-based-program-visualization_SIGCSE-2013.pdf) | Step-through visualization of frames and the heap | A code tracer. |
| Parsons problems ([review](https://acris.aalto.fi/ws/portalfiles/portal/131069230/Parsons_Problems_and_Beyond_-_Systematic_Literature_Review_and_Empirical_Study_Designs_.pdf)) | Drag code lines into order, with distractors and indentation. Same learning as writing code, in less time. | Extend the `order` quiz type. |
| [Claude Code Learning style](https://code.claude.com/docs/en/output-styles) | `TODO(human)`: the human writes the key 2–10 lines inside working code | Exercises with a hole in a larger working program. |
| [Eedi](https://medium.com/eedi/what-makes-a-good-diagnostic-question-b760a65e0320) | Every distractor maps to a named misconception. Already reachable from Claude via an [MCP connector](https://www.eedi.com/news/on-our-collaboration-with-anthropic-and-why-were-bringing-diagnostic-questions-to-claude-for-teachers) (teacher-facing). | Misconception tags on quiz choices. |
| Synthesis Tutor | Digital manipulatives plus a conversational tutor for kids (marketing claims; little independent evidence) | Confirms that manipulatives and dialogue work together. |
| Speak / Duolingo Video Call | Speaking-first roleplay | Later, with voice. Text roleplay now. |

---

## 5. Proposed tools (17)

Fields: **Student**, the student's experience · **Why**, the evidence · **Subjects** (M&S = math & science, Prog = programming, H&L = humanities & languages) · **Fit**, how it fits the architecture · **Latency** · **Effort** (S/M/L) · **Risks**.

### 1. Spaced review queue + warm-up
- **Student:** The home screen shows "Today: 6 reviews · ~3 min". Opening a session starts with 2–3 due cards (about 90 s) before new material. Missed cards come back at the end of the session until answered correctly once.
- **Why:** Spacing and retrieval are the two highest-utility techniques ([Dunlosky 2013](https://doi.org/10.1177/1529100612453266)). The in-session retry follows successive relearning ([Rawson & Dunlosky 2022](https://journals.sagepub.com/doi/full/10.1177/09637214221100484)). FSRS is the best available scheduler ([benchmark](https://expertium.github.io/Benchmark.html)), and the embedded-prompt model comes from [Quantum Country](https://notes.andymatuschak.org/zRxhtQqHvLpatPLB4BvzMRB).
- **Subjects:** All. Strongest for facts, vocabulary, formulas, and syntax. For concepts, prefer "explain/apply" cards.
- **Fit:**
  - A new `<remember>` block whose JSON reuses the `<quiz>` item schema, plus `skill`. A "Saved 2 cards" chip lets the student edit the wording, which brings back the generation effect.
  - New tables in the existing local SQLite store (`src/server/db.ts`), scheduled with [ts-fsrs](https://open-spaced-repetition.github.io/ts-fsrs).
  - A client review screen. Deterministic cards are graded in the browser. Free-text cards are self-graded against the reference answer, with an optional "ask the tutor".
  - Later: "board occlusion" cards, and implicit credit when a lesson exercises a skill (FIRe-style).
- **Latency:** None, since no model is in the loop. The warm-up cards render *while the CLI session warms up*, which hides cold start.
- **Effort:** M
- **Risks:**
  - Card bloat and review debt. Cap new cards per day and daily load, and add a vacation mode.
  - Shallow cards that drill wording rather than understanding. Leeches (repeated lapses) go back to the tutor for re-teaching, not more drilling.
  - Students may not opt in, as with Khanmigo. Make the warm-up the default session opener.

### 2. Confidence-tap submit
- **Student:** Quiz and review items have three submit buttons ("Guess", "Think so", "Sure") instead of one. The skill map shows a small calibration dot ("you're often sure and wrong on Density").
- **Why:** Confident errors get hypercorrected ([Butterfield & Metcalfe 2001](https://doi.org/10.1037/0278-7393.27.6.1491)). Feeling of learning is unreliable ([Deslauriers 2019](https://pubmed.ncbi.nlm.nih.gov/31484770/)). A lucky guess shouldn't count as mastery (prompt rule: "never credit an insight they didn't express").
- **Subjects:** All
- **Fit:** Client only. Extend the result message: `[quiz result] Q2 wrong (sure)`. Map confidence to FSRS grades: wrong → Again, right with "Guess" → Hard, right with "Sure" → Good or Easy. Prompt rule: treat "sure but wrong" as a priority misconception, and treat "guess but right" as not yet known.
- **Latency:** None. It adds no taps.
- **Effort:** S
- **Risks:** Students tap "Sure" by reflex. Showing them their own calibration over time is the corrective. Mild friction on fast drills.

### 3. Predict-first checkpoints (explainers and plots)
- **Student:** An animated explainer pauses: "What happens to the water level?" with options rises / falls / same. One tap and the animation plays the real outcome, highlighting where the prediction was right or wrong.
- **Why:** Predicting before a demonstration produces learning; watching does not ([Crouch et al. 2004](https://www.compadre.org/portal/items/detail.cfm?ID=2329)). Watching inflates confidence ([Kardas & O'Brien 2018](https://doi.org/10.1177/0956797617740646)). Pretesting helps too ([Pan & Carpenter 2023](https://link.springer.com/10.1007/s10648-023-09814-5)). Brilliant and 3Blue1Brown both use "pause and ponder".
- **Subjects:** M&S especially. Prog (predict the output). H&L (predict the outcome of a historical decision, then reveal).
- **Fit:** A new explainer command, `ask "question" choices="a|b|c" answer=1`. Playback blocks until it's answered. The prediction rides along with the next tutor message. Also allow `?` placeholders on boards that a tap reveals.
- **Latency:** None (client).
- **Effort:** S
- **Risks:** Over-use becomes tedious. Limit it to about one checkpoint per explainer.

### 4. Worked → faded examples, with in-browser math checking
- **Student:** A solution unfolds one step per tap. Early on the student predicts each next step. On later problems the last step, then the last two, are blank and must be filled in. Typed math (`2x = 4`, `x^2-1`, `3.2 m/s`) is checked instantly.
- **Why:** Worked examples help novices (g = 0.48 in math; [Barbieri 2023](https://link.springer.com/content/pdf/10.1007/s10648-023-09745-1.pdf)). Backward fading helps ([Atkinson et al. 2003](https://doi.org/10.1037/0022-0663.95.4.774)). The benefit reverses with expertise ([Kalyuga 2003](https://doi.org/10.1207/S15326985EP3801_4)), so the fade level follows the skill level. Immediate step feedback is what makes ITS work ([VanLehn 2011](https://eric.ed.gov/?id=EJ946764); [ASSISTments](https://www.wested.org/support/efficacy-of-assistments-online-homework-support-for-middle-school-mathematics-learning/)). Grounding grading in known answers follows [Kestin](https://hechingerreport.org/proof-points-ai-tutor-harvard-physics/).
- **Subjects:** M&S (algebra, physics, chemistry stoichiometry), Prog (trace a loop), H&L (grammar transformations, essay outline moves).
- **Fit:**
  - A new `<worked>` block. JSON: `{"problem", "steps":[{"show":"..."}, {"blank":"$2x = ?$", "answer":["4"], "check":"expr"}, ...]}`.
  - A new quiz item type `expr`/`num`, with tolerance and units, usable everywhere.
  - Equivalence check: evaluate both expressions at random points. Reuse the board's safe expression compiler (`compileExpr` in `src/web/board/expr.ts`), extended from the single variable `x` to named variables. No CAS is needed.
  - Occasionally add a menu-based "Which rule justifies this step?" self-explanation. Keep it sparse, per Barbieri's finding.
- **Latency:** Negative. It removes the tutor round trip from "text" math answers.
- **Effort:** M
- **Risks:**
  - Parsing student math is fiddly. Accept plain ASCII and show a live KaTeX preview.
  - The model can author a wrong step. The check catches mismatches; log them.
  - Fading too fast. Tie it to the skill level.

### 5. Live parameters on the board (sliders, draggable points, goals)
- **Student:** A sleek slider sits under a plot: drag `a` and watch the parabola flip. A target appears ("make it pass through both green dots"), and hitting it sends the result to the tutor, who asks *why* those values work.
- **Why:** Concrete → abstract "concreteness fading" ([Fyfe et al. 2014](https://doi.org/10.1007/s10648-014-9249-3)). Manipulatives help, unevenly: more for retention than for transfer, so guidance matters ([Carbonneau et al. 2013](https://eric.ed.gov/?id=EJ1007941)). Goal-directed play comes from Desmos Marbleslides. Unguided exploration is weak ([Kirschner et al. 2006](https://doi.org/10.1207/s15326985ep4102_1)), hence the goal.
- **Subjects:** M&S (functions, projectile motion, gas laws, supply and demand, sampling distributions). Prog (loop bounds, binary search). H&L lightly (draggable timeline).
- **Fit:**
  - Board DSL additions: `param a 1 -3 3 step=0.1`, plus parameters referenced inside `plot "a*x^2+b"`. This needs the same named-variable extension to `compileExpr` as #4, so build the two together.
  - `drag #p on="curve-expr"` for constrained points, and `readout X Y "slope = {2*a}"`.
  - `goal "text" when="abs(a*4+b-3)<0.1"`, which sends a `[manipulate]` result message.
- **Latency:** None (client).
- **Effort:** M
- **Risks:**
  - Aimless fiddling. Always pair it with a prediction or a goal.
  - Clutter. Allow at most 2 sliders.
  - The model writing goal expressions that can't be satisfied. Validate on render; if invalid, hide the goal.

### 6. Teach-it-back (protégé mode)
- **Student:** On a skill at level 3 or above, "Teach it to Sam". The tutor plays Sam, a curious peer with 1–2 planted misconceptions. Sam asks naive "but why?" questions and believes wrong explanations, which makes the gaps visible. After 4–6 turns Maestro steps out with two lines of feedback and a level update. This is the evidence for level 5.
- **Why:** Teaching after preparation: g = 0.56, larger when interactive ([Kobayashi 2019](https://doi.org/10.1111/jpr.12221)). The protégé effect ([Chase et al. 2009](https://doi.org/10.1007/s10956-009-9180-4)). Self-explanation g = .55 ([Bisra 2018](https://doi.org/10.1007/s10648-018-9434-x)).
- **Subjects:** All. Strongest for concepts (science "why", historical causation, grammar rules) and for code reviews ("explain this function to Sam").
- **Fit:** A prompt addendum injected only when the mode is on, which keeps the base prompt short. A UI persona chip and a distinct accent color. The student can explain with text or a sketch.
- **Latency:** Same as normal turns.
- **Effort:** S
- **Risks:**
  - The persona slips back into teaching.
  - It feels patronizing. Keep it optional and framed as a challenge.
  - Typing burden until voice ships.

### 7. Mastery ledger (learner model outside the LLM)
- **Student:** It's invisible, but the tutor "remembers": it opens with "Last time density clicked but you were shaky on buoyancy. Quick check?" Skill levels survive across sessions.
- **Why:** Khan's A/B tests: a compact learning-history summary gave +3.4% next-item correctness and prerequisite review +2.7%, while the raw transcript did nothing ([Khan 2026](https://blog.khanacademy.org/?p=21314)). Mastery gating ([VanLehn 2011](https://eric.ed.gov/?id=EJ946764)). LLMs are poor at keeping score across long histories.
- **Subjects:** All
- **Fit:** The server logs evidence events per skill (item, correct, confidence, delay since last practice, hints used). Level rules from the prompt run in code: raise after 2+ independent correct checks with at least one delayed; lower on a miss. A summary of about 150 tokens is injected at session start. `<skills>` blocks become *proposals* that the ledger validates. This is the foundation for #1, #8, and #9; #1 can ship a minimal version first.
- **Latency:** A small prompt addition (+~150 tokens).
- **Effort:** M
- **Risks:** Skill names drift between sessions ("Density" vs "density of liquids"). Normalize them and let the tutor see the existing skill list.

### 8. Misconception tags and tracking
- **Student:** Picks "heavier things sink". The tutor doesn't just mark it wrong; it targets "weight vs density" with a contrasting case. Days later a disguised question checks whether the misconception is gone. The skill map shows "watch-outs".
- **Why:** Eedi's diagnostic questions map each distractor to a misconception ([Eedi](https://medium.com/eedi/what-makes-a-good-diagnostic-question-b760a65e0320)). AutoTutor's expectation-misconception dialogue ([Nye et al. 2014](https://doi.org/10.1007/s40593-014-0029-5)). Refutation g = 0.41 ([Schroeder & Kucera 2022](https://link.springer.com/article/10.1007/s10648-021-09656-z)).
- **Subjects:** M&S especially. Prog (off-by-one, mutation vs copy). H&L (false friends, common grammar errors).
- **Fit:** An optional `"miscon":[null,"weight-not-density",...]` per choice in `<quiz>`. The ledger stores suspected misconceptions with evidence counts, and the result message includes the tag. A misconception is cleared after 2 correct discriminations spaced apart.
- **Latency:** None
- **Effort:** S
- **Risks:**
  - LLM-authored tags may be wrong. Keep them human-readable.
  - Over-labeling the student. Show tags only after repeated evidence.
  - Open question: licensing a vetted bank such as Eedi via MCP.

### 9. Interleaved mixed practice
- **Student:** Once two sibling skills reach level 3 (say, the product rule and the chain rule), practice sets mix them. Each item first asks "Which tool applies?" (one tap), then the student solves it.
- **Why:** d = 0.83 in a classroom RCT ([Rohrer et al. 2020](https://ies.ed.gov/ncee/wwc/Study/88770)). It works because it trains discrimination ([Brunmair & Richter 2019](https://pubmed.ncbi.nlm.nih.gov/31556629/)).
- **Subjects:** M&S, Prog (which data structure or loop pattern?), H&L (which tense or case?). Not vocabulary lists.
- **Fit:** Prompt rules plus ledger data for picking skills. The review queue mixes topics naturally.
- **Latency:** None
- **Effort:** S (after #7)
- **Risks:** It feels harder and students rate it lower ([Kornell & Bjork 2008](https://doi.org/10.1111/j.1467-9280.2008.02127.x)). Say so up front, in one line.

### 10. Nudge: a hint ladder, auto-offered after mistakes
- **Student:** After a wrong submission, a small "Nudge?" chip appears. Each tap gives the next rung: (1) recall the relevant idea, (2) a narrower question, (3) one worked step, (4) the step done, followed by a parallel problem to re-test.
- **Why:** Optional help goes unused ([Khanmigo RCT](https://www.future-ed.org/students-tried-khanmigos-ai-tutor-most-didnt-want-its-help/)). Khan now auto-appears after a mistake. Hint abuse and premature hint requests predict worse learning ([An et al. 2026](https://www.cs.cmu.edu/afs/cs.cmu.edu/Web/People/bmclaren/pubs/AnEtAl-RevisitingTheHintButton-LAK2026.pdf)), so the ladder appears only after an attempt, and the bottom rung always ends in a re-test.
- **Subjects:** All
- **Fit:** A client chip that sends `[nudge 2]`. The prompt defines the rungs. The `exercise` `hint` field becomes rung 1, which needs no model call.
- **Latency:** Rung 1 is instant. Later rungs are one normal turn (~0.5 s to first token).
- **Effort:** S
- **Risks:** Click-through to the answer. Rung 4 always adds a parallel problem, and hint use counts against mastery in the ledger.

### 11. Parsons problems for code
- **Student:** Drags 6 shuffled code lines (including 2 plausible wrong lines) into order with correct indentation, then runs the result against tests.
- **Why:** Similar learning to writing the code from scratch, in less time ([Parsons review](https://acris.aalto.fi/ws/portalfiles/portal/131069230/Parsons_Problems_and_Beyond_-_Systematic_Literature_Review_and_Empirical_Study_Designs_.pdf)). A good fit for short attention spans.
- **Subjects:** Prog. The same UI also works for proof steps in math and for sentence ordering in languages.
- **Fit:** Extend the `order` quiz type with `"code":true`, `"distractors":[...]`, and indentation. Optionally pipe the assembled code into the existing JS/Python runners.
- **Latency:** None
- **Effort:** S
- **Risks:** Recognition is not production. Follow up with a write-it-yourself exercise.

### 12. Session arc, micro-goals, and calm streaks
- **Student:** Each session opens with one goal line ("By the end: predict whether any object floats") and 3–5 progress pips. At about 10–15 minutes a "good stopping point" card offers "one more round / stop here" plus a one-line plan for next time. Instead of a daily streak, a weekly ring (for example 3 sessions a week) with rest days allowed. Notifications are opt-in.
- **Why:**
  - Learner-paced segments ([Mayer, segmenting](https://www.unh.edu/teaching-learning-resource-hub/sites/default/files/media/2023-06/itow-research-based-principles-for-designing-multimedia-instruction-mayer.pdf)).
  - Spacing favors short, frequent sessions ([Cepeda 2006](https://doi.org/10.1037/0033-2909.132.3.354)).
  - Missing one day doesn't hurt habit formation ([Lally et al., UCL](https://www.ucl.ac.uk/news/2009/aug/how-long-does-it-take-form-habit)).
  - Duolingo's own data links bingeing to quitting ([Duolingo](https://blog.duolingo.com/improving-the-streak)).
  - Expected rewards can undermine intrinsic motivation ([Deci et al. 1999](https://doi.org/10.1037/0033-2909.125.6.627)).
- **Subjects:** All
- **Fit:** A goal line from the tutor (a new `<goal>` block, or the first line of the skills map). Pips derive from the skill map. A client timer shows the stopping card. The weekly ring is a server counter.
- **Latency:** None
- **Effort:** S–M
- **Risks:** Sliding into dark patterns. Rules: no loss-aversion copy, no streak shame, no counting minutes as achievement. Progress means mastery.

### 13. Brain-dump wrap-up
- **Student:** When stopping: "60 seconds: write (or sketch) everything you remember from today." The tutor compares it to the session's key points, names one gap in one line, and turns the student's own phrasing into review cards.
- **Why:** Free recall is retrieval practice ([Karpicke & Blunt 2011](https://pubmed.ncbi.nlm.nih.gov/21252317/)). Self-generated cards beat premade ones ([Pan et al. 2023](https://doi.org/10.1037/mac0000083)). Summarizing and rereading the tutor's own summary are low utility ([Dunlosky 2013](https://doi.org/10.1177/1529100612453266)).
- **Subjects:** All
- **Fit:** The stopping card opens a text or sketch input and sends `[recap]`. The tutor responds with feedback and a `<remember>` block.
- **Latency:** One normal turn.
- **Effort:** S
- **Risks:** End-of-session fatigue. Keep it optional and skippable.

### 14. Photo of handwritten work
- **Student:** Snaps their paper working. The tutor confirms what it read ("line 3 says 2x + 3 = 7?"), finds the *first* wrong step, and asks a question about that step. It never finishes the solution.
- **Why:** Step-level diagnosis is the ingredient behind ITS and human-tutor effects ([VanLehn 2011](https://eric.ed.gov/?id=EJ946764)). Paper is the natural medium for math and chemistry working.
- **Subjects:** M&S mainly. H&L (handwritten essay outlines, character practice).
- **Fit:** Reuse the sketch pipeline (`meta.image`, kind `sketch` → `photo`). Add a camera/upload button and a prompt rule: if the photo shows an *unattempted* problem, ask for a first step instead of solving.
- **Latency:** Image tokens add some time to first token. I haven't measured how much with the CLI, so measure it. Show "Reading your work…" immediately.
- **Effort:** S–M
- **Risks:**
  - Homework-solver abuse, the Bastani failure mode. The prompt rule above is the guard.
  - Handwriting misreads. Always confirm the reading.
  - Privacy. Images stay local.

### 15. Compare and find-the-error
- **Student:** Two solutions side by side. "One is wrong. Tap the first bad line, then say why." Or, for two valid methods, "Which is faster here, and why?"
- **Why:** Comparison d ≈ 0.50 ([Alfieri et al. 2013](https://doi.org/10.1080/00461520.2013.775712)). Comparing methods helps ([Rittle-Johnson & Star 2007](https://doi.org/10.1037/0022-0663.99.3.561)). Refutation helps ([Schroeder & Kucera 2022](https://link.springer.com/article/10.1007/s10648-021-09656-z)). But incorrect examples alone are weaker than correct ones ([Barbieri 2023](https://link.springer.com/content/pdf/10.1007/s10648-023-09745-1.pdf)), so use this *after* a correct worked example.
- **Subjects:** All (math solutions, buggy code, two translations, two thesis statements)
- **Fit:** A new `<compare>` block with two columns of steps and an optional `"error":{"side":1,"step":2}` for client-checked tapping. The "why" goes to the tutor.
- **Latency:** None for the tap check; one turn for the "why".
- **Effort:** S
- **Risks:** Showing the error may reinforce it for novices. Gate it to level 2 and above.

### 16. Language roleplay with inline fixes
- **Student:** Chats in the target language inside a scenario (ordering at a café, arguing a point). Under their own message a subtle chip shows "*fui* → *iba* (ongoing past)". For forms they've already learned, the tutor instead asks "Check your verb ending?" to prompt self-correction.
- **Why:** Oral corrective feedback d = 0.57 immediate and 0.76 delayed, and prompts beat recasts in classrooms ([Lyster & Saito 2010](https://doi.org/10.1017/S0272263109990520)). Speak and Duolingo roleplay show the format engages.
- **Subjects:** H&L (languages)
- **Fit:** A prompt mode, plus a `<fix>` block (one correction per line: `wrong => right | reason`) rendered as chips attached to the previous student message. Corrected forms feed `<remember>` cards.
- **Latency:** Same as normal turns.
- **Effort:** S–M
- **Risks:** Over-correction kills fluency. Cap it at 1–2 fixes per turn and prioritize the target structures. Voice comes later.

### 17. Code tracer (Python Tutor style)
- **Student:** A "Step through" button on any exercise shows the current line, variables, and call frames, forward and backward. A "predict the output" mode hides the output until the student commits a guess.
- **Why:** Program visualization is widely used ([Guo 2013](https://pg.ucsd.edu/publications/Online-Python-Tutor-web-based-program-visualization_SIGCSE-2013.pdf)). Predict before running, as in PRIMM ([Ulster study](https://pure.ulster.ac.uk/en/publications/primm-and-proper-authentic-investigation-in-he-introductory-progr/)). Same mechanism as #3. The evidence is moderate: high adoption, fewer RCTs.
- **Subjects:** Prog
- **Fit:** Python uses `sys.settrace` inside Pyodide (already loaded). JS needs instrumentation (harder). Rendered as a side panel, not a new block.
- **Latency:** None (client, after Pyodide loads).
- **Effort:** M (Python), L (with JS)
- **Risks:** Becomes a passive debugger. Default to predict mode.

---

## 6. Ranking

Impact estimates are my own, from the evidence strength above and how well each idea fits Maestro. Latency: "none" means no model call is added.

| Rank | Tool | Impact | Effort | Latency | Notes |
|---|---|---|---|---|---|
| 1 | Spaced review queue + warm-up | High | M | None (hides cold start) | Ships a minimal ledger (#7) |
| 2 | Confidence-tap submit | Med | S | None | Feeds the FSRS grades |
| 3 | Predict-first checkpoints | Med–High | S | None | Turns explainers from watching into thinking |
| 4 | Worked → faded + math checking | High | M | Faster | `expr` checking helps every math quiz |
| 5 | Live parameters on board | High (M&S) | M | None | Goal check is mandatory |
| 6 | Teach-it-back | Med–High | S | Same | The cheapest next win after the top 5 |
| 7 | Mastery ledger (full) | High (enabler) | M | +~150 tokens | Prerequisite for 8 and 9 |
| 8 | Misconception tags | Med | S | None | |
| 9 | Interleaved mixed practice | Med–High | S | None | Needs #7 |
| 10 | Nudge hint ladder | Med | S | Rung 1 instant | |
| 11 | Parsons problems | Med (Prog) | S | None | |
| 12 | Session arc + calm streaks | Med | S–M | None | Retention of *users* |
| 13 | Brain-dump wrap-up | Med | S | One turn | |
| 14 | Photo of handwritten work | Med (M&S) | S–M | Some | Abuse guard needed |
| 15 | Compare / find-the-error | Med | S | None | |
| 16 | Language roleplay + fixes | Med (H&L) | S–M | Same | |
| 17 | Code tracer | Med (Prog) | M–L | None | |

**Top 5 for v1.1, one line each**

1. **Spaced review queue + warm-up.** It has the strongest evidence of any technique and it's the biggest gap today: nothing carries over between sessions. It's also model-free, so it's instant.
2. **Confidence-tap submit.** It's nearly free to build, it fixes the "felt like I knew it" problem, and it makes both the scheduler and the tutor smarter.
3. **Predict-first checkpoints.** A small DSL addition that turns Maestro's most passive tool, the explainer, into retrieval.
4. **Worked → faded examples with math checking.** It's how novices learn procedures best, and in-browser checking removes round trips and model grading errors.
5. **Live parameters on the board.** It serves "hands-on" learners with real manipulation tied to a goal. It's client-only and builds on the board DSL.

If v1.1 must be smaller, ship 1–3 first (one M and two S), then 4–5. Teach-it-back (#6) is the best swap-in if a cheap conversational feature is wanted sooner.

## 7. Deliberately NOT building

1. **A "show solution" button or homework photo-solver.** Unguarded answers cut exam scores 17% ([Bastani 2025](https://doi.org/10.1073/pnas.2422633122)). Substituting AI for the student's work lowers understanding ([Lehmann et al.](https://arxiv.org/abs/2409.09047)). About 47% of student AI use is already answer-seeking ([Anthropic 2025](https://www.anthropic.com/news/anthropic-education-report-how-university-students-use-claude)). Keep the existing per-point "just tell me", followed by a re-test.
2. **"Learning style" profiles** ("I'm a visual learner" mode). There's no evidence that matching instruction to a style helps ([Pashler et al. 2008](https://pubmed.ncbi.nlm.nih.gov/26162104/)). Instead, choose the representation by content (a diagram for structure, doing for skills, recall for memory, which the prompt already says). Give *everyone* multiple representations, and let preferences shape engagement, not the core method.
3. **Competitive or speed gamification:** leaderboards, timers, hearts or lives, XP for volume, loss-aversion streak notifications. These reward speed and guessing over understanding. Students game hints ([Baker](https://learninganalytics.upenn.edu/ryanbaker/PSCS-gaming-v6.pdf)) and guess to finish quickly (seen in [Eedi's EEF evaluation](https://educationendowmentfoundation.org.uk/projects-and-evaluation/projects/diagnostic-questions)). Expected rewards can crowd out interest ([Deci et al. 1999](https://doi.org/10.1037/0033-2909.125.6.627)). They also add clutter.

*Also skip, for now:* long auto-generated narrated "video lectures" (passive, illusion of competence, slow), tutor-written session summaries or notes to reread (rereading and summaries are low utility; a student brain dump is better), and decorative mascots or animation (seductive details).

## 8. Quick wins in the tutor prompt (no UI)

These are small, but each costs prompt tokens (and therefore latency). Add them only if they replace weaker lines.

- **Guess first:** ask the student to predict or guess before teaching anything new, even when they can't know.
- **Work only from what the student has done.** Khan's version of this rule halved answer giveaways.
- **A correct worked example before any erroneous one.** Comparison comes after basic success.
- **In mixed practice, ask "which idea applies?" before "solve".**
- **No decoration on boards.** Every element must carry meaning (coherence).
- **A correct answer on a "Guess" doesn't count toward mastery** (once #2 ships).

## 9. Open questions and uncertainties

- **Prompt size vs time to first token.** Each new block adds syntax to a system prompt sent every session. I don't know how much this matters with the Claude Code CLI (prompt caching may absorb it). Measure before and after, and put mode-specific rules (teach-back, roleplay) in addenda that load only when the mode is active.
- **Card quality.** LLM-written review cards can be shallow or wrong. Student editing helps, but expect to iterate on card-writing rules (Matuschak's prompt-writing guidance is a good source).
- **Image latency and accuracy** for photo input are unmeasured.
- **Effect sizes.** Most are lab-based with short delays. Field effects of AI tutors cluster near 0.1–0.4 SD. Treat the rankings as direction, not prediction.
- **Uptake.** The Khanmigo result suggests students may skip review and help features. Make the review the default session opener rather than a separate tab, and measure uptake.
- **Vetted content.** Licensing banks of misconception questions (for example Eedi via MCP) is unexplored.
