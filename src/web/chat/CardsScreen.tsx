// The Cards screen: every recall card, by topic. Practice a topic, several, or a saved group
// (practice never moves the review schedule); fix or delete a card; mark a topic done, which
// takes its cards out of the warm-up review but keeps them.

import { useEffect, useRef, useState, type FormEvent } from "react";
import { MAX_FIELD, MAX_GROUP_NAME, type CardInfo } from "../../shared/review";
import { cardMeta, cardsOfTopics, defaultGroupName, groupTopics, topicMeta, type Topic } from "../lib/cards";
import { deleteCard, deleteGroup, editCard, pauseTopic, saveGroup, startPractice } from "../store/actions";
import { shortDate } from "../lib/time";
import { useStore } from "../store/store";
import { useNow } from "./hooks";
import { ChevronIcon, CloseIcon, PencilIcon, TrashIcon } from "./icons";
import { Review } from "./Review";

/** How long "Card deleted. Undo" stays before the card is really deleted. */
const UNDO_MS = 6000;

export function CardsScreen() {
  const practice = useStore((s) => s.practice);
  if (practice) {
    return (
      <main className="start">
        <Review key={practice.round} cards={practice.cards} rest={practice.rest} practice />
      </main>
    );
  }
  return <CardList />;
}

function CardList() {
  const deck = useStore((s) => s.deck);
  const now = useNow(60_000);
  const deletes = usePendingDeletes();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());

  if (!deck) return <main className="start" aria-busy="true" />;

  const live = deck.cards.filter((c) => !deletes.ids.has(c.id));
  const topics = groupTopics(deck.cards, deck.paused, deck.mastered);
  const liveTopics = groupTopics(live, deck.paused, deck.mastered);
  const pickedTopics = topics.filter((t) => picked.has(t.key));
  const toggle = (set: ReadonlySet<string>, key: string) => {
    const next = new Set(set);
    if (!next.delete(key)) next.add(key);
    return next;
  };

  return (
    <main className="start">
      <div className="deck">
        <header className="deck-head">
          <h1 className="deck-title">Cards</h1>
          {live.length > 0 && (
            <p className="deck-sub">
              {live.length} {live.length === 1 ? "card" : "cards"} in {liveTopics.length} {liveTopics.length === 1 ? "topic" : "topics"}
            </p>
          )}
        </header>

        {deck.cards.length === 0 && (
          <p className="deck-empty">No cards yet. During lessons your tutor saves the key ideas as cards, and they show up here.</p>
        )}

        {deck.groups.length > 0 && (
          <div className="deck-groups" role="group" aria-label="Your groups">
            <span className="deck-groups-label">Your groups</span>
            {deck.groups.map((g) => {
              const cards = cardsOfTopics(live, g.topics);
              return (
                <span key={g.id} className="deck-group">
                  <button
                    type="button"
                    className="deck-group-open"
                    disabled={!cards.length}
                    title={`Practice ${g.topics.join(", ")}`}
                    onClick={() => startPractice(cards)}
                  >
                    {g.name}
                    <span className="deck-group-count"> · {cards.length}</span>
                  </button>
                  <button type="button" className="deck-group-delete" aria-label={`Delete the group ${g.name}`} onClick={() => deleteGroup(g.id)}>
                    <CloseIcon />
                  </button>
                </span>
              );
            })}
          </div>
        )}

        {topics.map((t) => (
          <TopicSection
            key={t.key}
            topic={t}
            now={now}
            open={open.has(t.key)}
            picked={picked.has(t.key)}
            deletes={deletes}
            onToggle={() => setOpen(toggle(open, t.key))}
            onPick={() => setPicked(toggle(picked, t.key))}
          />
        ))}

        {pickedTopics.length > 0 && (
          <PickedBar topics={pickedTopics} cards={cardsOfTopics(live, pickedTopics.map((t) => t.name))} onClear={() => setPicked(new Set())} />
        )}
      </div>
    </main>
  );
}

