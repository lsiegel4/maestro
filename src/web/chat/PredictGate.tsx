// Predict first: covers a board or explainer until the student commits to a guess.
// Committing to an answer before seeing the result makes the result stick (right or wrong).

import { useId, useState, type FormEvent } from "react";
import { MdInline } from "../blocks/Md";
import type { BoardEntry } from "../store/derive";

export function PredictGate({ entry, onLock }: { entry: BoardEntry; onLock(prediction: string): void }) {
  const { question, options } = entry.predict!;
  const [text, setText] = useState("");
  const id = useId();

  function submit(e: FormEvent) {
    e.preventDefault();
    if (text.trim()) onLock(text);
  }

  return (
    <div className="predict-gate" role="group" aria-labelledby={`${id}-q`}>
      <p className="predict-kicker">Predict first</p>
      <p className="predict-question" id={`${id}-q`}>
        <MdInline text={question} />
      </p>
      {options.length ? (
        <div className="predict-options">
          {options.map((o) => (
            <button key={o} type="button" className="predict-option" onClick={() => onLock(o)}>
              <MdInline text={o} />
            </button>
          ))}
        </div>
      ) : (
        <form className="predict-form" onSubmit={submit}>
          <input
            className="predict-input"
            aria-label="Your prediction"
            placeholder="Your guess"
            maxLength={200}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button type="submit" className="predict-option" disabled={!text.trim()}>
            Lock it in
          </button>
        </form>
      )}
      <p className="predict-note">Commit to a guess, then see what happens.</p>
    </div>
  );
}
