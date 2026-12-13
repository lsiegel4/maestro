// A well-behaved textarea for code: soft tabs (2 spaces for JS, 4 for Python),
// Shift+Tab outdents, Enter keeps indentation, Cmd/Ctrl+Enter runs. Edits go through
// execCommand("insertText") so native undo keeps working. Escape then Tab leaves the editor.
import { useId, useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { backspaceEdit, indentEdit, indentUnit, newlineEdit, outdentEdit, type TextEdit } from "./editor";
import { isMac } from "./common";

interface Props {
  value: string;
  onChange(value: string): void;
  /** "text" is a plain, wrapping prose area. */
  lang: "js" | "python" | "text";
  label: string;
  onRun?(): void;
  readOnly?: boolean;
}

function apply(ta: HTMLTextAreaElement, edit: TextEdit) {
  ta.setSelectionRange(edit.from, edit.to);
  let ok = false;
  try {
    ok = edit.insert ? document.execCommand("insertText", false, edit.insert) : edit.from === edit.to || document.execCommand("delete");
  } catch {
    ok = false;
  }
  if (!ok) {
    ta.setRangeText(edit.insert, edit.from, edit.to, "end");
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  }
  ta.setSelectionRange(edit.selStart, edit.selEnd);
}

export function CodeEditor({ value, onChange, lang, label, onRun, readOnly }: Props) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLPreElement>(null);
  const escaped = useRef(false);
  const helpId = useId();
  const code = lang !== "text";
  const lines = value.split("\n").length;

  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + (el.offsetHeight - el.clientHeight)}px`;
  }, [value]);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    if (e.nativeEvent.isComposing || readOnly) return;
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      onRun?.();
      return;
    }
    if (e.key === "Escape") {
      escaped.current = true;
      return;
    }
    const wasEscaped = escaped.current;
    escaped.current = false;
    if (!code) return;
    const unit = indentUnit(lang);
    const state = { value: el.value, start: el.selectionStart, end: el.selectionEnd };
    let edit: TextEdit | null = null;
    if (e.key === "Tab" && !wasEscaped && !e.altKey && !e.metaKey && !e.ctrlKey) edit = e.shiftKey ? outdentEdit(state, unit) : indentEdit(state, unit);
    else if (e.key === "Enter" && !e.shiftKey && !e.altKey) edit = newlineEdit(state, unit, lang);
    else if (e.key === "Backspace" && !e.altKey && !e.metaKey && !e.ctrlKey) edit = backspaceEdit(state, unit);
    if (!edit) return;
    e.preventDefault();
    apply(el, edit);
  };

  return (
    <div className={code ? "mb-editor" : "mb-editor mb-editor-text"}>
      {code && (
        <pre className="mb-gutter" ref={gutter} aria-hidden="true">
          {Array.from({ length: lines }, (_, i) => i + 1).join("\n")}
        </pre>
      )}
      <textarea
        ref={ta}
        className={code ? "mb-code" : "mb-prose"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        onScroll={(e) => {
          if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop;
        }}
        aria-label={label}
        aria-describedby={helpId}
        readOnly={readOnly}
        spellCheck={!code}
        autoCapitalize={code ? "off" : undefined}
        autoCorrect={code ? "off" : undefined}
        autoComplete="off"
        wrap={code ? "off" : "soft"}
        rows={code ? 6 : 5}
        placeholder={code ? undefined : "Write your answer or working here"}
      />
      <span id={helpId} className="mb-sr">
        {code
          ? `Tab indents, Shift Tab outdents. Press Escape, then Tab, to leave the editor. ${isMac ? "Command" : "Control"} Enter runs the tests.`
          : "Your answer is sent to the tutor."}
      </span>
    </div>
  );
}
