// Runs before `npm run dev` and `npm start`: an older Node crashes later with an unclear error.
import { readFileSync } from "node:fs";

const { engines } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const needed = engines.node.replace(">=", "");
const [major, minor] = needed.split(".").map(Number);
const [m, n] = process.versions.node.split(".").map(Number);
if (m < major || (m === major && n < minor)) {
  console.error(`\nMaestro needs Node ${needed} or newer. This is Node ${process.versions.node}.\nWith nvm, run this and try again:\n\n  nvm use\n`);
  process.exit(1);
}
