import { RelayMascot } from "@/components/RelayBrand";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "@tanstack/react-router";
import {
  Captions,
  CaptionsOff,
  Expand,
  MonitorUp,
  Pause,
  Play,
  Settings2,
  Square,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { GeminiDock } from "@/components/stage/GeminiDock";
import { useRoomSync } from "@/lib/account-sync";
import { useRoomWallet } from "@/hooks/use-room-wallet";
import { WalletBadge } from "./WalletBadge";
import { AccountMenu } from "@/components/AccountMenu";
import type { Pair } from "@/lib/flex-direction";
import { defaultCaption, finishLiveCaption, publishLiveCaption, type CaptionTrack } from "@/lib/captions";
import { DEFAULT_HOLD_TEXTS, HOLD_KEY, type HoldTexts } from "@/lib/stage-layout";
import {
  SIMPLE_LAYOUTS,
  loadSimpleShow,
  reduceSimpleShow,
  saveSimpleShow,
  simpleActionForKey,
  type SimpleAction,
} from "@/lib/simple-show";
import { ProjectorView } from "./ProjectorView";
import { useProjectorWindow } from "./use-projector-window";

const typing = (target: EventTarget | null) =>
  target instanceof Element &&
  !!target.closest("input,textarea,select,[contenteditable],[role=textbox]");

function readHoldTexts(): HoldTexts {
  try {
    return {
      ...DEFAULT_HOLD_TEXTS,
      ...(JSON.parse(localStorage.getItem(HOLD_KEY) ?? "null") ?? {}),
    };
  } catch {
    return DEFAULT_HOLD_TEXTS;
  }
}

/**
 * Single-computer mode: the presenter's own laptop, extended to the projector.
 * It shares its main screen, listens to its own microphone, and drives a
 * projector window with slides + captions. Everything applies immediately.
 */
export function PresentMode({ roomId }: { roomId: string }) {
  const sync = useRoomSync(roomId);
  const wallet = useRoomWallet(roomId);
  const [show, dispatch] = useReducer(reduceSimpleShow, roomId, loadSimpleShow);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState("");
  const [caption, setCaption] = useState<CaptionTrack>(defaultCaption);
  const [holdTexts, setHoldTexts] = useState<HoldTexts>(DEFAULT_HOLD_TEXTS);
  const { projector, placement, open, place, close } = useProjectorWindow(
    `relay-projector-${roomId}`,
  );
  const streamRef = useRef<MediaStream | null>(null);
  streamRef.current = stream;
  const translation = useRef(sync.translation);
  translation.current = sync.translation;

  useEffect(() => saveSimpleShow(roomId, show), [roomId, show]);
  useEffect(() => {
    if (sync.ready) setHoldTexts(readHoldTexts());
  }, [sync.ready]);

  const stopStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    setStream(null);
  }, []);
  useEffect(() => () => streamRef.current?.getTracks().forEach((t) => t.stop()), []);

  const capture = async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setError("เบราว์เซอร์นี้แชร์จอไม่ได้ กรุณาใช้ Google Chrome บนคอมพิวเตอร์");
      return false;
    }
    try {
      const next = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: "monitor", frameRate: 30 },
        audio: false,
        selfBrowserSurface: "exclude",
        surfaceSwitching: "include",
        monitorTypeSurfaces: "include",
      } as DisplayMediaStreamOptions);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      next
        .getVideoTracks()[0]
        ?.addEventListener("ended", () => setStream((s) => (s === next ? null : s)), {
          once: true,
        });
      setStream(next);
      return true;
    } catch {
      setError("ยังไม่ได้แชร์จอ กด “เริ่มนำเสนอ” แล้วเลือกจอหลักของเครื่องนี้");
      return false;
    }
  };

  const start = async () => {
    setError("");
    // The popup has to open inside the click, before any await, or Chrome blocks it.
    if (!open()) {
      setError("เบราว์เซอร์บล็อกหน้าต่างจอฉาย กรุณาอนุญาตป็อปอัปสำหรับเว็บนี้แล้วลองอีกครั้ง");
      return;
    }
    if (await capture()) void place();
    else close();
  };

  const stop = () => {
    stopStream();
    close();
  };

  const run = useCallback((action: SimpleAction) => dispatch(action), []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing) return;
      if (event.ctrlKey || event.metaKey || event.altKey || typing(event.target)) return;
      const action = simpleActionForKey(event.code);
      if (!action) return;
      event.preventDefault();
      run(action);
    };
    const targets: Window[] = [window];
    if (projector) targets.push(projector.win);
    targets.forEach((w) => w.addEventListener("keydown", onKey));
    return () => targets.forEach((w) => w.removeEventListener("keydown", onKey));
  }, [run, projector]);

  // In the projector window F toggles full screen; it needs that window's own gesture.
  useEffect(() => {
    if (!projector) return;
    const doc = projector.win.document;
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== "KeyF" || event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      if (doc.fullscreenElement) void doc.exitFullscreen();
      else void doc.documentElement.requestFullscreen();
    };
    projector.win.addEventListener("keydown", onKey);
    return () => projector.win.removeEventListener("keydown", onKey);
  }, [projector]);

  const live = !!stream;
  useEffect(() => {
    if (!live) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [live]);

  const publish = useCallback((source: string, text: string, pair: Pair = translation.current) => {
    setCaption((current) =>
      publishLiveCaption(
        {
          ...current,
          sourceLanguage: pair.source,
          targetLanguage: pair.target,
        },
        source,
        text,
      ),
    );
  }, []);

  const projectorContent = projector
    ? createPortal(
        <>
          <ProjectorView
            stream={stream}
            caption={caption}
            show={show}
            holdTexts={holdTexts}
            className="is-full"
          />
          {!projector.fullscreen && (
            <button
              type="button"
              className="present-fs-btn"
              onClick={() => void projector.win.document.documentElement.requestFullscreen()}
            >
              <Expand /> คลิกเพื่อเต็มจอ (F)
            </button>
          )}
        </>,
        projector.container,
      )
    : null;

  return (
    <main className="present-mode">
      <header className="present-header">
        <Link to="/rooms" className="control-brand" title="กลับไปห้องของฉัน">
          <RelayMascot className="control-brand-mascot" />
          live <span>relay</span>
        </Link>
        <strong>
          {sync.roomName || `ห้อง ${roomId.slice(0, 8)}`}
          <span className="present-mode-tag">Meeting</span>
        </strong>
        <Button asChild variant="ghost" size="sm">
          <Link
            to="/room/$roomId"
            params={{ roomId }}
            search={{ view: "director" }}
            title="Stage: หลาย Deck, Preview/Program และ TAKE"
          >
            <Settings2 size={15} /> ไปโหมด Stage
          </Link>
        </Button>
        <WalletBadge wallet={wallet.wallet} error={wallet.error} onRedeem={wallet.redeem} />
        <AccountMenu />
      </header>

      {!live ? (
        <section className="present-start" aria-labelledby="present-start-title">
          <h1 id="present-start-title">
            <span className="present-step">1</span> ขึ้นจอโปรเจคเตอร์
          </h1>
          <ol>
            <li>
              ต่อโน้ตบุ๊กกับโปรเจคเตอร์แบบ <b>ขยายจอ (Extend)</b> ไม่ใช่จอซ้ำ (Mirror)
            </li>
            <li>
              กด <b>เริ่มนำเสนอ</b> แล้วเลือก <b>จอหลักของเครื่องนี้</b>{" "}
              ระบบจะเปิดหน้าต่างจอฉายบนโปรเจคเตอร์ให้
            </li>
            <li>เปิดสไลด์โชว์บนจอโน้ตบุ๊กตามปกติ สไลด์และซับจะขึ้นที่โปรเจคเตอร์</li>
          </ol>
          <Button size="lg" onClick={() => void start()}>
            <Play /> เริ่มนำเสนอ
          </Button>
          <p className="present-hint">
            แนะนำ Google Chrome · เปิดโหมดห้ามรบกวน (Do Not Disturb) เพื่อไม่ให้การแจ้งเตือนขึ้นจอ
          </p>
          {error && (
            <p className="control-error" role="alert">
              {error}
            </p>
          )}
        </section>
      ) : (
        <section className="present-live" aria-label="ควบคุมการนำเสนอ">
          <div className="present-bar" role="toolbar" aria-label="เลย์เอาต์และจอ">
            <span className="present-live-pill">● กำลังนำเสนอ</span>
            {SIMPLE_LAYOUTS.map((l) => (
              <Button
                key={l.id}
                variant={show.layout === l.id ? "default" : "outline"}
                aria-pressed={show.layout === l.id}
                onClick={() => run({ type: "layout", layout: l.id })}
              >
                {l.label} <kbd>{l.key}</kbd>
              </Button>
            ))}
            <Button
              variant={show.held ? "default" : "outline"}
              aria-pressed={show.held}
              onClick={() => run({ type: "toggle-hold" })}
            >
              <Pause size={16} /> พักจอ <kbd>B</kbd>
            </Button>
            <Button
              variant="outline"
              aria-pressed={!show.captionsOn}
              onClick={() => run({ type: "toggle-captions" })}
            >
              {show.captionsOn ? <CaptionsOff size={16} /> : <Captions size={16} />}
              {show.captionsOn ? "ซ่อนซับ" : "แสดงซับ"} <kbd>C</kbd>
            </Button>
            <span className="present-bar-spacer" />
            <Button variant="outline" onClick={() => void capture()}>
              <MonitorUp size={16} /> เปลี่ยนจอที่แชร์
            </Button>
            <Button variant="destructive" onClick={stop}>
              <Square size={16} /> หยุดนำเสนอ
            </Button>
          </div>
          {!projector && (
            <p className="present-warn" role="status">
              หน้าต่างจอฉายถูกปิด{" "}
              <Button size="sm" onClick={() => open() && void place()}>
                เปิดจอฉายอีกครั้ง
              </Button>
            </p>
          )}
          {projector && placement === "manual" && (
            <p className="present-warn" role="status">
              ลากหน้าต่าง “จอฉาย” ไปที่จอโปรเจคเตอร์ แล้วคลิกในหน้าต่างนั้นเพื่อเต็มจอ
            </p>
          )}
          <ProjectorView
            stream={stream}
            caption={caption}
            show={show}
            holdTexts={holdTexts}
            className="is-preview"
          />
        </section>
      )}

      <section className="present-translate" aria-label="แปลภาษา">
        <h2>
          <span className="present-step">2</span> แปลเสียงเป็นซับ
        </h2>
        <GeminiDock
          roomId={roomId}
          onWallet={wallet.setWallet}
          ready={sync.ready}
          settings={sync.translation}
          onSettings={sync.saveTranslation}
          onPublish={publish}
          onTranslationEnd={() => setCaption((current) => finishLiveCaption(current))}
        />
      </section>
      {projectorContent}
    </main>
  );
}
