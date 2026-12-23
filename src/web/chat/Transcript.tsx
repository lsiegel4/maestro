// The conversation. The list subscribes only to the ordered id list; each row subscribes
// to its own message, so a streaming delta re-renders exactly one row.

import { memo, useEffect, useState } from "react";
import type { BlockSegment, Segment } from "../../shared/blocks";
import type { ChatMessage } from "../../shared/protocol";
import { countRender } from "../lib/dev";
import { Markdown } from "../lib/markdown";
import { retryLastTurn } from "../store/actions";
import { segmentsOf, selectAwaitingReply } from "../store/derive";
import { useStore } from "../store/store";
import { BoardChip, Choices, InteractiveBlock, RememberNote, SkillsNote, VerdictCard } from "./blocks";
import { useStickToBottom } from "./hooks";
import { pageCount } from "./Attachments";
import { DownIcon, FileIcon, FolderIcon } from "./icons";

export const CARET = <span className="caret" aria-hidden="true" />;

export function Transcript() {
  countRender("Transcript");
  const ids = useStore((s) => s.messageIds);
  const pending = useStore((s) => s.pending);
  const awaiting = useStore(selectAwaitingReply);
  const loading = useStore((s) => s.loading);
  const { scrollRef, contentRef, showJump, stick } = useStickToBottom();
  const lastId = ids[ids.length - 1];

  // Sending something always brings the conversation back to the bottom.
  useEffect(() => {
    if (pending) stick();
  }, [pending, stick]);

  return (
    <div className="transcript-wrap">
      <div ref={scrollRef} className="transcript" role="region" aria-label="Conversation" tabIndex={0}>
        <div ref={contentRef} className="transcript-inner">
          {loading && ids.length === 0 && <p className="quiet loading-note">Opening chat…</p>}
          {ids.map((id) => (
            <MessageRow key={id} id={id} isLast={id === lastId && !pending} />
          ))}
          {pending && <StudentMessage text={pending.text} meta={pending.meta} />}
          {awaiting && <Waiting />}
        </div>
      </div>
      {showJump && (
        <button type="button" className="jump" onClick={stick}>
          <DownIcon /> Latest
        </button>
      )}
    </div>
  );
}

const MessageRow = memo(function MessageRow({ id, isLast }: { id: string; isLast: boolean }) {
  countRender(`row:${id}`);
  const m = useStore((s) => s.messages[id]);
  if (!m) return null;
  return m.role === "user" ? <StudentMessage text={m.text} meta={m.meta} /> : <TutorMessage m={m} isLast={isLast} />;
});

// ---------------------------------------------------------------- tutor

function TutorMessage({ m, isLast }: { m: ChatMessage; isLast: boolean }) {
  const streaming = m.status === "streaming";
  const segs = segmentsOf(m);
  const lastSeg = segs[segs.length - 1];
  let blocksBefore = 0;

  return (
    <article className="msg tutor" data-streaming={streaming || undefined} aria-busy={streaming || undefined}>
      {segs.length === 0 && streaming && <WaitingLine />}
      {segs.map((seg) => {
        if (seg.kind === "text") {
          const tail = streaming && seg === lastSeg;
          return <Markdown key={`t${blocksBefore}`} text={seg.text} streaming={tail} tail={tail ? CARET : undefined} />;
        }
        blocksBefore++;
        return <SegmentBlock key={`b${seg.index}`} seg={seg} m={m} isLast={isLast} />;
      })}
      {streaming && lastSeg?.kind === "block" && <p className="caret-line">{CARET}</p>}
      {streaming && segs.length > 0 && <ActivityLine />}
      {m.status === "error" && <ReplyError error={m.error} canRetry={isLast} />}
      {m.status === "interrupted" && <p className="msg-note">Stopped.</p>}
    </article>
  );
}

function SegmentBlock({ seg, m, isLast }: { seg: BlockSegment; m: ChatMessage; isLast: boolean }) {
  switch (seg.tag) {
    case "board":
    case "explainer":
      return <BoardChip boardKey={`${m.id}:${seg.index}`} />;
    case "quiz":
    case "exercise":
    case "worked":
    case "teachback":
    case "mastery":
      return <InteractiveBlock kind={seg.tag} messageId={m.id} seg={seg} />;
    case "verdict":
      return <VerdictCard messageId={m.id} index={seg.index} isLast={isLast && m.status !== "streaming"} />;
    case "choices":
      return isLast && seg.closed ? <Choices body={seg.body} disabled={m.status === "streaming"} /> : null;
    case "skills":
      return seg.closed ? <SkillsNote body={seg.body} /> : null;
    case "remember":
      return seg.closed && !seg.truncated ? <RememberNote body={seg.body} /> : null;
  }
}

function ReplyError({ error, canRetry }: { error?: string; canRetry: boolean }) {
  return (
    <div className="msg-error" role="alert">
      <p>
        This reply stopped early{error ? `: ${error.replace(/\.$/, "")}` : ""}.
        {canRetry ? " Sending your last message again usually fixes it." : ""}
      </p>
      {canRetry && (
        <button type="button" className="button small" onClick={retryLastTurn}>
          Try again
        </button>
      )}
    </div>
  );
}

