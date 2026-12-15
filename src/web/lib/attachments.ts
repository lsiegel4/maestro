// Reading what the student attaches, in the browser. Photos are shrunk to a size the model
// reads well. PDFs are split into each page's text and a picture of the page with PDF.js,
// which loads only when a PDF is first attached.

import { MAX_PDF_PAGES } from "../../shared/protocol";

/** Longest edge the model uses at full detail; bigger images only cost upload time. */
const PHOTO_EDGE = 1568;
const PAGE_EDGE = 1500;
const PAGE_TEXT_MAX = 30_000;
export const PDF_MAX_BYTES = 50 * 1024 * 1024;

function canvasOf(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't draw images.");
  // JPEG has no transparency: paint white first so transparent areas don't turn black.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  return { canvas, ctx };
}

/** A photo or screenshot as a JPEG data URL, at most PHOTO_EDGE px on its longest side. */
export async function shrinkPhoto(file: Blob): Promise<string> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    throw new Error("This browser can't open that image. Try a JPEG or PNG.");
  }
  const scale = Math.min(1, PHOTO_EDGE / Math.max(bmp.width, bmp.height));
  const { canvas, ctx } = canvasOf(Math.max(1, Math.round(bmp.width * scale)), Math.max(1, Math.round(bmp.height * scale)));
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return canvas.toDataURL("image/jpeg", 0.85);
}

export interface PdfPage {
  text: string;
  /** JPEG data URL of the rendered page. */
  image: string;
}

/** Each page's text (in reading order, line breaks kept) and a JPEG of the page. */
export async function readPdf(file: Blob, onProgress?: (done: number, total: number) => void): Promise<PdfPage[]> {
  if (file.size > PDF_MAX_BYTES) throw new Error("That PDF is over 50 MB. Split it or attach just the pages you need.");
  const [pdfjs, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  let doc: Awaited<typeof task.promise>;
  try {
    doc = await task.promise;
  } catch (err) {
    void task.destroy();
    const name = (err as { name?: string })?.name;
    throw new Error(name === "PasswordException" ? "That PDF is password-protected." : "Couldn't read that PDF.");
  }
  try {
    if (doc.numPages > MAX_PDF_PAGES) {
      throw new Error(`That PDF has ${doc.numPages} pages; the limit is ${MAX_PDF_PAGES}. Attach the part you're working on.`);
    }
    const pages: PdfPage[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const text = content.items
        .map((it) => ("str" in it ? it.str + (it.hasEOL ? "\n" : "") : ""))
        .join("")
        .replace(/[ \t]+\n/g, "\n")
        .trim()
        .slice(0, PAGE_TEXT_MAX);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: PAGE_EDGE / Math.max(base.width, base.height) });
      const { canvas } = canvasOf(Math.round(viewport.width), Math.round(viewport.height));
      await page.render({ canvas, viewport }).promise;
      pages.push({ text, image: canvas.toDataURL("image/jpeg", 0.8) });
      page.cleanup();
      onProgress?.(i, doc.numPages);
    }
    return pages;
  } finally {
    void task.destroy();
  }
}

export const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
export const isImage = (f: File) => f.type.startsWith("image/");
