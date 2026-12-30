# Maestro

A tutor that teaches instead of telling. Maestro runs on your computer and uses your own Claude Code login. It asks questions, lets you work things out, and never just hands you the answer.

## What it does

- **Socratic lessons** in math and science, programming, and humanities and languages. Start from a topic, or from a problem you're stuck on.
- **Teaching tools instead of walls of text:** a chalkboard with drawings, step-by-step animations, your photos and pictures from Wikipedia, quizzes (typed math is graded by value, so 1/2 and 0.5 both count), JavaScript and Python exercises that run in the browser, worked examples with steps left for you, "predict first" questions, and explaining an idea back to a confused classmate.
- **Spaced review:** ideas come back just before you'd forget them, each time in a situation you haven't seen. You answer in your own words and the tutor tells you whether you've got it; if you miss one, you can talk it through. After 7, 30 and 90 days you see your first answer next to today's.
- **Memory:** the tutor sees a short summary of your past lessons and mistakes, and a skill map tracks your progress.
- **Mastery check:** a short final check on a topic, with no hints. Pass it and the topic is mastered, with its ideas still coming back in reviews; miss something and you go back to just that part.
- **While you wait:** connect Claude Code, and Maestro asks one question about your own project while Claude works on it. You guess first, talk it through for as long as you like, then see how your guess compares with what Claude did. It only reads projects you say yes to.
- **Your own material:** attach photos and PDFs, or give the tutor read-only access to a code folder so it can teach from your own projects.
- **Voice typing:** speak instead of typing. Your speech is turned into text on your computer (English only for now).
- **Your choice of speed:** Haiku, Sonnet or Opus, and how long the tutor thinks before it answers.

## Install

You need:

- [Node.js](https://nodejs.org) 22.13 or newer (with nvm: `nvm use`)
- [Claude Code](https://code.claude.com) and a Claude plan that includes it. If you're not signed in, Maestro starts Claude Code's own sign-in for you.

Then:

```sh
git clone https://github.com/lsiegel4/maestro.git
cd maestro
npm install
npm run build
npm start
```

Open http://127.0.0.1:4317 in your browser. So far Maestro has been tested on macOS with Chrome.

Lessons use your Claude plan's usage limits, like any Claude Code session. If you use an Anthropic API key instead of a plan, you pay for what you use.

To update: `git pull`, `npm install`, `npm run build`, then `npm start`. Found a problem? [Open an issue](https://github.com/lsiegel4/maestro/issues).

For development, `npm run dev` runs the server and a live-reloading UI at http://localhost:5317.

## Your data

Maestro keeps your chats, review cards and files on your computer, in `~/.maestro` (set `MAESTRO_HOME` to move it). What you share in a lesson, including files the tutor reads, goes to Claude through Claude Code, like any Claude Code session. If you connect Claude Code for questions while you wait, the same goes for the prompts you send in projects you said yes to, and for the project files Maestro reads there. Your voice never leaves your computer. When the tutor looks up a picture, the name of a Wikipedia article is sent to Wikipedia. Python exercises download Python for the browser from jsDelivr, and voice typing downloads its speech model (about 109 MB) from GitHub the first time you use the mic. Maestro never sees your Claude password or login tokens.

## Credits

Voice typing runs on your computer with:

- [Parakeet TDT-CTC 110M](https://huggingface.co/nvidia/parakeet-tdt_ctc-110m) by NVIDIA, licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Maestro downloads sherpa-onnx's int8 ONNX conversion of it the first time you use the mic.
- [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (Apache 2.0) to run it.
- [Silero VAD](https://github.com/snakers4/silero-vad) (MIT) to find the pauses.

Created in [T3 Code](https://t3.codes).

Maestro is an independent project, not made or endorsed by Anthropic.

## License

[MIT](LICENSE)