const WAIT_NOTES = ["Thinking it over", "Planning the next step", "Still thinking. Press Esc to stop."];

/**
 * Before the first token: a blinking caret, then a quiet note. The note appears as soon as
 * the model starts reasoning (so the pause reads as deliberate), or after a while regardless.
 */
function WaitingLine() {
  const thinking = useStore((s) => !!(s.currentId && s.status[s.currentId]?.thinking));
  const activity = useStore((s) => (s.currentId ? s.status[s.currentId]?.activity : undefined));
  const [stage, setStage] = useState(0);
  useEffect(() => {
    const timers = [setTimeout(() => setStage(1), 2500), setTimeout(() => setStage(2), 8000), setTimeout(() => setStage(3), 20000)];
    return () => timers.forEach(clearTimeout);
  }, []);
  const shown = Math.max(stage, thinking ? 1 : 0);
  return (
    <p className="waiting">
      {CARET}
      {activity ? (
        <span className="waiting-note" key={activity}>
          {activity}…
        </span>
      ) : shown > 0 && (
        <span className="waiting-note" key={shown}>
          {WAIT_NOTES[shown - 1]}
        </span>
      )}
    </p>
  );
}

/** What the tutor is reading, when it looks something up after it started writing. */
function ActivityLine() {
  const activity = useStore((s) => (s.currentId ? s.status[s.currentId]?.activity : undefined));
  if (!activity) return null;
  return (
    <p className="waiting">
      <span className="waiting-note" key={activity}>
        {activity}…
      </span>
    </p>
  );
}

function Waiting() {
  return (
    <div className="msg tutor">
      <WaitingLine />
    </div>
  );
}

// ---------------------------------------------------------------- student

const SKETCH_PREFIX = "[sketch] The student drew on the board.";

const StudentMessage = memo(function StudentMessage({ text, meta }: { text: string; meta?: ChatMessage["meta"] }) {
  if (meta?.kind === "quiz-result" || meta?.kind === "exercise-result" || meta?.kind === "mastery-result") {
    return (
      <div className="msg student">
        <p className="record">{meta.display ?? (meta.kind === "quiz-result" ? "Answered the quiz" : "Submitted the exercise")}</p>
      </div>
    );
  }
  if (meta?.kind === "sketch") {
    const extra = text.startsWith(SKETCH_PREFIX) ? text.slice(SKETCH_PREFIX.length).trim() : "";
    return (
      <div className="msg student">
        <div className="bubble sketch">
          {meta.image && <img src={meta.image} alt="Your drawing on the board" width={200} height={120} loading="lazy" decoding="async" />}
          <p className="sketch-caption">{extra || meta.display || "Sent a drawing"}</p>
        </div>
      </div>
    );
  }
  const shown = meta?.display ?? text;
  const attached = !!(meta?.images?.length || meta?.files?.length || meta?.folders?.length);
  return (
    <div className="msg student">
      {attached && (
        <div className="attached">
          {meta?.images?.map((src, i) => <img key={i} className="attached-photo" src={src} alt="Your photo" loading="lazy" decoding="async" />)}
          {meta?.files?.map((f) => (
            <span key={f.id} className="attached-file">
              <FileIcon />
              <span className="attach-name">{f.name}</span>
              <span className="attach-meta">{pageCount(f.pages)}</span>
            </span>
          ))}
          {meta?.folders?.map((f) => (
            <span key={f.path} className="attached-file" title={f.path}>
              <FolderIcon />
              <span className="attach-name">{f.name}</span>
              <span className="attach-meta">Folder</span>
            </span>
          ))}
        </div>
      )}
      {(shown || !attached) && <p className="bubble">{shown}</p>}
    </div>
  );
});

/** For screen readers: the reply as plain text plus what can be done with it. */
export function describeReply(segs: Segment[]): string {
  const parts: string[] = [];
  for (const s of segs) {
    if (s.kind === "text") parts.push(s.text.replace(/[*_`$#]/g, "").trim());
    else if (s.tag === "quiz") parts.push("There is a quick quiz.");
    else if (s.tag === "exercise") parts.push("There is an exercise.");
    else if (s.tag === "worked") parts.push("There is a worked example to step through.");
    else if (s.tag === "teachback") parts.push("You're asked to explain it to a classmate.");
    else if (s.tag === "mastery") parts.push("There is a mastery check you can take.");
    else if (s.tag === "verdict") parts.push("Your mastery check is marked.");
    else if (s.tag === "board" || s.tag === "explainer") parts.push(s.attrs.predict ? "Make a prediction to see the board." : "The board was updated.");
    else if (s.tag === "choices") {
      const opts = s.body.split("\n").map((x) => x.trim()).filter(Boolean);
      if (opts.length) parts.push(`Quick replies: ${opts.join(", ")}.`);
    }
  }
  const text = parts.join(" ");
  return text.length > 700 ? text.slice(0, 700) + "…" : text;
}
