// What the student attaches before sending: photos, PDFs and code folders. An attach menu,
// paste and drag and drop, and a tray of what's attached. Photos are shrunk and PDFs read into
// pages right away, so sending is instant. Folders are chosen in the system's folder window
// (Maestro runs on the student's computer) or typed as a path.

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { MAX_FOLDERS, MAX_PHOTOS, type MessageMeta, type SharedFolder } from "../../shared/protocol";
import { isImage, isPdf, readPdf, shrinkPhoto, type PdfPage } from "../lib/attachments";
import { cancelFolderPick, checkFolder, pickFolder, uploadFiles } from "../store/actions";
import { makeNotice, useStore } from "../store/store";
import { usePopover } from "./hooks";
import { CloseIcon, FileIcon, FolderIcon, PaperclipIcon } from "./icons";

export type Draft =
  | { kind: "photo"; id: string; name: string; dataUrl: string }
  | { kind: "pdf"; id: string; name: string; done: number; total: number; pages?: PdfPage[] }
  /** No path yet: the folder window is open. */
  | { kind: "folder"; id: string; name: string; path?: string };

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
          tell("You can attach photos and PDFs. To share code, choose its folder from the paperclip menu.");
        }
      }
    },
    [update],
  );

  const remove = useCallback((id: string) => update((prev) => prev.filter((d) => d.id !== id)), [update]);
  const clear = useCallback(() => update(() => []), [update]);
  const reading = items.some((d) => (d.kind === "pdf" && !d.pages) || (d.kind === "folder" && !d.path));

  // ---- folders ----
  const [pathOpen, setPathOpen] = useState(false);
  const roomForFolder = () => {
    if (live.current.filter((d) => d.kind === "folder").length < MAX_FOLDERS) return true;
    tell(`Up to ${MAX_FOLDERS} folders per message.`);
    return false;
  };
  const addFolder = useCallback(
    (f: SharedFolder) => update((prev) => (prev.some((d) => d.kind === "folder" && d.path === f.path) ? prev : [...prev, { kind: "folder", id: crypto.randomUUID(), ...f }])),
    [update],
  );
  /** Opens the system's folder window; falls back to typing the path where there isn't one. */
  const chooseFolder = useCallback(async () => {
    if (live.current.some((d) => d.kind === "folder" && !d.path) || !roomForFolder()) return;
    const id = crypto.randomUUID();
    update((prev) => [...prev, { kind: "folder", id, name: "" }]);
    const r = await pickFolder();
    // The student may have given up on the window (its chip removed) while it was open.
    const wanted = live.current.some((d) => d.id === id);
    update((prev) => prev.filter((d) => d.id !== id));
    if (!wanted || !r || r.cancelled) return;
    if (r.folder) return addFolder(r.folder);
    if (r.error) tell(r.error);
    if (r.noPicker) setPathOpen(true);
  }, [update, addFolder]);
  /** Removes the "choose a folder" chip and closes the window it stands for. */
  const cancelPick = useCallback(
    (id: string) => {
      remove(id);
      cancelFolderPick();
    },
    [remove],
  );
  // Leaving the screen mid-pick closes the window too.
  useEffect(
    () => () => {
      if (live.current.some((d) => d.kind === "folder" && !d.path)) cancelFolderPick();
    },
    [],
  );
  const openPath = useCallback(() => roomForFolder() && setPathOpen(true), []);
  const closePath = useCallback(() => setPathOpen(false), []);

  /** Uploads attached PDFs' pages and returns the message meta, or null if not connected. */
  const toMeta = useCallback((): MessageMeta | undefined | null => {
    const now = live.current;
    const images = now.flatMap((d) => (d.kind === "photo" ? [d.dataUrl] : []));
    const pdfs = now.flatMap((d) => (d.kind === "pdf" && d.pages ? [{ id: d.id, name: d.name, pages: d.pages }] : []));
    const folders = now.flatMap((d) => (d.kind === "folder" && d.path ? [{ path: d.path, name: d.name }] : []));
    const files = pdfs.length ? uploadFiles(pdfs) : [];
    if (files === null) return null;
    if (!images.length && !files.length && !folders.length) return undefined;
    return { ...(images.length ? { images } : {}), ...(files.length ? { files } : {}), ...(folders.length ? { folders } : {}) };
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

  return { items, add, remove, clear, reading, toMeta, dragging, dropProps, onPaste, chooseFolder, cancelPick, addFolder, pathOpen, openPath, closePath };
}

export type Attachments = ReturnType<typeof useAttachments>;

/** The paperclip: a photo or PDF, a code folder from the folder window, or a typed folder path. */
export function AttachMenu({ attach, disabled }: { attach: Attachments; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const { buttonRef, panelRef } = usePopover(open, setOpen);
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const choose = (fn: () => unknown) => () => {
    setOpen(false);
    fn();
  };
  return (
    <div className="attach-menu">
      <button
        ref={buttonRef}
        type="button"
        className="composer-attach"
        aria-label="Attach a photo, PDF or code folder"
        title="Attach a photo, PDF or code folder"
        aria-expanded={open}
        aria-controls={open ? `${id}-panel` : undefined}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        <PaperclipIcon />
      </button>
      {open && (
        <div ref={panelRef} id={`${id}-panel`} className="popover attach-panel" role="dialog" aria-label="Attach">
          <button type="button" className="attach-option" onClick={choose(() => input.current?.click())}>
            <FileIcon />
            <span className="option-text">
              <span className="option-label">Photo or PDF</span>
              <span className="option-note">Homework, notes, a problem set</span>
            </span>
          </button>
          <button type="button" className="attach-option" onClick={choose(attach.chooseFolder)}>
            <FolderIcon />
            <span className="option-text">
              <span className="option-label">Code folder</span>
              <span className="option-note">Your tutor can read it, never change it</span>
            </span>
          </button>
          <button type="button" className="attach-option minor" onClick={choose(attach.openPath)}>
            Type a folder's path instead
          </button>
        </div>
      )}
      <input
        ref={input}
        type="file"
        accept="image/*,application/pdf,.pdf"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])];
          e.currentTarget.value = "";
          if (files.length) attach.add(files);
        }}
      />
    </div>
  );
}