function TopicSection({
  topic,
  now,
  open,
  picked,
  deletes,
  onToggle,
  onPick,
}: {
  topic: Topic;
  now: number;
  open: boolean;
  picked: boolean;
  deletes: PendingDeletes;
  onToggle(): void;
  onPick(): void;
}) {
  const live = topic.cards.filter((c) => !deletes.ids.has(c.id));
  const listId = `deck-cards-${encodeURIComponent(topic.key)}`;
  return (
    <section className="deck-topic" data-paused={topic.paused || undefined} aria-label={topic.name}>
      <div className="deck-topic-row">
        <input type="checkbox" className="deck-check" checked={picked} onChange={onPick} aria-label={`Pick ${topic.name} to practice with other topics`} />
        <button type="button" className="deck-topic-open" aria-expanded={open} aria-controls={listId} onClick={onToggle}>
          <span className="deck-topic-text">
            <span className="deck-topic-name">
              {topic.name}
              {topic.masteredAt && <span className="deck-tag done">Mastered {shortDate(topic.masteredAt, now)}</span>}
            </span>
            <span className="deck-topic-meta">{topicMeta(live, topic.paused, now)}</span>
          </span>
          <span className="deck-chevron" data-open={open || undefined}>
            <ChevronIcon />
          </span>
        </button>
        <div className="deck-topic-actions">
          <button type="button" className="button small" disabled={!live.length} onClick={() => startPractice(live)}>
            Practice
          </button>
          <button
            type="button"
            className="button small"
            title={topic.paused ? "Put its cards back in your warm-up review" : "Done with this topic: its cards leave your warm-up review but are kept"}
            onClick={() => pauseTopic(topic.name, !topic.paused)}
          >
            {topic.paused ? "Bring back" : "Done"}
          </button>
        </div>
      </div>
      {open && (
        <ul className="deck-cards" id={listId}>
          {topic.cards.map((c) =>
            deletes.ids.has(c.id) ? (
              <DeletedRow key={c.id} onUndo={() => deletes.undo(c.id)} />
            ) : (
              <CardRow key={c.id} card={c} paused={topic.paused} now={now} onDelete={() => deletes.remove(c.id)} />
            ),
          )}
        </ul>
      )}
    </section>
  );
}

function CardRow({ card, paused, now, onDelete }: { card: CardInfo; paused: boolean; now: number; onDelete(): void }) {
  const [shown, setShown] = useState(false);
  const [editing, setEditing] = useState(false);
  const editRef = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);

  useEffect(() => {
    if (!editing && wasEditing.current) editRef.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  if (editing) return <CardEditor card={card} onDone={() => setEditing(false)} />;
  return (
    <li className="deck-card">
      <div className="deck-card-body">
        <p className="deck-q">
          {card.front}
          {card.forgot && <span className="deck-tag">Missed last time</span>}
        </p>
        {shown ? (
          <p className="deck-a">{card.back}</p>
        ) : (
          <button type="button" className="deck-reveal" onClick={() => setShown(true)}>
            Show answer
          </button>
        )}
        <p className="deck-card-meta">{cardMeta(card, paused, now)}</p>
      </div>
      <div className="deck-card-tools">
        <button ref={editRef} type="button" className="icon-button tiny" aria-label="Edit card" title="Edit" onClick={() => setEditing(true)}>
          <PencilIcon />
        </button>
        <button type="button" className="icon-button tiny" aria-label="Delete card" title="Delete" onClick={onDelete}>
          <TrashIcon />
        </button>
      </div>
    </li>
  );
}

function CardEditor({ card, onDone }: { card: CardInfo; onDone(): void }) {
  const [front, setFront] = useState(card.front);
  const [back, setBack] = useState(card.back);
  const changed = front.trim() !== card.front || back.trim() !== card.back;
  const ok = !!front.trim() && !!back.trim() && changed;

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (ok) editCard(card.id, front.trim(), back.trim());
    onDone();
  };

  return (
    <li className="deck-card editing">
      <form
        className="deck-edit"
        onSubmit={save}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.stopPropagation();
          onDone();
        }}
      >
        <label className="deck-field-label">
          Question
          <textarea className="deck-field" value={front} maxLength={MAX_FIELD} rows={2} autoFocus onChange={(e) => setFront(e.target.value)} />
        </label>
        <label className="deck-field-label">
          Answer
          <textarea className="deck-field" value={back} maxLength={MAX_FIELD} rows={2} onChange={(e) => setBack(e.target.value)} />
        </label>
        <div className="deck-edit-actions">
          <button type="submit" className="button small primary" disabled={!ok}>
            Save
          </button>
          <button type="button" className="button small" onClick={onDone}>
            Cancel
          </button>
        </div>
      </form>
    </li>
  );
}

