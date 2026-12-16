import { useEffect, useState, type FormEvent } from "react";
import "@/control-room.css";
import "@/station.css";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { KeyRound, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { OutputRoom } from "@/components/stage/OutputRoom";
import { MobileCamera } from "@/components/station/MobileCamera";
import { RemoteStation } from "@/components/station/RemoteStation";
import { MicStation } from "@/components/station/MicStation";
import { RoomStatus } from "@/components/RoomStatus";
import { useRoomAccess } from "@/hooks/use-room-access";
import { canShareInRoom } from "@/lib/room-access";
import { parseRoomView, roomPath, type RoomLinkView } from "@/lib/room-links";
import { isSourceId } from "@/lib/sources";
import { rememberNextPath } from "@/lib/auth-redirect";
import { joinRoomWithPin, GUEST_ERRORS } from "@/lib/room-guest.functions";
import {
  PIN_DIGITS,
  isGuestView,
  normalizePin,
  readGuestGrant,
  storeGuestGrant,
} from "@/lib/room-pin";

export const Route = createFileRoute("/join/$roomId")({
  ssr: false,
  validateSearch: (search: Record<string, unknown>): { view: RoomLinkView; camera?: string } => ({
    view: parseRoomView(search),
    ...(typeof search["camera"] === "string" ? { camera: search["camera"] } : {}),
  }),
  head: () => ({
    meta: [
      { title: "เข้าห้อง — Live Relay" },
      { name: "description", content: "เข้าห้องถ่ายทอดสดเพื่อส่งภาพหรือเปิดจอ Presenter" },
      { property: "og:title", content: "เข้าห้อง — Live Relay" },
      { property: "og:description", content: "เข้าห้องถ่ายทอดสดเพื่อส่งภาพหรือเปิดจอ Presenter" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: JoinRoom,
});

/**
 * One link for everyone a room owner invites: signed-in users go straight to the room,
 * and guests of rooms that allow it enter the session PIN instead of logging in.
 */
function JoinRoom() {
  const { roomId } = Route.useParams();
  const { view, camera } = Route.useSearch();
  if (camera && isSourceId(view))
    return (
      <MobileCamera key={roomId + view + camera} roomId={roomId} deck={view} ticket={camera} />
    );
  return <RegularJoin key={roomId + view} roomId={roomId} view={view} />;
}

function RegularJoin({ roomId, view }: { roomId: string; view: RoomLinkView }) {
  const navigate = useNavigate();
  const [checked, setChecked] = useState(false);
  const [grant, setGrant] = useState(() => readGuestGrant(roomId));
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let live = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (!live) return;
      if (data.session) void navigate({ href: roomPath(roomId, view), replace: true });
      else setChecked(true);
    });
    return () => {
      live = false;
    };
  }, [navigate, roomId, view]);

  const login = () => {
    rememberNextPath(roomPath(roomId, view));
    void navigate({ to: "/auth" });
  };

  if (!checked)
    return (
      <main className="room-unavailable">
        <LoaderCircle className="relay-spin" />
      </main>
    );
  if (!isGuestView(view))
    return (
      <main className="room-unavailable">
        <h1>หน้านี้สำหรับเจ้าของห้อง</h1>
        <p>กรุณาล็อกอินด้วยบัญชีเจ้าของห้อง</p>
        <Button onClick={login}>ล็อกอิน</Button>
      </main>
    );
  if (grant)
    return (
      <GuestRoom
        roomId={roomId}
        view={view}
        onExpired={() => {
          storeGuestGrant(roomId, null);
          setGrant(null);
          setNotice("ห้องปิดหรือเริ่มรอบใหม่แล้ว กรุณาขอ PIN ใหม่จากเจ้าของห้อง");
        }}
      />
    );
  return (
    <PinForm
      roomId={roomId}
      notice={notice}
      onLogin={login}
      onJoined={(next) => {
        storeGuestGrant(roomId, next);
        setGrant(next);
        setNotice("");
      }}
    />
  );
}

function PinForm({
  roomId,
  notice,
  onLogin,
  onJoined,
}: {
  roomId: string;
  notice: string;
  onLogin: () => void;
  onJoined: (grant: string) => void;
}) {
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [needsLogin, setNeedsLogin] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pin.length !== PIN_DIGITS || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await joinRoomWithPin({ data: { roomId, pin } });
      onJoined(result.grant);
    } catch (err) {
      const message = err instanceof Error && err.message ? err.message : GUEST_ERRORS.failed;
      setNeedsLogin(message === GUEST_ERRORS.loginRequired);
      setError(message);
      setPin("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="room-unavailable join-room">
      <KeyRound size={32} aria-hidden />
      <h1>เข้าห้องด้วย PIN</h1>
      <p>ขอ PIN 6 หลักจากเจ้าของห้อง PIN จะเปลี่ยนทุกครั้งที่เปิดห้องใหม่</p>
      {notice && <p role="status">{notice}</p>}
      <form className="join-pin-form" onSubmit={(e) => void submit(e)}>
        <label htmlFor="room-pin">PIN ห้อง</label>
        <input
          id="room-pin"
          value={pin}
          onChange={(e) => setPin(normalizePin(e.target.value))}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={PIN_DIGITS}
          placeholder="••••••"
          autoFocus
        />
        <Button type="submit" disabled={busy || pin.length !== PIN_DIGITS}>
          {busy ? "กำลังตรวจ…" : "เข้าห้อง"}
        </Button>
      </form>
      {error && (
        <p className="control-error" role="alert">
          {error}
        </p>
      )}
      <Button variant={needsLogin ? "default" : "link"} onClick={onLogin}>
        มีบัญชีอยู่แล้ว? ล็อกอิน
      </Button>
      <Button asChild variant="link">
        <Link to="/">หน้าแรก</Link>
      </Button>
    </main>
  );
}

function GuestRoom({
  roomId,
  view,
  onExpired,
}: {
  roomId: string;
  view: RoomLinkView;
  onExpired: () => void;
}) {
  const access = useRoomAccess(roomId);
  const open = !access.isError && canShareInRoom(access.data);
  useEffect(() => {
    if (!access.isPending && !access.isError && !open) onExpired();
  }, [access.isPending, access.isError, open, onExpired]);

  if (access.isPending)
    return (
      <main className="room-unavailable">
        <LoaderCircle className="relay-spin" />
        <p>กำลังตรวจสถานะห้อง…</p>
      </main>
    );
  if (!open)
    return (
      <main className="room-unavailable">
        <RoomStatus open={false} />
        <h1>{access.isError ? "ตรวจสถานะห้องไม่ได้" : "ห้องนี้ปิดอยู่"}</h1>
        {access.isError && <Button onClick={() => void access.refetch()}>ลองอีกครั้ง</Button>}
      </main>
    );
  return (
    <div key={access.data?.signaling_key}>
      {view === "mic" ? (
        <MicStation key={roomId} roomId={roomId} />
      ) : isSourceId(view) ? (
        <RemoteStation key={`${roomId}-${view}`} roomId={roomId} role={view} />
      ) : (
        <OutputRoom key={`${roomId}-${view}`} roomId={roomId} presenter={view === "presenter"} />
      )}
    </div>
  );
}
