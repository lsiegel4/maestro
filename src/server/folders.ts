// Folders on the student's computer (usually code projects) that they share with one chat.
// The tutor may read and search them, never change them; secret files are kept out by deny
// rules on the command line (see buildClaudeArgs). A chat's shared folders are listed in
// folders.json in its materials folder. Deleting the chat forgets them; the folders are untouched.

import { execFile, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join, parse, relative, sep } from "node:path";
import type { SharedFolder } from "../shared/protocol.js";
import { maestroHome } from "./config.js";
import { chatMaterialsDir, hasMaterials } from "./materials.js";

/** Folders in the home folder that hold keys and settings rather than projects. */
const PRIVATE_HOME_DIRS = [".ssh", ".aws", ".gnupg", ".claude", ".config", ".docker", ".kube", ".azure", "Library", "AppData"];

/** True when `path` is `dir` or inside it. */
export function isInside(path: string, dir: string): boolean {
  const rel = relative(dir, path);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * Resolves a folder the student picked or typed, or says why it can't be shared: whole drives,
 * the home folder and the folders above it, private settings folders and Maestro's own folder.
 */
export function checkFolder(raw: string, home = homedir(), ownDir = maestroHome()): { folder: SharedFolder } | { error: string } {
  let p = raw.trim().replace(/^(["'])(.*)\1$/, "$2").trim();
  if (!p) return { error: "Type the folder's path." };
  if (p === "~" || p.startsWith("~/") || p.startsWith("~\\")) p = join(home, p.slice(1));
  if (!isAbsolute(p)) return { error: "Type the folder's full path, starting from the top of the drive." };
  try {
    p = realpathSync(p);
  } catch {
    return { error: "Couldn't find that folder." };
  }
  if (!statSync(p).isDirectory()) return { error: "That's a file. Choose the folder it's in." };
  const homeDir = real(home);
  if (p === parse(p).root || isInside(homeDir, p)) return { error: "That would share your whole home folder. Choose a project folder instead." };
  const own = real(ownDir);
  if (isInside(p, own) || isInside(own, p)) return { error: "That's Maestro's own folder. Choose a project folder instead." };
  if (PRIVATE_HOME_DIRS.some((d) => isInside(p, join(homeDir, d)))) return { error: "That folder holds private settings. Choose a project folder instead." };
  try {
    readdirSync(p);
  } catch {
    return { error: "Maestro isn't allowed to open that folder." };
  }
  return { folder: { path: p, name: basename(p) || p } };
}

// ---- the system's folder picker ----

const PROMPT = "Choose a folder to share with your tutor";

const WINDOWS_PICKER = [
  "Add-Type -AssemblyName System.Windows.Forms",
  "[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false",
  "$owner = New-Object System.Windows.Forms.Form",
  "$owner.TopMost = $true",
  "$d = New-Object System.Windows.Forms.FolderBrowserDialog",
  `$d.Description = '${PROMPT}'`,
  "$d.ShowNewFolderButton = $false",
  "if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.SelectedPath) } else { exit 2 }",
].join("\n");

/** The command that shows the folder picker, or undefined where there isn't one (Linux for now). */
export interface PickerCommand {
  bin: string;
  args: string[];
  /** The exit code that means the student cancelled. */
  cancelCode: number;
}

export function folderPickerCommand(platform: NodeJS.Platform = process.platform): PickerCommand | undefined {
  if (platform === "darwin") {
    // `activate` brings the dialog in front of the browser. Cancel exits 1 ("User canceled").
    return { bin: "osascript", args: ["-e", "activate", "-e", `POSIX path of (choose folder with prompt "${PROMPT}")`], cancelCode: 1 };
  }
  if (platform === "win32") {
    // Windows Forms dialogs need a single-threaded apartment (-STA).
    const encoded = Buffer.from(WINDOWS_PICKER, "utf16le").toString("base64");
    return { bin: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand", encoded], cancelCode: 2 };
  }
  return undefined;
}

/** noPicker: the student types the path instead (error says why, when the picker failed). */
export type PickResult = { path: string } | { cancelled: true } | { noPicker: true; error?: string } | { error: string };

const PICK_TIMEOUT_MS = 10 * 60_000;
let picker: ChildProcess | undefined;

/** Shows the folder picker on this computer and waits for the student. One at a time.
 *  (Tests pass a stand-in command, or null for a system without a picker.) */
export function pickFolder(cmd: PickerCommand | null = folderPickerCommand() ?? null): Promise<PickResult> {
  if (!cmd) return Promise.resolve({ noPicker: true });
  if (picker) return Promise.resolve({ error: "The folder window is already open. It may be behind your browser." });
  return new Promise((resolve) => {
    picker = execFile(cmd.bin, cmd.args, { timeout: PICK_TIMEOUT_MS, maxBuffer: 1 << 16, encoding: "utf8" }, (err, stdout) => {
      picker = undefined;
      const path = String(stdout).trim();
      if (!err && path) return resolve({ path });
      // A non-zero exit puts the exit code in err.code (a number); a timeout or
      // cancelFolderPick() sets err.killed.
      const e = err as { code?: unknown; killed?: boolean } | null;
      if (e?.killed || e?.code === cmd.cancelCode) return resolve({ cancelled: true });
      resolve({ noPicker: true, error: "Couldn't open the folder window. Type the folder's path instead." });
    });
  });
}

/** Closes the folder picker, if one is open (the student gave up on it in the browser). */
export function cancelFolderPick(): void {
  picker?.kill();
}

// ---- a chat's shared folders ----

const FOLDERS_FILE = "folders.json";

export function sharedFolders(sessionId: string): SharedFolder[] {
  if (!hasMaterials(sessionId)) return [];
  try {
    const list = JSON.parse(readFileSync(join(chatMaterialsDir(sessionId), FOLDERS_FILE), "utf8")) as SharedFolder[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** Adds folders to the chat's list (a folder already there stays once). */
export function shareFolders(sessionId: string, folders: SharedFolder[]): void {
  const list = sharedFolders(sessionId);
  for (const f of folders) if (!list.some((x) => x.path === f.path)) list.push(f);
  const dir = chatMaterialsDir(sessionId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, FOLDERS_FILE), JSON.stringify(list, null, 2));
}

/** Everything the chat's tutor may read: its attached files and the shared folders still there. */
export function readableDirs(sessionId: string): string[] {
  if (!hasMaterials(sessionId)) return [];
  return [chatMaterialsDir(sessionId), ...sharedFolders(sessionId).map((f) => f.path).filter((p) => existsSync(p))];
}

/** The hidden note telling the tutor about folders the student just shared. */
export function folderNote(folders: SharedFolder[]): string {
  return folders.map((f) => `[folder] The student shared their folder "${f.name}" at ${f.path}/. You may read and search it; you can't change it.`).join("\n");
}

/** What the student sees while the tutor works in a shared folder, e.g. "Reading app/src/main.js". */
export function describeFolderToolUse(folders: SharedFolder[], tool: string, input: Record<string, unknown>): string | undefined {
  const path = [input.file_path, input.path, input.pattern].find((v): v is string => typeof v === "string" && isAbsolute(v));
  if (!path) return undefined;
  const folder = folders.find((f) => isInside(path, f.path));
  if (!folder) return undefined;
  const rel = relative(folder.path, path).split(sep).join("/");
  if (tool === "Read") return `Reading ${rel ? `${folder.name}/${rel}` : folder.name}`;
  if (tool === "Grep") return `Searching ${folder.name}`;
  return `Looking through ${folder.name}`;
}
