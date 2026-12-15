// Photos and PDFs the student attaches before sending: an attach button, paste and drag and
// drop, and a tray of what's attached. Photos are shrunk and PDFs read into pages right away,
// so sending is instant.

import { useCallback, useRef, useState } from "react";
import { MAX_PHOTOS, type MessageMeta } from "../../shared/protocol";
import { isImage, isPdf, readPdf, shrinkPhoto, type PdfPage } from "../lib/attachments";
import { uploadFiles } from "../store/actions";
import { makeNotice, useStore } from "../store/store";
import { CloseIcon, FileIcon, PaperclipIcon } from "./icons";

export type Draft =
  | { kind: "photo"; id: string; name: string; dataUrl: string }
  | { kind: "pdf"; id: string; name: string; done: number; total: number; pages?: PdfPage[] };

const tell = (text: string) => useStore.setState({ notice: makeNotice(text) });

export function useAttachments() {
  const [items, setItems] = useState<Draft[]>([]);
  // Mirrors items for checks inside async adds (state is stale there).
  const live = useRef<Draft[]>([]);
  const update = useCallback((fn: (prev: Draft[]) => Draft[]) => {
    setItems((prev) => (live.current = fn(prev)));
  }, []);

  const add = useCallback(
    (files: File[]) => {
      for (const file of files) {
        const id = crypto.randomUUID();
        if (isPdf(file)) {
          update((prev) => [...prev, { kind: "pdf", id, name: file.name, done: 0, total: 0 }]);
          readPdf(file, (done, total) => update((prev) => prev.map((d) => (d.id === id && d.kind === "pdf" ? { ...d, done, total } : d))))
            .then((pages) => update((prev) => prev.map((d) => (d.id === id && d.kind === "pdf" ? { ...d, pages, done: pages.length, total: pages.length } : d))))
            .catch((err: Error) => {
              update((prev) => prev.filter((d) => d.id !== id));
              tell(err.message || "Couldn't read that PDF.");
            });
        } else if (isImage(file)) {
          if (live.current.filter((d) => d.kind === "photo").length >= MAX_PHOTOS) {
            tell(`Up to ${MAX_PHOTOS} photos per message.`);
            continue;
          }
          shrinkPhoto(file)
            .then((dataUrl) => update((prev) => [...prev, { kind: "photo", id, name: file.name || "Photo", dataUrl }]))
            .catch((err: Error) => tell(err.message));
        } else {
          tell("You can attach photos and PDFs.");
        }
      }
    },
    [update],
  );

  const remove = useCallback((id: string) => update((prev) => prev.filter((d) => d.id !== id)), [update]);
  const clear = useCallback(() => update(() => []), [update]);
  const reading = items.some((d) => d.kind === "pdf" && !d.pages);

  /** Uploads attached PDFs' pages and returns the message meta, or null if not connected. */
  const toMeta = useCallback((): MessageMeta | undefined | null => {
    const now = live.current;
    const images = now.flatMap((d) => (d.kind === "photo" ? [d.dataUrl] : []));
    const pdfs = now.flatMap((d) => (d.kind === "pdf" && d.pages ? [{ id: d.id, name: d.name, pages: d.pages }] : []));
    const files = pdfs.length ? uploadFiles(pdfs) : [];
    if (files === null) return null;
    if (!images.length && !files.length) return undefined;
    return { ...(images.length ? { images } : {}), ...(files.length ? { files } : {}) };
  }, []);

  /** Paste (images from the clipboard) and drag and drop, for the field the student types in. */
  const [dragging, setDragging] = useState(false);
  const dropProps = {
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      setDragging(true);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
    },
    onDrop: (e: React.DragEvent) => {
      if (!e.dataTransfer.files.length) return;
      e.preventDefault();
      setDragging(false);
      add([...e.dataTransfer.files]);
    },
  };
  const onPaste = (e: React.ClipboardEvent) => {
    const files = [...e.clipboardData.files];
    // Text copied from Word or a spreadsheet often comes with a picture of itself: paste the text.
    if (!files.length || e.clipboardData.getData("text/plain")) return;
    e.preventDefault();
    add(files);
  };

  return { items, add, remove, clear, reading, toMeta, dragging, dropProps, onPaste };
}

export function AttachButton({ onFiles, disabled }: { onFiles: (files: File[]) => void; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        className="composer-attach"
        aria-label="Attach a photo or PDF"
        title="Attach a photo or PDF"
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        <PaperclipIcon />
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*,application/pdf,.pdf"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])];
          e.currentTarget.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}

export function AttachmentTray({ items, onRemove }: { items: Draft[]; onRemove: (id: string) => void }) {
  if (!items.length) return null;
  return (
    <ul className="attach-tray" aria-label="Attached">
      {items.map((d) => (
        <li key={d.id} className={`attach-item ${d.kind}`}>
          {d.kind === "photo" ? (
            <img src={d.dataUrl} alt={d.name} />
          ) : (
            <>
              <FileIcon />
              <span className="attach-name">{d.name}</span>
              <span className="attach-meta" role="status">
                {d.pages ? pageCount(d.pages.length) : d.total ? `Reading ${d.done} of ${d.total}…` : "Opening…"}
              </span>
            </>
          )}
          <button type="button" className="attach-remove" aria-label={`Remove ${d.name}`} onClick={() => onRemove(d.id)}>
            <CloseIcon />
          </button>
        </li>
      ))}
    </ul>
  );
}

export const pageCount = (n: number) => (n === 1 ? "1 page" : `${n} pages`);
