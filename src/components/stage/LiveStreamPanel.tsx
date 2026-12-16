import type { CameraDirectory } from "@/hooks/use-camera-directory";
import { CameraName } from "./CameraTray";
import { useState } from "react";
import { Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MobileCameraReceiver } from "@/components/station/MobileCameraReceiver";
import { CameraReceiver } from "@/components/station/CameraReceiver";
import { SOURCES, type SourceId } from "@/lib/sources";

type Props = {
  roomId: string;
  origin?: string;
  directory?: CameraDirectory;
  openPinSettings?: () => void;
  occupied: (id: SourceId) => boolean;
  receiving: (id: SourceId) => boolean;
  onProgram: (id: SourceId) => boolean;
  toggleLive: (id: SourceId) => void;
};

export function LiveStreamPanel({
  roomId,
  origin,
  occupied,
  receiving,
  onProgram,
  toggleLive,
  directory,
  openPinSettings,
}: Props) {
  const [slots, setSlots] = useState<SourceId[]>([]);
  return (
    <div className="live-stream-panel">
      <section className="control-card">
        <div className="control-section-heading">
          <div>
            <h2>
              <Smartphone className="mr-1.5 inline" size={18} />
              Live Stream
            </h2>
            <p className="control-muted">เลือก Deck ว่างเพื่อรับภาพจากมือถือ แล้วตรวจภาพก่อนส่งขึ้นจอ</p>
          </div>
          {openPinSettings && (
            <Button variant="outline" onClick={openPinSettings}>
              ดู PIN ห้อง
            </Button>
          )}
        </div>
        <div className="stream-slots" role="group" aria-label="เลือก Deck รับภาพจากมือถือ">
          {SOURCES.map(({ id, name }) => {
            const reserved = slots.includes(id);
            const busy = occupied(id);
            const camera = directory?.cameras.find((c) => c.id === id);
            const label =
              (reserved || camera) && (directory?.aliases[id]?.trim() || camera?.nickname);
            return (
              <Button
                key={id}
                variant="outline"
                disabled={reserved || busy}
                onClick={() => setSlots((prev) => [...prev, id])}
              >
                {name}
                <small>{label || (reserved ? "กล้องมือถือ" : busy ? "ใช้งานอยู่" : "ว่าง")}</small>
              </Button>
            );
          })}
        </div>
      </section>
      {directory?.cameras
        .filter((c) => !slots.includes(c.id) && !c.local)
        .map((c) => (
          <section className="control-card" key={c.id}>
            <CameraName directory={directory} id={c.id} />
            <Button disabled={!c.stream} onClick={() => toggleLive(c.id)}>
              {onProgram(c.id) ? "ซ่อนจาก LIVE" : "ขึ้น LIVE"}
            </Button>
          </section>
        ))}
      {slots.map((id) =>
        !origin ? (
          <MobileCameraReceiver
            key={id}
            roomId={roomId}
            deck={id}
            directory={directory}
            busy={occupied(id)}
            receiving={receiving(id)}
            live={onProgram(id)}
            toggle={() => toggleLive(id)}
            onBack={() => setSlots((prev) => prev.filter((s) => s !== id))}
          />
        ) : (
          <CameraReceiver
            key={id}
            {...(directory ? { onCamera: directory.report } : {})}
            roomId={roomId}
            role={id}
            origin={origin}
            dock={{
              alias: directory?.aliases[id]?.trim() || "",
              busy: occupied(id),
              receiving: receiving(id),
              live: onProgram(id),
              toggle: () => toggleLive(id),
            }}
            onBack={() => setSlots((prev) => prev.filter((s) => s !== id))}
          >
            {directory && <CameraName directory={directory} id={id} />}
          </CameraReceiver>
        ),
      )}
    </div>
  );
}