/** What's attached, and the folder path box when it's open. */
export function AttachmentTray({ attach }: { attach: Attachments }) {
  const { items, remove, cancelPick } = attach;
  return (
    <>
      {items.length > 0 && (
        <ul className="attach-tray" aria-label="Attached">
          {items.map((d) =>
            d.kind === "folder" && !d.path ? (
              <PendingFolder key={d.id} onCancel={() => cancelPick(d.id)} />
            ) : (
              <li key={d.id} className={`attach-item ${d.kind}`}>
                {d.kind === "photo" ? (
                  <img src={d.dataUrl} alt={d.name} />
                ) : d.kind === "pdf" ? (
                  <>
                    <FileIcon />
                    <span className="attach-name">{d.name}</span>
                    <span className="attach-meta" role="status">
                      {d.pages ? pageCount(d.pages.length) : d.total ? `Reading ${d.done} of ${d.total}…` : "Opening…"}
                    </span>
                  </>
                ) : (
                  <>
                    <FolderIcon />
                    <span className="attach-name" title={d.path}>
                      {d.name}
                    </span>
                    <span className="attach-meta">Folder</span>
                  </>
                )}
                <button type="button" className="attach-remove" aria-label={`Remove ${d.name}`} onClick={() => remove(d.id)}>
                  <CloseIcon />
                </button>
              </li>
            ),
          )}
        </ul>
      )}
      {attach.pathOpen && <FolderPathBox onAdd={attach.addFolder} onClose={attach.closePath} />}
    </>
  );
}

/** While the folder window is open. It takes a second or two to appear (on a Mac, at least). */
function PendingFolder({ onCancel }: { onCancel: () => void }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setShown(true), 2000);
    return () => clearTimeout(t);
  }, []);
  return (
    <li className="attach-item folder">
      <FolderIcon />
      <span className="attach-meta" role="status">
        {shown ? "Choose a folder in the window that opened…" : "Opening the folder window…"}
      </span>
      <button type="button" className="attach-remove" aria-label="Stop choosing a folder" title="Close the folder window" onClick={onCancel}>
        <CloseIcon />
      </button>
    </li>
  );
}

const EXAMPLE_PATH = /Windows/.test(navigator.userAgent)
  ? "C:\\Users\\you\\code\\project"
  : /Mac/.test(navigator.userAgent)
    ? "/Users/you/code/project"
    : "/home/you/code/project";

/** Typing a folder's path: for computers without a folder window, or when it won't open. */
function FolderPathBox({ onAdd, onClose }: { onAdd: (f: SharedFolder) => void; onClose: () => void }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const errorId = useId();
  const share = async () => {
    if (!value.trim() || checking) return;
    setChecking(true);
    setError("");
    const r = await checkFolder(value);
    setChecking(false);
    if (!r) return;
    if (r.folder) {
      onAdd(r.folder);
      onClose();
    } else setError(r.error ?? "Couldn't share that folder.");
  };
  return (
    <div className="folder-path">
      <FolderIcon />
      <input
        className="folder-path-input"
        aria-label="Folder path"
        placeholder={EXAMPLE_PATH}
        value={value}
        autoFocus
        spellCheck={false}
        autoComplete="off"
        aria-invalid={!!error}
        aria-describedby={error ? errorId : undefined}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          // Inside the message form: Enter shares the folder rather than sending the message.
          if (e.key === "Enter") {
            e.preventDefault();
            void share();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }
        }}
      />
      <button type="button" className="folder-path-share" disabled={!value.trim() || checking} onClick={() => void share()}>
        Share
      </button>
      <button type="button" className="attach-remove" aria-label="Close the folder path box" onClick={onClose}>
        <CloseIcon />
      </button>
      {error && (
        <p id={errorId} className="folder-path-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export const pageCount = (n: number) => (n === 1 ? "1 page" : `${n} pages`);
