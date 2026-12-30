// Adds Maestro's plugin to the student's Claude Code, or takes it out again, with Claude Code's own
// `claude plugin` commands. The plugin only tells Maestro when a prompt is sent and when Claude is done.

import { execFile } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PLUGIN = "maestro@maestro";
/** claude-plugin/ in Maestro's folder, whether we run from dist/server or src/server. */
const PLUGIN_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../claude-plugin");

export interface ClaudeCli {
  bin: string;
  env: NodeJS.ProcessEnv;
}

function run({ bin, env }: ClaudeCli, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(bin, ["plugin", ...args], { env, timeout: 60_000, maxBuffer: 1 << 20, windowsHide: true }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr || stdout || err.message).trim().split("\n").at(-1)));
      else resolve(String(stdout));
    });
  });
}

export async function pluginInstalled(cli: ClaudeCli): Promise<boolean> {
  const list = JSON.parse(await run(cli, ["list", "--json"])) as { id: string; enabled: boolean }[];
  return list.some((p) => p.id === PLUGIN && p.enabled);
}

export async function installPlugin(cli: ClaudeCli): Promise<void> {
  await run(cli, ["marketplace", "add", PLUGIN_DIR]);
  await run(cli, ["install", PLUGIN]);
}

/** Removing the marketplace also removes its plugin. */
export async function removePlugin(cli: ClaudeCli): Promise<void> {
  await run(cli, ["marketplace", "remove", "maestro"]);
}
