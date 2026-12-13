import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";

/**
 * Stick-to-bottom scrolling that never fights the reader.
 * - A ResizeObserver on the content pins the scroller to the bottom after layout (no thrash:
 *   it runs after layout, before paint, and only writes).
 * - Any upward intent (wheel up, touch drag, PageUp/Home/ArrowUp, scrollbar grab) unsticks
 *   immediately, before a smooth scroll could be overridden.
 * - Scrolling back down to the bottom sticks again.
 */
export function useStickToBottom(): {
  scrollRef: RefObject<HTMLDivElement | null>;
  contentRef: RefObject<HTMLDivElement | null>;
  showJump: boolean;
  stick: () => void;
} {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const [showJump, setShowJump] = useState(false);

  const setStuck = useCallback((v: boolean) => {
    if (stuck.current === v) return;
    stuck.current = v;
    setShowJump(!v);
  }, []);

  const stick = useCallback(() => {
    const el = scrollRef.current;
    setStuck(true);
    if (el) el.scrollTop = el.scrollHeight;
  }, [setStuck]);

  useEffect(() => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el || !content) return;
    let lastTop = el.scrollTop;
    let touchY = 0;

    const ro = new ResizeObserver(() => {
      if (stuck.current) el.scrollTop = el.scrollHeight;
      lastTop = el.scrollTop;
    });
    ro.observe(content);

    const onScroll = () => {
      const top = el.scrollTop;
      const dist = el.scrollHeight - top - el.clientHeight;
      if (dist <= 2 || (top > lastTop && dist < 24)) setStuck(true);
      else if (top < lastTop - 2 && dist > 24) setStuck(false);
      lastTop = top;
    };
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < 0) setStuck(false);
    };
    const onTouchStart = (e: TouchEvent) => {
      touchY = e.touches[0]?.clientY ?? 0;
    };
    const onTouchMove = (e: TouchEvent) => {
      // Finger moving down scrolls content up.
      if ((e.touches[0]?.clientY ?? 0) > touchY + 4) setStuck(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (["PageUp", "ArrowUp", "Home"].includes(e.key)) setStuck(false);
    };
    const onPointerDown = (e: PointerEvent) => {
      // Grabbing the scrollbar (the scroller itself is the target, not its content).
      if (e.target === el) setStuck(false);
    };

    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: true });
    el.addEventListener("keydown", onKey);
    el.addEventListener("pointerdown", onPointerDown);
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("keydown", onKey);
      el.removeEventListener("pointerdown", onPointerDown);
    };
  }, [setStuck]);

  return { scrollRef, contentRef, showJump, stick };
}

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(query);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

export const NARROW_QUERY = "(max-width: 899px)";
/** Below this width a board beside the chats rail is too small to read, so the rail steps aside. */
export const MID_QUERY = "(max-width: 1499px)";

/** Current time, refreshed every `ms` (for relative timestamps). */
export function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/**
 * Popover behavior: closes on outside pointer, Escape (focus returns to the trigger) and
 * focus leaving. Escape is caught in the capture phase so it never also stops a reply.
 */
export function usePopover(open: boolean, setOpen: (open: boolean) => void) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const inside = (n: EventTarget | null) =>
      n instanceof Node && (panelRef.current?.contains(n) || buttonRef.current?.contains(n));
    const onDown = (e: PointerEvent) => {
      if (!inside(e.target)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      e.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    };
    const onFocusOut = (e: FocusEvent) => {
      if (e.relatedTarget && !inside(e.relatedTarget)) setOpen(false);
    };
    const panel = panelRef.current;
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    panel?.addEventListener("focusout", onFocusOut);
    // Move focus into the panel: the selected option, else the first control.
    panel?.querySelector<HTMLElement>("input:checked, button, input, [tabindex='0']")?.focus();
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
      panel?.removeEventListener("focusout", onFocusOut);
    };
  }, [open, setOpen]);

  return { buttonRef, panelRef };
}
