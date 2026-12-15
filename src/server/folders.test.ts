import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cancelFolderPick, checkFolder, describeFolderToolUse, folderNote, folderPickerCommand, isInside, pickFolder, readableDirs, shareFolders, sharedFolders } from "./folders.js";
import { chatMaterialsDir, removeChatMaterials } from "./materials.js";

let base: string;
let home: string;
let own: string;
let project: string;
const prevHome = process.env.MAESTRO_HOME;

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "maestro-folders-")));
  home = join(base, "home");
  own = join(home, ".maestro");
  project = join(home, "code", "app");
  mkdirSync(join(project, "src"), { recursive: true });
  writeFileSync(join(project, "src", "main.js"), "console.log(1);\n");
  for (const d of [own, join(home, ".ssh"), join(home, "Library", "Keychains"), join(home, ".t3", "projects", "maestro")]) mkdirSync(d, { recursive: true });
  process.env.MAESTRO_HOME = own;
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
  if (prevHome === undefined) delete process.env.MAESTRO_HOME;
  else process.env.MAESTRO_HOME = prevHome;
});

const check = (raw: string) => checkFolder(raw, home, own);
const errorOf = (raw: string) => {
  const r = check(raw);
  return "error" in r ? r.error : undefined;
};

describe("checkFolder", () => {
  it("resolves a project folder typed in different ways", () => {
    const want = { folder: { path: project, name: "app" } };
    expect(check(project)).toEqual(want);
    expect(check(`  "${project}/" `)).toEqual(want);
    expect(check("~/code/app")).toEqual(want);
    expect(check(join(home, "code", "..", "code", "app"))).toEqual(want);
    // Projects in a hidden folder that isn't private are fine.
    expect(check(join(home, ".t3", "projects", "maestro"))).toEqual({ folder: { path: join(home, ".t3", "projects", "maestro"), name: "maestro" } });
  });

  it("says what's wrong with a path that isn't a folder", () => {
    expect(errorOf("")).toMatch(/Type the folder's path/);
    expect(errorOf("code/app")).toMatch(/full path/);
    expect(errorOf(join(home, "nope"))).toMatch(/Couldn't find/);
    expect(errorOf(join(project, "src", "main.js"))).toMatch(/That's a file/);
  });

  it("refuses whole drives, the home folder and above, private folders and Maestro's own", () => {
    for (const p of ["/", home, "~", base, join(project, "..", "..", "..")]) expect(errorOf(p)).toMatch(/whole home folder/);
    for (const p of [own, join(own, "materials")]) {
      mkdirSync(p, { recursive: true });
      expect(errorOf(p)).toMatch(/Maestro's own folder/);
    }
    for (const p of [join(home, ".ssh"), join(home, "Library", "Keychains")]) expect(errorOf(p)).toMatch(/private settings/);
  });

  it("follows links to where they lead before checking", () => {
    symlinkSync(home, join(base, "to-home"));
    expect(errorOf(join(base, "to-home"))).toMatch(/whole home folder/);
    symlinkSync(project, join(base, "to-app"));
    expect(check(join(base, "to-app"))).toEqual({ folder: { path: project, name: "app" } });
  });

  it("refuses a folder that holds Maestro's own folder elsewhere", () => {
    const elsewhere = join(base, "data");
    mkdirSync(join(elsewhere, "maestro"), { recursive: true });
    expect(checkFolder(elsewhere, home, join(elsewhere, "maestro"))).toEqual({ error: expect.stringMatching(/Maestro's own folder/) });
  });
});

describe("isInside", () => {
  it("compares whole path parts", () => {
    expect(isInside("/a/b/c", "/a/b")).toBe(true);
    expect(isInside("/a/b", "/a/b")).toBe(true);
    expect(isInside("/a/bc", "/a/b")).toBe(false);
    expect(isInside("/a", "/a/b")).toBe(false);
    expect(isInside("/a/b/..c", "/a/b")).toBe(true);
  });
});

describe("folder picker", () => {
  it("uses osascript on a Mac and PowerShell on Windows, and nothing elsewhere", () => {
    const mac = folderPickerCommand("darwin")!;
    expect(mac.bin).toBe("osascript");
    expect(mac.args.join(" ")).toMatch(/POSIX path of \(choose folder with prompt "[^"]+"\)/);
    const win = folderPickerCommand("win32")!;
    expect(win.bin).toBe("powershell.exe");
    expect(win.args.slice(0, 4)).toEqual(["-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand"]);
    const script = Buffer.from(win.args[4]!, "base64").toString("utf16le");
    expect(script).toMatch(/FolderBrowserDialog/);
    expect(script).toMatch(/exit 2/);
    expect(win.cancelCode).toBe(2);
    expect(folderPickerCommand("linux")).toBeUndefined();
  });

  // Stand-ins for the picker: no window opens.
  it("answers the picked path, a cancel, or a fallback to typing", async () => {
    expect(await pickFolder({ bin: "echo", args: ["/Users/me/code/app/"], cancelCode: 1 })).toEqual({ path: "/Users/me/code/app/" });
    expect(await pickFolder({ bin: "false", args: [], cancelCode: 1 })).toEqual({ cancelled: true });
    expect(await pickFolder({ bin: "false", args: [], cancelCode: 2 })).toEqual({ noPicker: true, error: expect.stringMatching(/Type the folder's path/) });
    expect(await pickFolder({ bin: "no-such-picker-here", args: [], cancelCode: 1 })).toEqual({ noPicker: true, error: expect.any(String) });
    expect(await pickFolder(null)).toEqual({ noPicker: true });
  });

  it("opens one window at a time and closes it when the student gives up", async () => {
    cancelFolderPick(); // nothing open: no-op
    const open = pickFolder({ bin: "sleep", args: ["30"], cancelCode: 1 });
    expect(await pickFolder({ bin: "echo", args: ["/x"], cancelCode: 1 })).toEqual({ error: expect.stringMatching(/already open/) });
    cancelFolderPick();
    expect(await open).toEqual({ cancelled: true });
    expect(await pickFolder({ bin: "echo", args: ["/x"], cancelCode: 1 })).toEqual({ path: "/x" });
  });
});

describe("a chat's shared folders", () => {
  it("are listed once each, readable with the chat's files, and forgotten with the chat", () => {
    expect(sharedFolders("s1")).toEqual([]);
    expect(readableDirs("s1")).toEqual([]);
    const app = { path: project, name: "app" };
    shareFolders("s1", [app]);
    shareFolders("s1", [app, { path: join(base, "gone"), name: "gone" }]);
    expect(sharedFolders("s1")).toEqual([app, { path: join(base, "gone"), name: "gone" }]);
    // A folder that has since moved is left out of what the tutor may read.
    expect(readableDirs("s1")).toEqual([chatMaterialsDir("s1"), project]);
    expect(sharedFolders("s2")).toEqual([]);
    removeChatMaterials("s1");
    expect(sharedFolders("s1")).toEqual([]);
    // The student's folder itself is never touched.
    expect(check(project)).toEqual({ folder: app });
  });

  it("tells the tutor where a folder is and shows the student what it's reading", () => {
    const app = { path: project, name: "app" };
    expect(folderNote([app])).toBe(`[folder] The student shared their folder "app" at ${project}/. You may read and search it; you can't change it.`);
    expect(folderNote([])).toBe("");
    expect(describeFolderToolUse([app], "Read", { file_path: join(project, "src", "main.js") })).toBe("Reading app/src/main.js");
    expect(describeFolderToolUse([app], "Grep", { pattern: "useState", path: project })).toBe("Searching app");
    expect(describeFolderToolUse([app], "Glob", { pattern: "**/*.js", path: join(project, "src") })).toBe("Looking through app");
    expect(describeFolderToolUse([app], "Glob", { pattern: `${project}/**/*.ts` })).toBe("Looking through app");
    expect(describeFolderToolUse([app], "Read", { file_path: "/etc/hosts" })).toBeUndefined();
    expect(describeFolderToolUse([app], "Grep", { pattern: "x" })).toBeUndefined();
  });
});
