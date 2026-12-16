import { useEffect, useReducer, useState } from "react";
import {
  Palette,
  Clock3,
  Eye,
  EyeOff,
  Pause,
  Play,
  RotateCcw,
  Timer,
  TimerReset,
} from "lucide-react";
import {
  defaultTimerAppearance,
  type TimerAppearance,
  readStageTimer,
  timerLabels,
  type StageTimer,
  type TimerAction,
} from "@/lib/stage-timer";

function useTime(timer: StageTimer) {
  const [, refresh] = useReducer((tick: number) => tick + 1, 0);
  const time = readStageTimer(timer, Date.now());
  useEffect(() => {
    if (!time.running) return;
    let id: number;
    const schedule = () => {
      window.clearTimeout(id);
      const delay = readStageTimer(timer, Date.now()).nextTickMs;
      if (delay !== null) id = window.setTimeout(tick, delay);
      else if (!id) refresh();
    };
    function tick() {
      refresh();
      schedule();
    }
    schedule();
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [timer, time.running]);
  return time;
}

function timerStyle(appearance: TimerAppearance = defaultTimerAppearance) {
  const alpha = Math.round((appearance.opacity * 255) / 100)
    .toString(16)
    .padStart(2, "0");
  return {
    backgroundColor: appearance.fill ? appearance.background + alpha : "transparent",
    color: appearance.color,
  };
}

export function StageTime({ timer, compact = false }: { timer: StageTimer; compact?: boolean }) {
  const time = useTime(timer);
  return (
    <span
      className={`stage-time is-${time.tone}${compact ? " is-compact" : ""}${timer.appearance && timer.appearance.color !== defaultTimerAppearance.color ? " is-custom" : ""}`}
      style={compact ? undefined : timerStyle(timer.appearance)}
      role="timer"
      aria-label={time.label}
    >
      {!compact && timer.showLabel !== false && <span>{time.label}</span>}
      <strong>{time.text}</strong>
    </span>
  );
}

type Props = { timer: StageTimer; onAction: (action: TimerAction) => void };
function TimerColors({ timer, onAction, text }: Props & { text: string }) {
  // Preview locally so dragging the color picker never floods Program with layouts.
  const saved = timer.appearance ?? defaultTimerAppearance;
  const [draft, setDraft] = useState(saved);
  const validColor = (value: string) => /^#[0-9a-f]{6}$/i.test(value);
  const valid = validColor(draft.background) && validColor(draft.color);
  const dirty =
    draft.background !== saved.background ||
    draft.color !== saved.color ||
    draft.fill !== saved.fill ||
    draft.opacity !== saved.opacity;
  return (
    <details className="stage-time-colors">
      <summary>
        <Palette size={16} aria-hidden="true" /> สีและพื้นหลัง
        <span className="stage-time-sample" aria-hidden="true">
          <b style={timerStyle(valid ? draft : saved)}>{text}</b>
        </span>
      </summary>
      <div className="stage-time-pickers">
        <label>
          <input
            type="checkbox"
            checked={draft.fill}
            onChange={(e) =>
              setDraft({
                ...draft,
                fill: e.target.checked,
                background: validColor(draft.background) ? draft.background : saved.background,
              })
            }
          />
          เติมพื้นหลัง
        </label>
        {(["background", "color"] as const).map((field) => {
          const label = field === "background" ? "สีพื้นหลัง" : "สีข้อความ";
          const disabled = field === "background" && !draft.fill;
          return (
            <div key={field} className="stage-time-color">
              <label>
                <input
                  type="color"
                  value={validColor(draft[field]) ? draft[field] : saved[field]}
                  disabled={disabled}
                  onInput={(event) => setDraft({ ...draft, [field]: event.currentTarget.value })}
                />
                {label}
              </label>
              <input
                type="text"
                aria-label={label + " HEX"}
                aria-invalid={!validColor(draft[field])}
                disabled={disabled}
                maxLength={7}
                spellCheck={false}
                value={draft[field]}
                onFocus={(event) => event.target.select()}
                onChange={(event) => {
                  const hex = event.target.value;
                  setDraft({ ...draft, [field]: hex && !hex.startsWith("#") ? "#" + hex : hex });
                }}
              />
            </div>
          );
        })}
      </div>
      {!valid && <small role="alert">ใส่รหัสสี 6 หลัก เช่น #FFFFFF</small>}
      <label className="stage-time-opacity">
        ความทึบพื้นหลัง
        <input
          type="range"
          min="0"
          max="100"
          step="1"
          aria-label="ความทึบพื้นหลัง"
          aria-valuetext={draft.opacity + "%"}
          value={draft.opacity}
          disabled={!draft.fill}
          onChange={(e) => setDraft({ ...draft, opacity: Number(e.target.value) })}
        />
        <span>{draft.fill ? draft.opacity : 0}%</span>
      </label>
      <div className="stage-time-apply">
        <button type="button" onClick={() => setDraft(defaultTimerAppearance)}>
          คืนสีเดิม
        </button>
        <button
          type="button"
          className="stage-time-start"
          disabled={!dirty || !valid}
          onClick={() => onAction({ type: "appearance", appearance: draft })}
        >
          ใช้สีนี้
        </button>
      </div>
    </details>
  );
}

const modes = [
  ["countdown", Timer],
  ["stopwatch", TimerReset],
  ["clock", Clock3],
] as const;
export function StageTimerControls({ timer, onAction }: Props) {
  const time = useTime(timer);
  const { mode, visible } = timer;
  const [minutes, setMinutes] = useState(String(Math.floor(timer.durationMs / 60000)));
  const [seconds, setSeconds] = useState(String((timer.durationMs / 1000) % 60).padStart(2, "0"));
  const value = Number(minutes) * 60 + Number(seconds);
  const valid =
    /^\d{1,3}$/.test(minutes) && /^\d{1,2}$/.test(seconds) && Number(seconds) < 60 && value > 0;
  const changed = mode === "countdown" && !time.running && value * 1000 !== timer.durationMs;
  const restoreInputs = () => {
    setMinutes(String(Math.floor(timer.durationMs / 60000)));
    setSeconds(String((timer.durationMs / 1000) % 60).padStart(2, "0"));
  };
  const durationControls = (
    <div className="stage-time-duration">
      <div role="group" aria-label="เวลาสำเร็จรูป">
        {[5, 10, 15, 30].map((min) => (
          <button
            type="button"
            key={min}
            aria-pressed={!changed && timer.durationMs === min * 60000}
            onClick={() => {
              setMinutes(String(min));
              setSeconds("00");
              onAction({ type: "duration", seconds: min * 60 });
            }}
          >
            {min} นาที
          </button>
        ))}
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (valid) onAction({ type: "duration", seconds: value });
        }}
      >
        <label>
          <input
            aria-label="นาที"
            inputMode="numeric"
            maxLength={3}
            value={minutes}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setMinutes(e.target.value)}
          />{" "}
          นาที
        </label>
        <label>
          <input
            aria-label="วินาที"
            inputMode="numeric"
            maxLength={2}
            value={seconds}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setSeconds(e.target.value)}
          />{" "}
          วินาที
        </label>
        <button type="submit" disabled={!valid}>
          ตั้งเวลา
        </button>
      </form>
      {!valid && <small role="alert">ระบุ 0–999 นาที และ 0–59 วินาที รวมอย่างน้อย 1 วินาที</small>}
    </div>
  );
  return (
    <div className="stage-time-controls">
      <div role="group" aria-label="โหมดเวลา">
        {modes.map(([id, Icon]) => (
          <button
            type="button"
            key={id}
            aria-pressed={mode === id}
            onClick={() => {
              restoreInputs();
              onAction({ type: "mode", mode: id });
            }}
          >
            <Icon size={16} />
            {timerLabels[id]}
          </button>
        ))}
      </div>
      <div className="stage-time-transport">
        <strong className={`is-${time.tone}`} role="timer" aria-label={time.label}>
          {time.text}
        </strong>
        {mode === "clock" ? (
          <span>เวลาไทย (UTC+7)</span>
        ) : (
          <>
            <button
              type="button"
              className="stage-time-start"
              disabled={mode === "countdown" && !time.running && !valid}
              onClick={() =>
                onAction(
                  changed ? { type: "duration", seconds: value, start: true } : { type: "toggle" },
                )
              }
            >
              {time.running ? <Pause size={15} /> : <Play size={15} />}
              {time.running
                ? "หยุดชั่วคราว"
                : changed
                  ? "เริ่ม"
                  : time.done
                    ? "เริ่มใหม่"
                    : time.paused
                      ? "นับต่อ"
                      : "เริ่ม"}
            </button>
            <button
              type="button"
              onClick={() => {
                restoreInputs();
                onAction({ type: "reset" });
              }}
            >
              <RotateCcw size={15} />
              รีเซ็ต
            </button>
          </>
        )}
      </div>
      {mode === "countdown" && !time.running && durationControls}
      <div role="group" aria-label="ตำแหน่งเวลา">
        <button
          type="button"
          aria-pressed={timer.placement !== "strip"}
          onClick={() => onAction({ type: "placement", placement: "corner" })}
        >
          ซ้อนมุมขวาบน
        </button>
        <button
          type="button"
          aria-pressed={timer.placement === "strip"}
          onClick={() => onAction({ type: "placement", placement: "strip" })}
        >
          แถบซับ
        </button>
      </div>
      <button
        type="button"
        className="stage-time-label"
        role="switch"
        aria-checked={timer.showLabel !== false}
        onClick={() => onAction({ type: "label" })}
      >
        แสดงชื่อโหมด
        <span aria-hidden="true" />
      </button>
      <TimerColors timer={timer} onAction={onAction} text={time.text} />
      <button
        type="button"
        className="stage-time-visibility"
        aria-pressed={visible}
        onClick={() => onAction({ type: "visibility" })}
      >
        {visible ? <Eye size={16} /> : <EyeOff size={16} />} แสดงบน Program
        <b>{visible ? "เปิด" : "ปิด"}</b>
      </button>
    </div>
  );
}
