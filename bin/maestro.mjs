#!/usr/bin/env node
// `npx maestro`: start the built local server and open the UI in the default browser.
import { spawn } from "node:child_process";

const { runMain } = await import(new URL("../dist/server/index.js", import.meta.url).href);
const { url } = await runMain();

const [cmd, args] =
  process.platform === "darwin" ? ["open", [url]]
  : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]]
  : ["xdg-open", [url]];
spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => console.log(`Open ${url} in your browser.`)).unref();
