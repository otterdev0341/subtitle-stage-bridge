import { useCallback, useEffect, useRef, useState } from "react";

type Panel = "stream" | "live" | "decks" | "kv" | "translate" | "timer";

/** A deliberate click keeps the selected tray usable across pointer gaps and on touch screens. */
export function useQuickDock() {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [pinned, setPinned] = useState(false);
  const dock = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const streamTrigger = useRef<HTMLButtonElement>(null);
  const timerTrigger = useRef<HTMLButtonElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const cancel = useCallback(() => window.clearTimeout(timer.current), []);
  const close = useCallback(() => {
    cancel();
    setPinned(false);
    setPanel(null);
  }, [cancel]);

  const open = (next: Panel | null) => {
    if (pinned) return;
    cancel();
    // Enter KV immediately, even when arriving via another open tray. Keep the
    // grace period when crossing a neighbouring tab on the way to a KV card.
    if (panel && panel !== next && next !== "kv") {
      timer.current = window.setTimeout(() => setPanel(next), 120);
    } else setPanel(next);
  };
  const leave = () => {
    cancel();
    if (!pinned) timer.current = window.setTimeout(close, 220);
  };
  const toggle = (next: "kv" | "timer" | "stream") => {
    if (pinned && panel === next) return close();
    cancel();
    setPanel(next);
    setPinned(true);
  };

  useEffect(() => cancel, [cancel]);
  useEffect(() => {
    if (!panel) return;
    const outside = (event: Event) => {
      if (!dock.current?.contains(event.target as Node)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      close();
      if (pinned)
        (panel === "stream"
          ? streamTrigger
          : panel === "timer"
            ? timerTrigger
            : trigger
        ).current?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [panel, pinned, close]);
  useEffect(() => {
    if (
      pinned &&
      !dock.current?.querySelector("#quick-dock-panel")?.contains(document.activeElement)
    ) {
      dock.current
        ?.querySelector<HTMLButtonElement>(
          panel === "stream"
            ? "#quick-dock-panel button"
            : panel === "timer"
              ? ".stage-time-controls button[aria-pressed=true]"
              : ".control-dock-hover-card",
        )
        ?.focus({
          preventScroll: true,
        });
    }
  }, [panel, pinned]);

  return {
    panel,
    pinned,
    dock,
    trigger,
    open,
    close,
    cancel,
    leave,
    timerTrigger,
    streamTrigger,
    toggle,
    pin: () => {
      cancel();
      setPinned(true);
    },
  };
}
