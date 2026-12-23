// Skill map: a compact progress control in the header that opens the full map.
// When a level changes during the chat, a quiet one-time note appears next to it.

import { useEffect, useRef, useState } from "react";
import { askMastery, setSkillsOpen } from "../store/actions";
import { LEVEL_MEANING, selectBusy, selectMastery, selectSkillMap, type SkillMap as SkillMapData } from "../store/derive";
import { useStore } from "../store/store";
import { LevelPips } from "./blocks";
import { usePopover } from "./hooks";

const SOLID = 4;

function describeChange(prev: SkillMapData, next: SkillMapData): string | null {
  const changed = next.skills.filter((sk) => {
    const old = prev.skills.find((o) => o.name === sk.name);
    return old && old.level !== sk.level;
  });
  if (changed.length === 0) return null;
  if (changed.length > 1) return `${changed.length} skills changed`;
  const sk = changed[0]!;
  const old = prev.skills.find((o) => o.name === sk.name)!;
  return `${sk.name} went ${sk.level > old.level ? "up" : "down"} to ${sk.level}`;
}

export function SkillMapButton() {
  const map = useStore(selectSkillMap);
  const sessionId = useStore((s) => s.currentId);
  const open = useStore((s) => s.skillsOpen);
  const { buttonRef, panelRef } = usePopover(open, setSkillsOpen);
  const mastered = useStore((s) => !!selectMastery(s).at(-1)?.mastered);
  const cantAsk = useStore((s) => s.checking || selectBusy(s));
  const [cue, setCue] = useState<{ text: string; n: number } | null>(null);
  const prev = useRef({ sessionId, map });

  useEffect(() => {
    const p = prev.current;
    prev.current = { sessionId, map };
    if (p.sessionId !== sessionId || !p.map || !map || p.map === map) return;
    const text = describeChange(p.map, map);
    if (text) setCue((c) => ({ text, n: (c?.n ?? 0) + 1 }));
  }, [map, sessionId]);

  useEffect(() => {
    if (!cue) return;
    const t = setTimeout(() => setCue(null), 6000);
    return () => clearTimeout(t);
  }, [cue]);

  // Close the map when switching chats.
  useEffect(() => setSkillsOpen(false), [sessionId]);

  if (!map) return null;
  const n = map.skills.length;
  const solid = map.skills.filter((s) => s.level >= SOLID).length;
  const progress = map.skills.reduce((sum, s) => sum + Math.min(s.level, SOLID), 0) / (SOLID * n);
  const topic = map.topic ?? "Skills";

  return (
    <div className="skills-anchor">
      <span className="skills-cue" role="status">
        {cue && <span key={cue.n}>{cue.text}</span>}
      </span>
      <button
        ref={buttonRef}
        type="button"
        className="skills-button"
        aria-expanded={open}
        aria-label={`Skill map for ${topic}: ${mastered ? "mastered" : `${solid} of ${n} skills solid`}. ${open ? "Close" : "Open"}`}
        onClick={() => setSkillsOpen(!open)}
      >
        <span className="skills-topic">{topic}</span>
        <span className="meter" aria-hidden="true">
          <span className="meter-fill" style={{ transform: `scaleX(${progress})` }} />
        </span>
        <span className="skills-count" aria-hidden="true">
          {mastered ? "Mastered" : `${solid}/${n}`}
        </span>
      </button>
      {open && (
        <div ref={panelRef} className="popover skills-panel" role="dialog" aria-label={`Skill map for ${topic}`}>
          <h2 className="skills-title">{topic}</h2>
          <p className="skills-sub">
            {solid} of {n} solid. A skill is solid at 4, when you can do it on your own.
          </p>
          <ul className="skills-list">
            {map.skills.map((sk) => (
              <li key={sk.name} className="skill">
                <span className="skill-name">{sk.name}</span>
                <LevelPips level={sk.level} />
                <span className="skill-meaning">{LEVEL_MEANING[sk.level]}</span>
              </li>
            ))}
          </ul>
          <div className="skills-foot">
            <button type="button" className="button small" disabled={cantAsk} onClick={askMastery}>
              {mastered ? "Take the check again" : "Take the mastery check"}
            </button>
            <button type="button" className="text-button" onClick={() => setSkillsOpen(false)}>
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
