import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { attachMaterial, chatMaterialsDir, clearStaging, describeToolUse, hasMaterials, materialNote, removeChatMaterials, savePage, slugify } from "./materials.js";

let home: string;
const prevHome = process.env.MAESTRO_HOME;
const JPEG = "data:image/jpeg;base64,/9j/4AAQ";
const ID = "0b6f6a52-2d1e-4b7e-9c1a-3e7d2f9c1a00";

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "maestro-materials-"));
  process.env.MAESTRO_HOME = home;
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  if (prevHome === undefined) delete process.env.MAESTRO_HOME;
  else process.env.MAESTRO_HOME = prevHome;
});

const upload = (id: string, name: string, pages: number, skip?: number) => {
  for (let p = 1; p <= pages; p++) if (p !== skip) savePage(id, name, p, pages, `Text of page ${p}`, JPEG);
};

describe("materials", () => {
  it("moves a fully uploaded file into the chat's folder, page by page", () => {
    upload(ID, "Unit 4 Homework.pdf", 2);
    expect(hasMaterials("s1")).toBe(false);
    const m = attachMaterial("s1", { id: ID, name: "Unit 4 Homework.pdf", pages: 2 });
    expect(m).toEqual({ name: "Unit 4 Homework.pdf", pages: 2, dir: join(chatMaterialsDir("s1"), "unit-4-homework") });
    expect(hasMaterials("s1")).toBe(true);
    expect(readdirSync(m!.dir).sort()).toEqual(["manifest.json", "page-01.jpg", "page-01.txt", "page-02.jpg", "page-02.txt"]);
    expect(readFileSync(join(m!.dir, "page-02.txt"), "utf8")).toBe("Text of page 2");
    expect(readFileSync(join(m!.dir, "page-01.jpg")).subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    // A retried message finds it again; a second file with the same name gets its own folder.
    expect(attachMaterial("s1", { id: ID, name: "x", pages: 2 })?.dir).toBe(m!.dir);
    upload("1b6f6a52-2d1e-4b7e-9c1a-3e7d2f9c1a00", "Unit 4 Homework.pdf", 1);
    expect(attachMaterial("s1", { id: "1b6f6a52-2d1e-4b7e-9c1a-3e7d2f9c1a00", name: "x", pages: 1 })?.dir).toBe(`${m!.dir}-2`);
  });

  it("refuses a file with missing pages or a different page count", () => {
    upload(ID, "a.pdf", 3, 2);
    expect(attachMaterial("s1", { id: ID, name: "a.pdf", pages: 3 })).toBeUndefined();
    savePage(ID, "a.pdf", 2, 3, "", JPEG);
    expect(attachMaterial("s1", { id: ID, name: "a.pdf", pages: 4 })).toBeUndefined();
    expect(attachMaterial("s1", { id: ID, name: "a.pdf", pages: 3 })).toBeDefined();
  });

  it("tells the tutor where the pages are", () => {
    expect(materialNote([{ name: "notes.pdf", pages: 1, dir: "/m/s1/notes" }])).toBe(
      "[material] The student added notes.pdf (1 page). Its pages are in /m/s1/notes/: page-01.txt is page 1's text, page-01.jpg is its image.",
    );
    expect(materialNote([])).toBe("");
  });

  it("describes what the tutor is reading", () => {
    upload(ID, "Unit 4 Homework.pdf", 2);
    const dir = attachMaterial("s1", { id: ID, name: "x", pages: 2 })!.dir;
    expect(describeToolUse("s1", "Read", { file_path: join(dir, "page-04.jpg") })).toBe("Reading Unit 4 Homework.pdf, page 4");
    expect(describeToolUse("s1", "Grep", { pattern: "Problem 7", path: dir })).toBe("Searching Unit 4 Homework.pdf");
    expect(describeToolUse("s1", "Grep", { pattern: "x", path: chatMaterialsDir("s1") })).toBe("Searching your files");
    expect(describeToolUse("s1", "Read", { file_path: "/etc/hosts" })).toBe("Reading your file");
  });

  it("slugs names safely and never touches folders outside the root", () => {
    expect(slugify("../../Évaluation finale (v2).PDF")).toBe("evaluation-finale-v2");
    expect(slugify("...pdf")).toBe("file");
    expect(() => chatMaterialsDir("../x")).toThrow();
    removeChatMaterials("../../x");
    expect(hasMaterials("../x")).toBe(false);
  });

  it("removes a chat's files, and leftover uploads at startup", () => {
    upload(ID, "a.pdf", 1);
    attachMaterial("s1", { id: ID, name: "a.pdf", pages: 1 });
    upload("2b6f6a52-2d1e-4b7e-9c1a-3e7d2f9c1a00", "b.pdf", 1);
    removeChatMaterials("s1");
    expect(hasMaterials("s1")).toBe(false);
    clearStaging();
    expect(existsSync(join(home, "materials", ".staging"))).toBe(false);
  });
});
