import { useEffect, useRef } from "react";
import type { CameraDirectory } from "@/hooks/use-camera-directory";
import { deckLabel, type SourceId } from "@/lib/sources";
import { CroppedVideo } from "./CroppedVideo";
export function CameraName({ id, directory }: { id: SourceId; directory: CameraDirectory }) {
  const name = directory.cameras.find((c) => c.id === id)?.nickname;
  return (
    <label className="camera-nickname">
      ชื่อเล่นกล้อง · {deckLabel(id)}
      <input
        maxLength={32}
        value={directory.aliases[id] ?? ""}
        placeholder={name || "เช่น กล้องหน้าเวที"}
        onChange={(e) => directory.rename(id, e.currentTarget.value)}
        autoComplete="off"
      />
    </label>
  );
}

// One local snapshot on hover, without starting a second capture or broadcasting preview video.
function Preview({ source }: { source: HTMLCanvasElement }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    ref.current?.getContext("2d")?.drawImage(source, 0, 0, 320, 180);
  }, [source]);
  return <canvas width={320} height={180} ref={ref} aria-hidden />;
}

export function CameraTray({
  directory,
  manage,
  live,
  toggle,
}: {
  directory: CameraDirectory;
  manage: () => void;
  live: (id: SourceId) => boolean;
  toggle: (id: SourceId) => void;
}) {
  const { cameras, aliases } = directory;
  return (
    <>
      <div className="control-dock-hover-head">
        <div className="control-dock-hover-title">
          <strong>Live Stream</strong>
          <span className="control-dock-hover-pill">{cameras.length} กล้อง</span>
        </div>
        <button type="button" className="control-dock-hover-action" onClick={manage}>
          จัดการกล้อง
        </button>
      </div>
      {!cameras.length ? (
        <p className="camera-empty">ยังไม่มีกล้องเชื่อมต่อ เลือก Deck ว่างใน Live Stream เพื่อสร้าง QR</p>
      ) : (
        <div className="control-dock-hover-strip">
          {cameras.map(({ id, nickname, local, stream }) => {
            const active = !!stream && live(id);
            const ready = !!stream && (!local || local.phase === "sending");
            const name = aliases[id]?.trim() || nickname || deckLabel(id);
            const status = local?.interrupted
              ? "ภาพขาดช่วง"
              : active
                ? "● LIVE"
                : ready
                  ? "ขึ้น LIVE"
                  : local?.phase === "preview"
                    ? "พรีวิว"
                    : "รอภาพ";
            return (
              <button
                key={id}
                type="button"
                className={`control-dock-hover-card is-deck camera-card${active ? " is-live" : ""}`}
                aria-label={`${name} · ${deckLabel(id)} · ${active ? "ซ่อนจาก LIVE" : ready && !local?.interrupted ? "ขึ้น LIVE" : "จัดการกล้อง"}`}
                onClick={() => (ready && (active || !local?.interrupted) ? toggle(id) : manage())}
              >
                <div className="control-dock-hover-thumb">
                  {stream ? (
                    <CroppedVideo stream={stream} />
                  ) : local?.phase === "preview" ? (
                    local.video ? (
                      <CroppedVideo stream={local.video} />
                    ) : (
                      <Preview source={local.canvas} />
                    )
                  ) : null}
                  <span
                    className={`control-dock-hover-go${active ? " is-live" : ready ? "" : " is-off"}`}
                  >
                    {status}
                  </span>
                </div>
                <div className="control-dock-hover-meta">
                  <strong title={name}>{name}</strong>
                  <small>
                    {deckLabel(id)} ·{" "}
                    {active
                      ? "ซ่อนจาก LIVE"
                      : ready && !local?.interrupted
                        ? "พร้อมออกจอ"
                        : "จัดการกล้อง"}
                  </small>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
