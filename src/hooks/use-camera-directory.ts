import { useCallback, useEffect, useState } from "react";
import type { CameraStatus } from "@/components/station/CameraReceiver";
import { SOURCES, type SourceId } from "@/lib/sources";
type Participant = { role: string; stream?: MediaStream; cameraName?: string | undefined };
type Camera = {
  id: SourceId;
  nickname: string;
  stream: MediaStream | undefined;
  local: CameraStatus | undefined;
};
const keyFor = (roomId: string, id: SourceId) => `relay-camera-name-${roomId}-${id}`;

export function useCameraDirectory(roomId: string, participants: Participant[]) {
  const [local, setLocal] = useState<Partial<Record<SourceId, CameraStatus>>>({});
  const [aliases, setAliases] = useState<Partial<Record<SourceId, string>>>({});
  useEffect(() => {
    try {
      setAliases(
        Object.fromEntries(
          SOURCES.map(({ id }) => [
            id,
            localStorage.getItem(keyFor(roomId, id))?.slice(0, 32) ?? "",
          ]),
        ),
      );
    } catch {
      setAliases({});
    }
  }, [roomId]);
  const report = useCallback((id: SourceId, status: CameraStatus | null) => {
    setLocal((prev) => {
      if (!status && !prev[id]) return prev;
      const next = { ...prev };
      if (status) next[id] = status;
      else delete next[id];
      return next;
    });
  }, []);
  const rename = (id: SourceId, value: string) => {
    setAliases((prev) => ({ ...prev, [id]: value }));
    try {
      if (value.trim()) localStorage.setItem(keyFor(roomId, id), value.trim());
      else localStorage.removeItem(keyFor(roomId, id));
    } catch {
      /* Names remain available for the active show. */
    }
  };
  const cameras: Camera[] = [];
  for (const { id } of SOURCES) {
    const remote = participants.find((p) => p.role === id && typeof p.cameraName === "string");
    const camera = local[id];
    if (!camera && !remote) continue;
    cameras.push({
      id,
      nickname: camera?.nickname || remote?.cameraName || "",
      stream: remote?.stream,
      local: camera,
    });
  }
  return { cameras, aliases, rename, report };
}
export type CameraDirectory = ReturnType<typeof useCameraDirectory>;