function DeletedRow({ onUndo }: { onUndo(): void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <li className="deck-card deck-deleted" role="status">
      Card deleted.
      <button ref={ref} type="button" className="deck-undo" onClick={onUndo}>
        Undo
      </button>
    </li>
  );
}

function PickedBar({ topics, cards, onClear }: { topics: Topic[]; cards: CardInfo[]; onClear(): void }) {
  const [naming, setNaming] = useState<string | null>(null);
  const n = topics.length;

  if (naming !== null) {
    return (
      <form
        className="deck-bar"
        aria-label="Save these topics as a group"
        onSubmit={(e) => {
          e.preventDefault();
          if (!naming.trim()) return;
          saveGroup(naming.trim(), topics.map((t) => t.name));
          setNaming(null);
          onClear();
        }}
      >
        <input
          className="deck-bar-input"
          value={naming}
          maxLength={MAX_GROUP_NAME}
          aria-label="Group name"
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setNaming(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.stopPropagation();
            setNaming(null);
          }}
        />
        <button type="submit" className="button small light" disabled={!naming.trim()}>
          Save group
        </button>
        <button type="button" className="button small" onClick={() => setNaming(null)}>
          Cancel
        </button>
      </form>
    );
  }

  return (
    <div className="deck-bar" role="region" aria-label="Picked topics">
      <span className="deck-bar-text">
        {n} {n === 1 ? "topic" : "topics"} picked · {cards.length} {cards.length === 1 ? "card" : "cards"}
      </span>
      {n > 1 && (
        <button type="button" className="button small" onClick={() => setNaming(defaultGroupName(topics.map((t) => t.name)))}>
          Save as group
        </button>
      )}
      <button type="button" className="button small light" disabled={!cards.length} onClick={() => startPractice(cards)}>
        Practice {n === 1 ? "it" : "these"}
      </button>
      <button type="button" className="icon-button tiny" aria-label="Clear picked topics" onClick={onClear}>
        <CloseIcon />
      </button>
    </div>
  );
}

interface PendingDeletes {
  ids: ReadonlySet<string>;
  remove(id: string): void;
  undo(id: string): void;
}

/** A deleted card waits UNDO_MS before the server deletes it; leaving the screen deletes it at once. */
function usePendingDeletes(): PendingDeletes {
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  const drop = (id: string) =>
    setIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });

  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const [id, t] of pending) {
        clearTimeout(t);
        deleteCard(id);
      }
      pending.clear();
    };
  }, []);

  return {
    ids,
    remove(id) {
      if (timers.current.has(id)) return;
      timers.current.set(
        id,
        setTimeout(() => {
          timers.current.delete(id);
          deleteCard(id);
          drop(id);
        }, UNDO_MS),
      );
      setIds((prev) => new Set(prev).add(id));
    },
    undo(id) {
      clearTimeout(timers.current.get(id));
      timers.current.delete(id);
      drop(id);
    },
  };
}
