// Model + thinking picker shown under the composer and the start input, plus the one-line
// suggestion when what the student typed fits different settings better.

import { memo, useCallback, useId, useMemo, useState } from "react";
import { EFFORT_OPTIONS, MODEL_OPTIONS } from "../../shared/protocol";
import { suggestSettings, type Settings, type Suggestion } from "../lib/suggest";
import { usePopover } from "./hooks";
import { ChevronIcon, CloseIcon } from "./icons";

interface PickerProps {
  settings: Settings;
  onChange(patch: Partial<Settings>): void;
}

export const SettingsPicker = memo(function SettingsPicker({ settings, onChange }: PickerProps) {
  const [open, setOpen] = useState(false);
  const { buttonRef, panelRef } = usePopover(open, setOpen);
  const id = useId();
  const model = MODEL_OPTIONS.find((o) => o.id === settings.model) ?? MODEL_OPTIONS[1]!;
  const effort = EFFORT_OPTIONS.find((o) => o.id === settings.effort) ?? EFFORT_OPTIONS[0]!;

  return (
    <div className="picker">
      <button
        ref={buttonRef}
        type="button"
        className="picker-button"
        aria-expanded={open}
        aria-controls={open ? `${id}-panel` : undefined}
        aria-label={`Model: ${model.label}. Thinking: ${effort.label}. Change`}
        onClick={() => setOpen(!open)}
      >
        <span className="picker-model">{model.label}</span>
        <span className="picker-effort">{effort.label}</span>
        <ChevronIcon />
      </button>
      {open && (
        <div ref={panelRef} id={`${id}-panel`} className="popover picker-panel" role="dialog" aria-label="Model and thinking">
          <fieldset>
            <legend>Model</legend>
            {MODEL_OPTIONS.map((o) => (
              <label key={o.id} className="option">
                <input type="radio" name={`${id}-model`} checked={o.id === settings.model} onChange={() => onChange({ model: o.id })} />
                <span className="option-text">
                  <span className="option-label">{o.label}</span>
                  <span className="option-note">{o.note}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <fieldset>
            <legend>Thinking</legend>
            {EFFORT_OPTIONS.map((o) => (
              <label key={o.id} className="option">
                <input type="radio" name={`${id}-effort`} checked={o.id === settings.effort} onChange={() => onChange({ effort: o.id })} />
                <span className="option-text">
                  <span className="option-label">{o.label}</span>
                  <span className="option-note">{o.note}</span>
                </span>
              </label>
            ))}
          </fieldset>
        </div>
      )}
    </div>
  );
});

// Suggestions the student dismissed stay dismissed for this page load.
const dismissed = new Set<string>();

/** The suggestion to show for `text`, honoring dismissals. `kinds` limits which kinds may show. */
export function useSuggestion(text: string, settings: Settings, kinds: Suggestion["kind"][]) {
  const [tick, setTick] = useState(0);
  const { model, effort } = settings;
  const kindKey = kinds.join();
  const suggestion = useMemo(() => {
    const s = suggestSettings(text, { model, effort });
    return s && kindKey.split(",").includes(s.kind) && !dismissed.has(s.reason) ? s : null;
  }, [text, model, effort, kindKey, tick]);
  const dismiss = useCallback((s: Suggestion) => {
    dismissed.add(s.reason);
    setTick((n) => n + 1);
  }, []);
  return { suggestion, dismiss };
}

export function SuggestionLine({
  suggestion,
  onApply,
  onDismiss,
}: {
  suggestion: Suggestion | null;
  onApply(s: Suggestion): void;
  onDismiss(s: Suggestion): void;
}) {
  return (
    <div className="suggestion" aria-live="polite">
      {suggestion && (
        <>
          <span>{suggestion.reason}</span>{" "}
          <button type="button" className="link-button" onClick={() => onApply(suggestion)}>
            Use it
          </button>
          <button type="button" className="icon-button tiny" aria-label="Dismiss suggestion" onClick={() => onDismiss(suggestion)}>
            <CloseIcon />
          </button>
        </>
      )}
    </div>
  );
}
