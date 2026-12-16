export type TimerMode = "countdown" | "clock" | "stopwatch";
export type TimerAppearance = {
  fill: boolean;
  background: string;
  color: string;
  opacity: number;
};
export const defaultTimerAppearance: TimerAppearance = {
  fill: true,
  background: "#071813",
  color: "#ffffff",
  opacity: 86,
};

type Counter = { startedAt: number | null; elapsedMs: number };
export type StageTimer = {
  mode: TimerMode;
  visible: boolean;
  showLabel?: boolean;
  placement?: "corner" | "strip";
  appearance?: TimerAppearance;
  durationMs: number;
  countdown: Counter;
  stopwatch: Counter;
};

const idle = (): Counter => ({ startedAt: null, elapsedMs: 0 });
export const defaultStageTimer = (): StageTimer => ({
  mode: "countdown",
  visible: false,
  showLabel: true,
  placement: "corner",
  durationMs: 300_000,
  countdown: idle(),
  stopwatch: idle(),
});

export const timerLabels = { countdown: "นับถอยหลัง", clock: "นาฬิกา", stopwatch: "จับเวลา" };
const wallClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Bangkok",
  hourCycle: "h23",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
function formatSeconds(seconds: number) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    (seconds >= 3600 ? pad(Math.floor(seconds / 3600)) + ":" : "") +
    pad(Math.floor(seconds / 60) % 60) +
    ":" +
    pad(seconds % 60)
  );
}
function elapsed(counter: Counter, now: number) {
  return (
    counter.elapsedMs + (counter.startedAt === null ? 0 : Math.max(0, now - counter.startedAt))
  );
}

// Send anchors only. Every screen can recover the current time from a single Program snapshot.
export function readStageTimer(timer: StageTimer, now: number) {
  const { mode, durationMs } = timer;
  const used = mode === "clock" ? now : elapsed(timer[mode], now);
  const remaining = Math.max(0, durationMs - used);
  const done = mode === "countdown" && remaining === 0;
  const running = mode === "clock" || (!done && timer[mode].startedAt !== null);
  return {
    label: done ? "หมดเวลา" : timerLabels[mode],
    text:
      mode === "clock"
        ? wallClock.format(now)
        : formatSeconds(
            mode === "countdown" ? Math.ceil(remaining / 1000) : Math.floor(used / 1000),
          ),
    tone:
      mode !== "countdown"
        ? "normal"
        : remaining <= 10_000
          ? "danger"
          : remaining <= 60_000
            ? "warning"
            : "normal",
    done,
    running,
    paused: mode !== "clock" && !running && !done && used > 0,
    nextTickMs: running ? 1000 - (used % 1000) : null,
  };
}

export type TimerAction =
  | { type: "mode"; mode: TimerMode }
  | { type: "appearance"; appearance: TimerAppearance }
  | { type: "placement"; placement: "corner" | "strip" }
  | { type: "duration"; seconds: number; start?: boolean }
  | { type: "visibility" | "label" | "toggle" | "reset" };
export function updateStageTimer(timer: StageTimer, action: TimerAction, now: number): StageTimer {
  const { mode } = timer;
  if (action.type === "appearance") return { ...timer, appearance: action.appearance };
  if (action.type === "placement") return { ...timer, placement: action.placement };
  if (action.type === "label") return { ...timer, showLabel: timer.showLabel === false };
  if (action.type === "visibility") return { ...timer, visible: !timer.visible };
  // Switching the display leaves the other counter running.
  if (action.type === "mode") return { ...timer, mode: action.mode };
  if (mode === "clock") return timer;
  if (action.type === "reset") return { ...timer, [mode]: idle() };
  const counter = timer[mode];
  const used = elapsed(counter, now);
  const ended = mode === "countdown" && used >= timer.durationMs;
  if (action.type === "duration") {
    if (
      mode !== "countdown" ||
      (counter.startedAt !== null && !ended) ||
      !Number.isInteger(action.seconds) ||
      action.seconds < 1 ||
      action.seconds > 59999
    )
      return timer;
    return {
      ...timer,
      durationMs: action.seconds * 1000,
      countdown: action.start ? { startedAt: now, elapsedMs: 0 } : idle(),
    };
  }
  return {
    ...timer,
    [mode]:
      counter.startedAt === null || ended
        ? { startedAt: now, elapsedMs: ended ? 0 : used }
        : { startedAt: null, elapsedMs: used },
  };
}
