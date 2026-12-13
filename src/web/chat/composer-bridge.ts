// The composer keeps its text local (an uncontrolled textarea) so typing never touches
// the global store. Other parts of the UI reach it through this small bridge:
// "/" focuses it, the board's "Send drawing" takes its text along.

export interface ComposerApi {
  focus(): void;
  /** Returns the current text and clears the field. */
  take(): string;
}

let current: ComposerApi | null = null;

export const composerBridge = {
  register(api: ComposerApi): () => void {
    current = api;
    return () => {
      if (current === api) current = null;
    };
  },
  focus(): void {
    current?.focus();
  },
  take(): string {
    return current?.take() ?? "";
  },
};

export function isEditable(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const type = (el as HTMLInputElement).type;
    return !["button", "checkbox", "radio", "submit", "reset", "range", "color", "file"].includes(type);
  }
  return (el as HTMLElement).isContentEditable === true;
}
