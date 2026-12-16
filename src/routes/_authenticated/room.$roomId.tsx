import { useEffect, useRef, useState } from "react";
import "@/control-room.css";
import "@/station.css";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Check,
  CircleStop,
  FileVideo2,
  LoaderCircle,
  MonitorUp,
  RadioTower,
  Share2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useBroadcastSession } from "@/lib/use-broadcast-session";
import { SenderCropper } from "@/components/station/SenderCropper";
import { CropPipeline } from "@/lib/crop-pipeline";
import {
  FULL_CROP,
  cropKey,
  normalizeCrop,
  type CropRect,
  type CropShape,
} from "@/lib/screen-crop";
import { CroppedVideo } from "@/components/stage/CroppedVideo";
import { ControlRoom } from "@/components/stage/ControlRoom";
import { OutputRoom } from "@/components/stage/OutputRoom";
import { CaptionOutputRoom } from "@/components/stage/CaptionOutputRoom";
import { PresentMode } from "@/components/present/PresentMode";
import { RemoteStation } from "@/components/station/RemoteStation";
import { MicStation } from "@/components/station/MicStation";
import { RoomWalletPanel } from "@/components/present/RoomWalletPanel";
import { useRoomWallet } from "@/hooks/use-room-wallet";
import { roomInviteUrl, parseRoomView, type RoomLinkView } from "@/lib/room-links";
import { isSourceId, sourceInfo, type SourceId } from "@/lib/sources";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Power } from "lucide-react";
import { RoomStatus } from "@/components/RoomStatus";
import { CloseRoomDialog } from "@/components/CloseRoomDialog";
import { useRoomAccess } from "@/hooks/use-room-access";
import { canShareInRoom, setRoomOpen } from "@/lib/room-access";

export const Route = createFileRoute("/_authenticated/room/$roomId")({
  validateSearch: (search: Record<string, unknown>): { view: RoomLinkView } => ({
    view: parseRoomView(search),
  }),
  head: ({ params }) => ({
    meta: [
      { title: `ห้อง ${params.roomId.slice(0, 8)} — Live Relay` },
      {
        name: "description",
        content: "เชื่อมภาพพรีเซนต์กับคำบรรยายสดและปรับตำแหน่งได้แบบเรียลไทม์",
      },
      { property: "og:title", content: `ห้องถ่ายทอดสด — Live Relay` },
      {
        property: "og:description",
        content: "ประกอบภาพพรีเซนต์และคำบรรยายแปลจากสองเครื่องบนเวทีเดียวกัน",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: BroadcastRoom,
});

function BroadcastRoom() {
  const { roomId } = Route.useParams();
  const { view } = Route.useSearch();
  const access = useRoomAccess(roomId);
  const qc = useQueryClient();
  const [confirmClose, setConfirmClose] = useState(false);
  const toggle = useMutation({
    mutationFn: (open: boolean) => setRoomOpen(roomId, open),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["room-access", roomId] });
      await qc.invalidateQueries({ queryKey: ["rooms"] });
    },
    onError: (e) =>
      toast.error(e instanceof Error && e.message ? e.message : "เปลี่ยนสถานะห้องไม่สำเร็จ"),
  });
  const owner = access.data?.is_owner === true;
  const open = !access.isError && canShareInRoom(access.data);
  // Owner-only pages: the advanced Control Room and the single-computer present mode.
  const director =
    !isSourceId(view) &&
    view !== "stage" &&
    view !== "presenter" &&
    view !== "mic" &&
    view !== "captions";

  if (access.isPending)
    return (
      <main className="room-unavailable">
        <LoaderCircle className="relay-spin" />
        <p>กำลังตรวจสถานะห้อง…</p>
      </main>
    );
  if (!open || (director && !owner))
    return (
      <main className="room-unavailable">
        <RoomStatus open={false} />
        <h1>
          {access.isError
            ? "ตรวจสถานะห้องไม่ได้"
            : !access.data
              ? "ไม่พบห้องนี้"
              : director && !owner
                ? "เฉพาะเจ้าของห้อง"
                : "ห้องนี้ปิดอยู่"}
        </h1>
        <p>
          {access.isError
            ? "กรุณาตรวจการเชื่อมต่อแล้วลองอีกครั้ง"
            : "ไม่สามารถส่งภาพเข้าห้องได้จนกว่าเจ้าของจะเปิดห้อง"}
        </p>
        {owner && <ClosedRoomWallet roomId={roomId} />}
        {owner && (
          <Button disabled={toggle.isPending} onClick={() => toggle.mutate(true)}>
            <Power /> เปิดห้อง
          </Button>
        )}
        {access.isError && <Button onClick={() => void access.refetch()}>ลองอีกครั้ง</Button>}
        <Button asChild variant="outline">
          <Link to="/rooms">ห้องของฉัน</Link>
        </Button>
      </main>
    );

  const isStageDirector = director && view !== "present";
  return (
    <div key={access.data?.signaling_key}>
      {director && !isStageDirector && (
        <div className="room-session-bar">
          <RoomStatus open={true} />
          <Button
            size="sm"
            variant="outline"
            disabled={toggle.isPending}
            onClick={() => setConfirmClose(true)}
          >
            <Power size={14} /> ปิดห้อง
          </Button>
        </div>
      )}
      <CloseRoomDialog
        open={confirmClose}
        onOpenChange={setConfirmClose}
        pending={toggle.isPending}
        onConfirm={() => toggle.mutateAsync(false)}
      />
      {view === "mic" ? (
        <MicStation key={roomId} roomId={roomId} />
      ) : view === "captions" ? (
        <CaptionOutputRoom key={roomId} roomId={roomId} />
      ) : view === "present" ? (
        <PresentMode key={roomId} roomId={roomId} />
      ) : isSourceId(view) ? (
        <RemoteStation key={`${roomId}-${view}`} roomId={roomId} role={view} owner={owner} />
      ) : director ? (
        <ControlRoom
          key={roomId}
          roomId={roomId}
          closingRoom={toggle.isPending}
          onCloseRoom={() => setConfirmClose(true)}
        />
      ) : (
        <OutputRoom key={`${roomId}-${view}`} roomId={roomId} presenter={view === "presenter"} />
      )}
    </div>
  );
}

/** A closed room's owner can top up time here before reopening. */
function ClosedRoomWallet({ roomId }: { roomId: string }) {
  const wallet = useRoomWallet(roomId);
  return <RoomWalletPanel wallet={wallet.wallet} error={wallet.error} onRedeem={wallet.redeem} />;
}
