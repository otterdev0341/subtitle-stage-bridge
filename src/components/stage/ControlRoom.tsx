import { useCameraDirectory } from "@/hooks/use-camera-directory";
import { CameraTray } from "./CameraTray";
import { LiveStreamPanel } from "./LiveStreamPanel";
import { StageTime, StageTimerControls } from "./StageTimer";
import { defaultStageTimer, updateStageTimer } from "@/lib/stage-timer";
import { RelayMascot } from "@/components/RelayBrand";
import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import { Link } from "@tanstack/react-router";
import {
  Captions,
  CaptionsOff,
  Clock3,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Code2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Laptop,
  Link2,
  Mic,
  MicOff,
  Monitor,
  PanelBottom,
  PanelTop,
  Pin,
  Play,
  Power,
  RotateCcw,
  Square,
  Upload,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useStageHistory } from "@/hooks/use-stage-history";
import { useIsMobile } from "@/hooks/use-mobile";
import { useQuickDock } from "@/hooks/use-quick-dock";
import { useShowKeyboard } from "@/hooks/use-show-keyboard";
import { useBroadcastSession } from "@/lib/use-broadcast-session";
import {
  defaultCaption,
  finishLiveCaption,
  publishCaption,
  publishLiveCaption,
  type CaptionTrack,
} from "@/lib/captions";
import type { Pair } from "@/lib/flex-direction";
import { sceneIsDirty, showOnlyDeck, takeScene } from "@/lib/program-state";
import { reduceShowCommand, type ShowCommand } from "@/lib/show-controls";
import {
  SOURCES,
  sourceTitle,
  deckLabel,
  emptyStreams,
  isSourceId,
  type SourceId,
} from "@/lib/sources";
import { companionMicEndpoint, joinInviteUrl, roomPath, type RoomLinkView } from "@/lib/room-links";
import { GuestAccessPanel } from "./GuestAccessPanel";
import {
  ASPECT_PRESETS,
  ASPECT_GROUPS,
  TRANSITIONS,
  BUILT_IN_TEMPLATES,
  HOLD_KEY,
  HOLD_IMG_KEY,
  HOLD_IMAGE_MAX_BYTES,
  HOLD_IMAGE_TYPES,
  applyArrangement,
  applyTemplate,
  bringToFront,
  sendToBack,
  defaultLayout,
  normalizeLayout,
  loadTemplates,
  saveTemplate,
  deleteTemplate,
  type HoldSlideId,
  type LayerRect,
  type StageLayout,
  type StageTemplate,
} from "@/lib/stage-layout";
import {
  freezeContent,
  receiveSourceSize,
  type StageEditMode,
  type SourceSize,
} from "@/lib/stage-geometry";
import { uploadHoldImage } from "@/lib/hold-images.functions";
import { StageCanvas } from "./StageCanvas";
import { CroppedVideo } from "./CroppedVideo";
import { LayerGeometryControls } from "./LayerGeometryControls";
import { TemplatePreview } from "./TemplatePreview";
import { CaptionControls } from "./CaptionControls";
import { CaptionAppearance } from "./CaptionAppearance";
import { GeminiDock, type DockAudioState } from "./GeminiDock";
import { micKindLabel } from "@/lib/remote-mic";
import { AccountMenu } from "@/components/AccountMenu";
import { transitionKey, useRoomSync } from "@/lib/account-sync";
import { useRoomWallet } from "@/hooks/use-room-wallet";
import { WalletBadge } from "@/components/present/WalletBadge";
import { KvTagFilter } from "./KvTags";
import { KvLibraryPanel } from "./KvLibraryPanel";
import { TransitionPanel } from "./TransitionPanel";
import { HtmlArtifactFrame } from "./HtmlArtifactFrame";
import {
  MAX_HTML_ARTIFACT_BYTES,
  loadSavedHtmlArtifact,
  saveHtmlArtifact,
  type HtmlArtifactEvent,
  type HtmlArtifactState,
} from "@/lib/html-artifact";
import { MicInvite } from "@/components/station/MicInvite";
import {
  activeKvVariant,
  liveKvItem,
  loadKvLibrary,
  matchesKvTag,
  normalizeKvTags,
  loadPrimaryKvAspect,
  resolutionBadge,
  saveKvLibrary,
  savePrimaryKvAspect,
  sortKvItems,
  type KvItem,
  type KvVariant,
} from "@/lib/kv-library";

export function ControlRoom({
  roomId,
  closingRoom = false,
  onCloseRoom,
}: {
  roomId: string;
  closingRoom?: boolean;
  onCloseRoom?: () => void;
}) {
  const history = useStageHistory();
  const { layout: draft, setLayout: setDraft } = history;
  const [program, renderProgram] = useState<StageLayout>(() => ({
    ...defaultLayout(),
    captions: defaultCaption(),
  }));
  const programRef = useRef(program);
  const [restored, setRestored] = useState(false);
  const [tab, setTab] = useState("live");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [showMiniLive, setShowMiniLive] = useState(true);
  const [miniLiveOpen, setMiniLiveOpen] = useState(true);
  const mobile = useIsMobile();
  const [previewOpen, setPreviewOpen] = useState(false);
  const dock = useQuickDock();
  const { panel: hoverDockPanel, close: closeHoverPanelNow } = dock;
  const geminiControlRef = useRef<{ start: () => void; stop: () => void } | null>(null);
  const switchTab = useCallback(
    (next: string) => {
      setTab(next);
      closeHoverPanelNow();
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    [closeHoverPanelNow],
  );
  const [mode, setMode] = useState<StageEditMode>("mask");
  const [autoLive, setAutoLive] = useState(false);
  const [dockMuted, setDockMuted] = useState(false);
  const [dockAudio, setDockAudio] = useState<DockAudioState>({
    status: "idle",
    sourceKind: "local",
    sourceName: "ไมค์จาก Chrome (เครื่องนี้)",
    muted: false,
    tauriConnected: false,
  });
  const [zoom, setZoom] = useState(0);
  const [notice, setNotice] = useState("");
  const [templates, setTemplates] = useState<StageTemplate[]>([]);
  const [templateName, setTemplateName] = useState("");
  const [kvItems, setKvItems] = useState<KvItem[]>([]);
  const [kvTag, setKvTag] = useState("");
  const [primaryKvAspect, setPrimaryKvAspect] = useState<string | null>(null);
  const [htmlArtifact, setHtmlArtifact] = useState<HtmlArtifactState | null>(null);
  const [htmlPasteOpen, setHtmlPasteOpen] = useState(false);
  const [htmlPasteDraft, setHtmlPasteDraft] = useState("");
  const htmlSeqRef = useRef(0);
  const htmlCmdRef = useRef<((ev: Omit<HtmlArtifactEvent, "seq">) => void) | null>(null);
  const [uploading, setUploading] = useState(false);
  const workspace = useRef<HTMLDivElement | null>(null);
  const commit = useCallback((action: SetStateAction<StageLayout>) => {
    const next = typeof action === "function" ? action(programRef.current) : action;
    programRef.current = next;
    renderProgram(next);
    return next;
  }, []);
  const onCommand = useCallback(
    (command: ShowCommand) => commit((current) => reduceShowCommand(current, command)),
    [commit],
  );
  const session = useBroadcastSession(roomId, onCommand);
  const { start, stop, sendLayout } = session;
  const cameraDirectory = useCameraDirectory(roomId, session.participants);
  const sync = useRoomSync(roomId);
  const wallet = useRoomWallet(roomId);
  const { saveState } = sync;
  useEffect(() => {
    void start("director");
    return stop;
  }, [start, stop]);
  useEffect(() => {
    if (!restored) return;
    sendLayout(program);
    try {
      sessionStorage.setItem(`relay-program-${roomId}`, JSON.stringify(program));
    } catch {
      /* optional recovery */
    }
  }, [program, sendLayout, restored, roomId]);
  useEffect(() => {
    if (!restored) return;
    saveState({
      holdTexts: draft.holdTexts,
      holdImages: draft.holdImages,
      quickSlots: draft.quickSlots,
      program,
      kvItems,
      primaryKvAspect,
      transition: draft.transition,
      transitionMs: draft.transitionMs,
    });
  }, [
    draft.holdTexts,
    draft.holdImages,
    draft.quickSlots,
    draft.transition,
    draft.transitionMs,
    kvItems,
    primaryKvAspect,
    program,
    restored,
    saveState,
  ]);
  useEffect(() => {
    if (!sync.ready || restored) return;
    setTemplates(loadTemplates(localStorage));
    setPrimaryKvAspect(sync.remotePrimaryKvAspect ?? loadPrimaryKvAspect(roomId));
    setHtmlArtifact(loadSavedHtmlArtifact(roomId));
    try {
      const holdTexts = JSON.parse(localStorage.getItem(HOLD_KEY) ?? "null");
      const holdImages = JSON.parse(localStorage.getItem(HOLD_IMG_KEY) ?? "null");
      const quickSlots = JSON.parse(localStorage.getItem(`relay-slots-${roomId}`) ?? "null");
      const savedTransition = JSON.parse(localStorage.getItem(transitionKey(roomId)) ?? "null") as {
        transition?: StageLayout["transition"];
        transitionMs?: number;
      } | null;
      const savedProgram = JSON.parse(sessionStorage.getItem(`relay-program-${roomId}`) ?? "null");
      if (savedProgram?.layers && savedProgram?.aspect?.w > 0 && savedProgram?.aspect?.h > 0) {
        const recovered = normalizeLayout(savedProgram as StageLayout);
        if (recovered.captions?.liveTranslation) {
          recovered.captions = finishLiveCaption(recovered.captions);
        }
        const withTransition = {
          ...recovered,
          ...(savedTransition?.transition ? { transition: savedTransition.transition } : {}),
          ...(savedTransition?.transitionMs ? { transitionMs: savedTransition.transitionMs } : {}),
        };
        commit(withTransition);
        setDraft(withTransition, false);
      } else if (savedTransition?.transition || savedTransition?.transitionMs) {
        commit((current) => ({
          ...current,
          ...(savedTransition.transition ? { transition: savedTransition.transition } : {}),
          ...(savedTransition.transitionMs ? { transitionMs: savedTransition.transitionMs } : {}),
        }));
      }
      setDraft(
        (current) => ({
          ...current,
          ...(holdTexts ? { holdTexts: { ...current.holdTexts, ...holdTexts } } : {}),
          ...(holdImages ? { holdImages } : {}),
          ...(Array.isArray(quickSlots) && quickSlots.length === 5 ? { quickSlots } : {}),
          ...(savedTransition?.transition ? { transition: savedTransition.transition } : {}),
          ...(savedTransition?.transitionMs ? { transitionMs: savedTransition.transitionMs } : {}),
        }),
        false,
      );
    } catch {
      /* persisted settings are optional */
    }
    setRestored(true);
    const loadedKvs =
      sync.remoteKvItems && sync.remoteKvItems.length > 0
        ? sync.remoteKvItems
        : loadKvLibrary(roomId, programRef.current.holdTexts, programRef.current.holdImages);
    setKvItems(loadedKvs);
    const preloadUrls = Array.from(
      new Set(
        loadedKvs.flatMap((item) =>
          item.variants.map((v) => v.url).filter((u) => /^https?:\/\//i.test(u)),
        ),
      ),
    );
    if (preloadUrls.length) {
      commit((current) => ({ ...current, preloadImages: preloadUrls }));
    }
  }, [
    roomId,
    setDraft,
    commit,
    restored,
    sync.ready,
    sync.remoteKvItems,
    sync.remotePrimaryKvAspect,
  ]);
  // Live cross-device KV sync: when another device on the same account updates KV, apply it here.
  useEffect(() => {
    if (!restored || sync.kvSyncVersion === 0) return;
    if (sync.remoteKvItems && sync.remoteKvItems.length > 0) {
      setKvItems(sync.remoteKvItems);
      const preloadUrls = Array.from(
        new Set(
          sync.remoteKvItems.flatMap((item) =>
            item.variants.map((v) => v.url).filter((u) => /^https?:\/\//i.test(u)),
          ),
        ),
      );
      if (preloadUrls.length) {
        commit((current) => ({ ...current, preloadImages: preloadUrls }));
      }
    }
    setPrimaryKvAspect(sync.remotePrimaryKvAspect);
  }, [sync.kvSyncVersion, sync.remoteKvItems, sync.remotePrimaryKvAspect, restored, commit]);
  useEffect(() => {
    if (!restored || !autoLive) return;
    commit((current) => takeScene(current, draft));
  }, [autoLive, draft, restored, commit]);
  const streams = emptyStreams();
  for (const source of SOURCES)
    streams[source.id] =
      session.participants.find((p) => p.role === source.id && p.stream)?.stream ?? null;
  const active = draft.activeLayer,
    layer = draft.layers[active];
  const dirty = sceneIsDirty(program, draft);
  const take = () => {
    commit((current) => takeScene(current, draft));
    setNotice(
      program.blackout || program.hold?.target === "stage"
        ? "อัปเดตฉากแล้ว กด LIVE เพื่อกลับจากจอดำหรือ KV"
        : "ส่ง Preview ขึ้น Program แล้ว",
    );
  };
  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void workspace.current?.requestFullscreen().catch(() => setNotice("เปิดเต็มจอไม่สำเร็จ"));
  };
  useShowKeyboard(onCommand, fullscreen, history.undo, history.redo, take);
  const copy = async (view: RoomLinkView) => {
    try {
      await navigator.clipboard.writeText(joinInviteUrl(window.location.origin, roomId, view));
      setNotice(
        `คัดลอกลิงก์ ${view === "presenter" ? "Presenter" : view === "captions" ? "ซับแปลสด Realtime" : view} แล้ว`,
      );
    } catch {
      setNotice("คัดลอกลิงก์ไม่สำเร็จ กรุณาเปิดลิงก์แล้วคัดลอกจากแถบที่อยู่");
    }
  };
  const select = (id: SourceId) => setDraft((current) => ({ ...current, activeLayer: id }), false);
  const changeLayer = (id: SourceId, patch: Partial<LayerRect>) =>
    setDraft((current) => ({
      ...current,
      layers: {
        ...current.layers,
        [id]: { ...freezeContent(current.layers[id], current.aspect), ...patch },
      },
    }));
  const sourceSize = (id: SourceId, size: SourceSize) =>
    setDraft((current) => {
      const next = receiveSourceSize(current.layers[id], current.aspect, size);
      return next === current.layers[id]
        ? current
        : { ...current, layers: { ...current.layers, [id]: next } };
    }, false);
  const setCaptions = (next: CaptionTrack) =>
    commit((current) => ({
      ...current,
      captions: { ...next, sequence: (current.captions?.sequence ?? 0) + 1 },
    }));
  const publish = (source: string, text: string, pair: Pair = sync.translation, live = false) =>
    commit((current) => ({
      ...current,
      captions: (live ? publishLiveCaption : publishCaption)(
        {
          ...(current.captions ?? defaultCaption()),
          sourceLanguage: pair.source,
          targetLanguage: pair.target,
        },
        source,
        text,
      ),
    }));
  const setImage = (id: HoldSlideId | SourceId, url: string | undefined) => {
    const apply = (current: StageLayout) => {
      const holdImages = { ...current.holdImages };
      if (url) holdImages[id] = url;
      else delete holdImages[id];
      return { ...current, holdImages };
    };
    setDraft((current) => {
      const next = apply(current);
      localStorage.setItem(HOLD_IMG_KEY, JSON.stringify(next.holdImages));
      return next;
    });
    // A deck's standby image is a safety net, so it reaches LIVE without waiting for TAKE.
    if (isSourceId(id))
      commit((current) => {
        const next = apply(current);
        if (!url) next.deckStandby = { ...current.deckStandby, [id]: false };
        return next;
      });
  };
  const removeImage = (id: HoldSlideId | SourceId) => setImage(id, undefined);
  const toggleDeckStandby = (id: SourceId) =>
    commit((current) => ({
      ...current,
      deckStandby: { ...current.deckStandby, [id]: !current.deckStandby?.[id] },
    }));
  const upload = async (id: HoldSlideId | SourceId | "kv", file: File | undefined) => {
    if (!file) return undefined;
    if (!HOLD_IMAGE_TYPES.includes(file.type) || file.size > HOLD_IMAGE_MAX_BYTES) {
      setNotice("ใช้ภาพ PNG/JPEG/WebP ขนาดไม่เกิน 5 MB");
      return undefined;
    }
    setUploading(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 8192)
        binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      const result = await uploadHoldImage({
        data: { roomId, slide: id, type: file.type as "image/png", data: btoa(binary) },
      });
      if (id !== "kv") setImage(id, result.url);
      return result.url;
    } catch {
      setNotice("อัปโหลดภาพพักจอไม่สำเร็จ กรุณาลองใหม่");
      return undefined;
    } finally {
      setUploading(false);
    }
  };
  const persistKvItems = (next: KvItem[]) => {
    setKvItems(next);
    saveKvLibrary(roomId, next);
    void sync.saveKvNow(next, primaryKvAspect);
  };
  const updateKvItems = (next: KvItem[]) => {
    persistKvItems(next);
    const urls = Array.from(
      new Set(
        next.flatMap((item) =>
          item.variants.map((v) => v.url).filter((u) => /^https?:\/\//i.test(u)),
        ),
      ),
    );
    commit((current) => {
      let nextHold = current.hold;
      if (current.hold?.target === "stage") {
        const liveItem = next.find(
          (item) =>
            (current.hold?.kvId && item.id === current.hold.kvId) ||
            (!current.hold?.kvId && item.builtInHoldId && item.builtInHoldId === current.hold?.id),
        );
        if (liveItem) {
          const nextVariant = activeKvVariant(liveItem);
          const nextUrl = nextVariant?.url;
          if (
            nextUrl !== current.hold.customImage ||
            liveItem.title !== current.hold.customTitle ||
            liveItem.subtitle !== current.hold.customSubtitle
          ) {
            nextHold = {
              ...current.hold,
              customImage: nextUrl,
              customTitle: liveItem.title,
              customSubtitle: liveItem.subtitle,
              kvId: liveItem.id,
            };
          }
        }
      }
      // Also keep built-in holdImages (shortcuts 1–3) synced with their Primary variant.
      const nextHoldImages = { ...current.holdImages };
      for (const item of next) {
        if (!item.builtInHoldId) continue;
        const primaryUrl = activeKvVariant(item)?.url;
        if (primaryUrl) nextHoldImages[item.builtInHoldId] = primaryUrl;
        else delete nextHoldImages[item.builtInHoldId];
      }
      return {
        ...current,
        preloadImages: urls,
        hold: nextHold,
        holdImages: nextHoldImages,
      };
    });
    // Sync built-in wait/title/technical titles back to holdTexts so shortcuts 1–3 stay in sync.
    const builtIns = next.filter((item) => item.builtInHoldId);
    if (builtIns.length) {
      setDraft((current) => {
        const holdTexts = { ...current.holdTexts };
        for (const item of builtIns) {
          const hid = item.builtInHoldId!;
          holdTexts[hid] = { title: item.title, subtitle: item.subtitle };
        }
        localStorage.setItem(HOLD_KEY, JSON.stringify(holdTexts));
        return { ...current, holdTexts };
      });
    }
  };
  const fireKvLive = (item: KvItem, variant?: KvVariant) => {
    const selectedVariant = variant ?? activeKvVariant(item);
    commit((current) => ({
      ...current,
      blackout: false,
      hold: {
        id: item.builtInHoldId ?? "title",
        target: "stage",
        customImage: selectedVariant?.url,
        customTitle: item.title,
        customSubtitle: item.subtitle,
        kvId: item.id,
      },
    }));
    setNotice("");
  };
  const clearKvLive = () => {
    commit((current) => ({ ...current, hold: null, blackout: false }));
    setNotice("");
  };
  const hasDeckSignal = (id: SourceId) => Boolean(streams[id] || program.holdImages?.[id]);
  const showDeckLive = (id: SourceId) => {
    if (!hasDeckSignal(id)) {
      setNotice(
        `${sourceTitle(id, draft.layers[id].name)} ยังไม่มีสัญญาณภาพ (Offline) — กรุณาเชื่อมต่อเครื่องส่งก่อนกดขึ้น LIVE`,
      );
      return;
    }
    commit((current) => ({
      ...showOnlyDeck(current, id),
      ...(current.htmlArtifact ? { htmlArtifact: { ...current.htmlArtifact, live: false } } : {}),
    }));
    setNotice(`สลับเป็น ${sourceTitle(id, draft.layers[id].name)} บนจอ LIVE แล้ว`);
  };
  const loadHtmlArtifactFile = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    if (!text.trim()) {
      setNotice("ไฟล์ HTML ว่างเปล่า");
      return;
    }
    if (new Blob([text]).size > MAX_HTML_ARTIFACT_BYTES) {
      setNotice("ไฟล์ HTML ใหญ่เกิน 400 KB (แนะนำให้แยกไฟล์ภาพออกหรือลดขนาดโค้ด)");
      return;
    }
    const next: HtmlArtifactState = {
      id: crypto.randomUUID(),
      title: file.name.replace(/\.html?$/i, "") || "HTML Artifact",
      html: text,
      live: !!program.htmlArtifact?.live,
      eventLog: [],
    };
    htmlSeqRef.current = 0;
    setHtmlArtifact(next);
    saveHtmlArtifact(roomId, next);
    if (next.live) {
      commit((current) => ({ ...current, hold: null, blackout: false, htmlArtifact: next }));
    }
    setNotice(`โหลด HTML Artifact "${next.title}" แล้ว — กด "ส่ง HTML ขึ้น LIVE" ได้ทันที`);
  };
  const applyPastedHtmlArtifact = () => {
    const text = htmlPasteDraft.trim();
    if (!text) return;
    if (new Blob([text]).size > MAX_HTML_ARTIFACT_BYTES) {
      setNotice("โค้ด HTML ใหญ่เกิน 400 KB");
      return;
    }
    const next: HtmlArtifactState = {
      id: crypto.randomUUID(),
      title: "Claude Artifact (HTML)",
      html: text,
      live: !!program.htmlArtifact?.live,
      eventLog: [],
    };
    htmlSeqRef.current = 0;
    setHtmlArtifact(next);
    saveHtmlArtifact(roomId, next);
    setHtmlPasteOpen(false);
    setHtmlPasteDraft("");
    if (next.live) {
      commit((current) => ({ ...current, hold: null, blackout: false, htmlArtifact: next }));
    }
    setNotice('นำเข้าโค้ด HTML Artifact แล้ว — กด "ส่ง HTML ขึ้น LIVE" ได้ทันที');
  };
  const toggleHtmlArtifactLive = () => {
    if (!htmlArtifact) return;
    const nextLive = !program.htmlArtifact?.live;
    const nextState: HtmlArtifactState = { ...htmlArtifact, live: nextLive };
    setHtmlArtifact(nextState);
    commit((current) => ({
      ...current,
      ...(nextLive ? { hold: null, blackout: false } : {}),
      htmlArtifact: nextState,
    }));
    setNotice(
      nextLive
        ? `ส่ง HTML Artifact "${htmlArtifact.title}" ขึ้นจอ LIVE แล้ว (เปลี่ยนหน้าตรงนี้ จอ Presenter เปลี่ยนตามทันที)`
        : "ปิด HTML Artifact บนจอ LIVE แล้ว",
    );
  };
  const emitHtmlArtifactEvent = (ev: Omit<HtmlArtifactEvent, "seq">) => {
    const seq = ++htmlSeqRef.current;
    const stamped = { ...ev, seq } as HtmlArtifactEvent;
    setHtmlArtifact((prev) => {
      if (!prev) return prev;
      const baseLog = prev.eventLog ?? [];
      const nextLog =
        stamped.type === "scroll" && baseLog[baseLog.length - 1]?.type === "scroll"
          ? [...baseLog.slice(0, -1), stamped]
          : [...baseLog, stamped].slice(-40);
      const updated: HtmlArtifactState = {
        ...prev,
        lastEvent: stamped,
        eventLog: nextLog,
      };
      if (programRef.current.htmlArtifact?.live) {
        commit((current) => ({
          ...current,
          htmlArtifact: { ...updated, live: true },
        }));
      }
      return updated;
    });
  };
  const sendHtmlNavKey = (key: string) => {
    const ev = { type: "key" as const, key, code: key };
    htmlCmdRef.current?.(ev);
    emitHtmlArtifactEvent(ev);
  };
  const resetHtmlArtifactSlide = () => {
    if (!htmlArtifact) return;
    const reset: HtmlArtifactState = {
      ...htmlArtifact,
      id: crypto.randomUUID(),
      lastEvent: undefined,
      eventLog: [],
    };
    htmlSeqRef.current = 0;
    setHtmlArtifact(reset);
    if (program.htmlArtifact?.live) {
      commit((current) => ({ ...current, htmlArtifact: { ...reset, live: true } }));
    }
    setNotice("รีเซ็ต HTML Artifact กลับไปหน้าแรกแล้ว");
  };
  const hideDeckLive = (id: SourceId) => {
    setNotice("");
    commit((current) => ({
      ...current,
      layers: {
        ...current.layers,
        [id]: { ...current.layers[id], visible: false },
      },
    }));
  };
  const isDeckOnProgram = (id: SourceId) =>
    !program.hold &&
    !program.htmlArtifact?.live &&
    !program.blackout &&
    !program.deckStandby?.[id] &&
    program.layers[id].visible;
  const isDeckLiveNow = (id: SourceId) => isDeckOnProgram(id) && hasDeckSignal(id);
  const showProgramPreview =
    tab !== "live" && showMiniLive && hoverDockPanel !== "stream" && !(tab === "stream" && mobile);
  const toggleCamera = (id: SourceId) => (isDeckLiveNow(id) ? hideDeckLive(id) : showDeckLive(id));
  const liveKv = liveKvItem(kvItems, program);
  const kvTags = useMemo(
    () => normalizeKvTags(kvItems.flatMap((item) => normalizeKvTags(item.tags))),
    [kvItems],
  );
  const activeTag = kvTags.find((tag) => tag.toLowerCase() === kvTag.toLowerCase()) ?? "";
  const filteredKvs = useMemo(
    () => sortKvItems(kvItems).filter((item) => matchesKvTag(item, activeTag)),
    [kvItems, activeTag],
  );
  const pinnedKvs = filteredKvs.filter((i) => i.pinned);
  const tagFilter = <KvTagFilter tags={kvTags} value={activeTag} onChange={setKvTag} />;
  const allTemplates = [...BUILT_IN_TEMPLATES, ...templates];
  return (
    <main className="control-room">
      <header className="control-header">
        <Link to="/rooms" className="control-brand" title="กลับไปห้องของฉัน">
          <RelayMascot className="control-brand-mascot" />
          live <span>relay</span>
        </Link>
        <div className="control-room-id">
          {sync.roomName || `ROOM ${roomId.slice(0, 8).toUpperCase()}`}{" "}
          <span className={`control-badge${session.connected ? " is-online" : ""}`}>
            {session.connected ? "เชื่อมต่อแล้ว" : "กำลังเชื่อมต่อ"}
          </span>
        </div>
        <div className="control-actions">
          <Button asChild size="sm">
            <a
              href={roomPath(roomId, "present")}
              title="Meeting: นำเสนอจากเครื่องเดียวพร้อมซับ ไม่ต้องกด TAKE"
            >
              ไปโหมด Meeting
            </a>
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline">
                <Monitor size={14} /> จอฉาย <ChevronDown size={13} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuItem
                onClick={() => {
                  window.open(
                    roomPath(roomId, "presenter"),
                    `presenter-${roomId}`,
                    "popup,width=1280,height=720",
                  );
                }}
              >
                <ExternalLink size={14} /> เปิด Presenter (หน้าต่างแยก)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => void copy("presenter")}>
                <Copy size={14} /> คัดลอก Presenter Link
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <a href={roomPath(roomId, "stage")} target="_blank" rel="noreferrer">
                  <Monitor size={14} /> จอฉายพร้อมปุ่มลัด
                </a>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => {
                  window.open(
                    roomPath(roomId, "captions"),
                    `captions-${roomId}`,
                    "popup,width=1100,height=340",
                  );
                }}
              >
                <Captions size={14} /> เปิดหน้าต่างซับแยก (Realtime)
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button size="sm" variant="outline" onClick={() => setInviteOpen(true)}>
            <Link2 size={14} /> เชิญ / PIN
          </Button>
          {onCloseRoom && (
            <Button
              size="sm"
              variant="ghost"
              disabled={closingRoom}
              onClick={onCloseRoom}
              title="ปิดห้องหยุดรับภาพทั้งหมด"
            >
              <Power size={14} /> ปิดห้อง
            </Button>
          )}
          <WalletBadge wallet={wallet.wallet} error={wallet.error} onRedeem={wallet.redeem} />
          <AccountMenu />
        </div>
      </header>
      <div className="control-main">
        <div className="control-summary is-slim">
          <div className="control-slim-left">
            <h1>Stage</h1>
            <span
              role="status"
              className={`control-state-pill ${
                program.blackout ? "is-blackout" : program.hold ? "is-hold" : "is-live"
              }`}
            >
              {program.blackout
                ? "จอดำ"
                : program.hold
                  ? `${program.hold.target === "stage" ? "KV" : deckLabel(program.hold.target)} · ${program.hold.customTitle || program.holdTexts[program.hold.id].title}`
                  : "LIVE"}
            </span>
            <span className="control-slim-meta">
              {SOURCES.filter((s) => streams[s.id]).length}/{SOURCES.length} Deck
            </span>
          </div>
          <div className="control-take-group">
            {dirty && (
              <span className="control-dirty" role="status">
                Preview รอส่ง
              </span>
            )}
            {(dockMuted || ["live", "connecting", "reconnecting"].includes(dockAudio.status)) && (
              <button
                type="button"
                className={`control-mic-mute-chip${dockMuted ? " is-muted" : ""}`}
                onClick={() => setDockMuted((m) => !m)}
                aria-label={dockMuted ? "เปิดไมค์ Dock" : "ปิดไมค์ Dock"}
                title={`${dockMuted ? "เปิดไมค์" : "ปิดไมค์"} · ${dockAudio.sourceName}`}
                aria-pressed={dockMuted}
              >
                {dockMuted ? <MicOff size={16} /> : <Mic size={16} />}
              </button>
            )}
            <label
              className="control-autolive-toggle"
              title="เปิดเพื่อให้อัปเดตออกจอ LIVE ทันทีที่ปรับเฟรมโดยไม่ต้องกด TAKE"
            >
              <input
                type="checkbox"
                checked={autoLive}
                onChange={(e) => setAutoLive(e.target.checked)}
              />
              <span>Auto-Live</span>
            </label>
            <Button size="sm" className="control-take" onClick={take}>
              TAKE <kbd>Space</kbd>
            </Button>
          </div>
        </div>
        {(notice || session.error) && (
          <p className={session.error ? "control-error" : "control-notice"} role="status">
            {session.error || notice}
          </p>
        )}
        <Tabs value={tab} onValueChange={switchTab}>
          <TabsContent value="live">
            <div className="control-monitor-grid">
              <section className="control-card control-preview">
                <div className="control-section-heading">
                  {mobile ? (
                    <button
                      className="control-preview-toggle"
                      aria-expanded={previewOpen}
                      onClick={() => setPreviewOpen((open) => !open)}
                    >
                      {previewOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                      {previewOpen ? "ย่อ Preview" : "ดู Preview"}
                    </button>
                  ) : (
                    <h2>PREVIEW · ฉากที่เตรียม</h2>
                  )}
                  <Button variant="outline" onClick={() => setTab("stage")}>
                    แก้ไขฉาก
                  </Button>
                </div>
                {(!mobile || previewOpen) && (
                  <>
                    <StageCanvas
                      layout={{
                        ...draft,
                        hold: null,
                        blackout: false,
                        captions: program.captions ?? defaultCaption(),
                        timer: program.timer,
                      }}
                      streams={streams}
                      caption=""
                      editable={false}
                    />
                    <p className="control-muted">กด TAKE เพื่อส่งฉากนี้ขึ้น Program</p>
                  </>
                )}
              </section>
              <section className="control-card control-program">
                <h2>● PROGRAM · ผู้ชมเห็นภาพนี้</h2>
                <StageCanvas layout={program} streams={streams} caption="" editable={false} />
                <p className="control-muted">
                  {program.blackout
                    ? "จอดำ · กด LIVE เพื่อกลับภาพสด"
                    : program.hold?.target === "stage"
                      ? `KV · ${program.hold.customTitle ?? program.holdTexts[program.hold.id].title} · กด LIVE เพื่อกลับภาพสด`
                      : "ภาพสดจากเวที"}
                </p>
              </section>
            </div>
            <div className="live-lower-grid">
              <section className="control-card live-decks-card">
                <div className="control-section-heading mb-3">
                  <h2>Decks · เลือกภาพสด</h2>
                  <Button size="sm" variant="ghost" onClick={() => setTab("sources")}>
                    ดูพรีวิวทุกจอ
                  </Button>
                </div>
                <div className="live-decks-compact">
                  {SOURCES.map((s) => {
                    const hasSignal = hasDeckSignal(s.id);
                    const liveNow = isDeckLiveNow(s.id);
                    return (
                      <div key={s.id} className={`live-deck-chip${liveNow ? " is-on" : ""}`}>
                        <button
                          type="button"
                          className="live-deck-chip-info"
                          onClick={() => {
                            select(s.id);
                            setTab("sources");
                          }}
                          title="ดูรายละเอียดและตั้งค่า Deck นี้"
                        >
                          <span
                            className={`control-source-dot${streams[s.id] ? " is-online" : ""}`}
                          />
                          <strong>{deckLabel(s.id)}</strong>
                          <small>{streams[s.id] ? "Online" : "Offline"}</small>
                        </button>
                        <button
                          type="button"
                          disabled={!hasSignal && !liveNow}
                          title={
                            !hasSignal && !liveNow ? "รอสัญญาณภาพจากเครื่องส่งก่อนส่งขึ้น LIVE" : undefined
                          }
                          className={`live-deck-go-btn${liveNow ? " is-live" : ""}`}
                          onClick={() => (liveNow ? hideDeckLive(s.id) : showDeckLive(s.id))}
                        >
                          {liveNow ? "● LIVE" : hasSignal ? "ขึ้น LIVE" : "รอสัญญาณ"}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>

              <section className="control-card live-kv-card">
                <div className="control-section-heading mb-3">
                  <h2>KV ปักหมุด · ส่งขึ้นจอทันที</h2>
                  <div className="flex items-center gap-1.5">
                    {program.hold && (
                      <Button size="sm" variant="destructive" onClick={clearKvLive}>
                        กลับภาพสด
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => setTab("hold")}>
                      จัดการ KV
                    </Button>
                  </div>
                </div>
                {tagFilter}
                <div className="kv-pinned-grid">
                  {pinnedKvs.map((item) => {
                    const variant = activeKvVariant(item);
                    const isLive = item === liveKv;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`kv-pinned-card${isLive ? " is-live" : ""}`}
                        aria-pressed={isLive}
                        aria-label={isLive ? `กลับภาพสดจาก ${item.title}` : `ส่ง ${item.title} ขึ้นจอ`}
                        onClick={() => (isLive ? clearKvLive() : fireKvLive(item, variant))}
                      >
                        <div className="kv-pinned-thumb">
                          {variant ? (
                            <img src={variant.url} alt={item.title} draggable={false} />
                          ) : (
                            <span>{item.title}</span>
                          )}
                        </div>
                        <div className="kv-pinned-meta">
                          <strong>{item.title}</strong>
                          <small>
                            {variant ? resolutionBadge(variant) : item.note || "สไลด์ข้อความ"}
                          </small>
                        </div>
                        <span className="kv-pinned-status">{isLive ? "● LIVE" : "ส่งขึ้นจอ"}</span>
                      </button>
                    );
                  })}
                  {pinnedKvs.length === 0 && (
                    <p className="control-muted text-xs">
                      {activeTag ? `ไม่มี KV ปักหมุดในแท็ก “${activeTag}”` : "ปักหมุด KV เพื่อกดส่งด่วนจากที่นี่"}
                    </p>
                  )}
                </div>
              </section>
            </div>
          </TabsContent>
          <TabsContent value="links">
            <section className="control-card">
              <h2>ลิงก์ของห้องนี้</h2>
              <p className="control-muted">ส่งลิงก์ให้แต่ละเครื่องที่จะแชร์จอ แต่ละลิงก์คือ 1 Deck</p>
              <GuestAccessPanel roomId={roomId} />
              <ul className="control-link-list">
                {SOURCES.map((s) => (
                  <li key={s.id}>
                    <span
                      className={`relay-connection-light${streams[s.id] ? " is-online" : ""}`}
                    />
                    <strong>{deckLabel(s.id)}</strong>
                    <span className="control-muted">
                      {streams[s.id] ? "กำลังส่งภาพ" : "ยังไม่เชื่อมต่อ"}
                    </span>
                    <Button variant="outline" size="sm" onClick={() => void copy(s.id)}>
                      คัดลอกลิงก์
                    </Button>
                    <Button asChild variant="ghost" size="sm">
                      <a href={roomPath(roomId, s.id)} target="_blank" rel="noreferrer">
                        เปิด
                      </a>
                    </Button>
                  </li>
                ))}
                <li>
                  <span
                    className={`relay-connection-light${session.participants.some((p) => p.role === "translation-display") ? " is-online" : ""}`}
                  />
                  <strong>Presenter เต็มจอ</strong>
                  <span className="control-muted">เปิดบนเครื่องที่ต่อโปรเจกเตอร์</span>
                  <Button variant="outline" size="sm" onClick={() => void copy("presenter")}>
                    คัดลอกลิงก์
                  </Button>
                  <Button asChild variant="ghost" size="sm">
                    <a href={roomPath(roomId, "presenter")} target="_blank" rel="noreferrer">
                      เปิด
                    </a>
                  </Button>
                </li>
                <li>
                  <span
                    className={`relay-connection-light${session.participants.some((p) => p.role === "translation-display") ? " is-online" : ""}`}
                  />
                  <strong>หน้าต่างซับแปลสด Realtime (แยกจอ)</strong>
                  <span className="control-muted">เปิดเฉพาะซับแปลสดบนอีกหน้าต่าง จอเสริม หรือ OBS</span>
                  <Button variant="outline" size="sm" onClick={() => void copy("captions")}>
                    คัดลอกลิงก์
                  </Button>
                  <Button asChild variant="ghost" size="sm">
                    <a href={roomPath(roomId, "captions")} target="_blank" rel="noreferrer">
                      เปิด
                    </a>
                  </Button>
                </li>
                <li>
                  <span
                    className={`relay-connection-light${dockAudio.sourceKind === "tauri" ? " is-online" : ""}`}
                  />
                  <strong>Live Relay App · ส่งเสียงข้ามแท็บ (Tauri)</strong>
                  <span className="control-muted">
                    Room ID: <code>{roomId}</code> · ใช้คู่กับ PIN ด้านบน
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      void navigator.clipboard
                        .writeText(companionMicEndpoint(window.location.origin))
                        .then(() => setNotice("คัดลอกลิงก์ API สำหรับ Live Relay App แล้ว"))
                        .catch(() => setNotice("คัดลอกลิงก์ไม่สำเร็จ"));
                    }}
                  >
                    คัดลอกลิงก์ App
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      void navigator.clipboard
                        .writeText(roomId)
                        .then(() => setNotice("คัดลอก Room ID แล้ว"))
                        .catch(() => setNotice("คัดลอก Room ID ไม่สำเร็จ"));
                    }}
                  >
                    คัดลอก Room ID
                  </Button>
                </li>
              </ul>
            </section>
          </TabsContent>
          <TabsContent value="sound">
            <div className="translate-tab-stack">
              <section className="control-card">
                <div className="control-section-heading">
                  <div>
                    <h2>Sound · จัดการแหล่งเสียง &amp; Live Relay App</h2>
                    <p className="control-muted">
                      ดูแหล่งเสียงที่กำลังใช้แปล ปิด/เปิดไมค์ของ Dock และคัดลอกลิงก์เชื่อมต่อแอปส่งเสียงข้ามแท็บ
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant={dockMuted ? "destructive" : "outline"}
                      aria-pressed={dockMuted}
                      onClick={() => setDockMuted((m) => !m)}
                    >
                      {dockMuted ? (
                        <>
                          <VolumeX size={16} /> ไมค์ Dock ปิดอยู่ · กดเปิด
                        </>
                      ) : (
                        <>
                          <Volume2 size={16} /> ปิดไมค์ Dock
                        </>
                      )}
                    </Button>
                    <Button type="button" onClick={() => setTab("translate")}>
                      ไปหน้าแปลสด
                    </Button>
                  </div>
                </div>

                <div className="translate-quick-bar">
                  <div className="translate-quick-group">
                    <span>แหล่งเสียงที่กำลังใช้งาน</span>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`control-mic-source-pill is-${dockAudio.sourceKind}${dockMuted ? " is-muted" : ""}`}
                      >
                        {dockMuted ? (
                          <MicOff size={13} />
                        ) : dockAudio.sourceKind === "tauri" ? (
                          <Laptop size={13} />
                        ) : (
                          <Mic size={13} />
                        )}
                        {micKindLabel(dockAudio.sourceKind)}
                        {dockAudio.sourceKind !== "local" ? ` · ${dockAudio.sourceName}` : ""}
                      </span>
                      <span className="control-muted text-xs">
                        {dockAudio.sourceKind === "tauri"
                          ? "กำลังรับเสียงจาก Live Relay App บน Desktop (ไม่ใช่ไมค์ของ Chrome)"
                          : dockAudio.tauriConnected
                            ? `พบ Live Relay App (${dockAudio.tauriName}) เชื่อมต่ออยู่ — ไปเลือกใช้ได้ที่แท็บ แปลสด`
                            : dockAudio.status === "live"
                              ? dockMuted
                                ? "กำลังเชื่อมต่อ (ปิดไมค์ชั่วคราว)"
                                : "กำลังรับเสียงจากไมค์ Chrome"
                              : "ยังไม่เริ่มแปล — เลือกแหล่งเสียงและกดเริ่มได้ที่แท็บ แปลสด"}
                      </span>
                    </div>
                  </div>

                  <div className="translate-quick-group">
                    <span>
                      <Laptop size={13} className="inline mr-1" /> Live Relay App (Rust/Tauri ·
                      ส่งเสียงข้ามแท็บ)
                    </span>
                    <code className="mic-invite-code">Room ID: {roomId}</code>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          void navigator.clipboard
                            .writeText(companionMicEndpoint(window.location.origin))
                            .then(() => setNotice("คัดลอกลิงก์ API สำหรับ Live Relay App แล้ว"))
                            .catch(() => setNotice("คัดลอกลิงก์ไม่สำเร็จ"));
                        }}
                      >
                        <Copy size={14} /> คัดลอกลิงก์สำหรับ App
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          void navigator.clipboard
                            .writeText(roomId)
                            .then(() => setNotice("คัดลอก Room ID แล้ว"))
                            .catch(() => setNotice("คัดลอก Room ID ไม่สำเร็จ"));
                        }}
                      >
                        <Copy size={14} /> คัดลอก Room ID
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setTab("links")}
                      >
                        ดู PIN ของห้อง
                      </Button>
                    </div>
                  </div>
                </div>

                <MicInvite roomId={roomId} connected={dockAudio.sourceKind !== "local" ? 1 : 0} />
              </section>
            </div>
          </TabsContent>
          <TabsContent value="translate" forceMount className="data-[state=inactive]:hidden">
            {(() => {
              const captionTrack = program.captions ?? defaultCaption();
              const captionPos = captionTrack.style.position ?? "bottom";
              return (
                <div className="translate-tab-stack">
                  <section className="control-card">
                    <div className="control-section-heading">
                      <div>
                        <h2>แปลสด &amp; ควบคุมซับบนจอ</h2>
                        <p className="control-muted">
                          เมื่อเริ่มแปล ระบบจะกันพื้นที่ซับไว้แม้การเชื่อมต่อหลุด กดซ่อนซับเพื่อคืนพื้นที่ให้สไลด์
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant={captionTrack.visible ? "default" : "outline"}
                        aria-pressed={captionTrack.visible}
                        onClick={() =>
                          setCaptions({ ...captionTrack, visible: !captionTrack.visible })
                        }
                      >
                        {captionTrack.visible ? (
                          <>
                            <Captions size={16} /> ซับเปิดอยู่ · กดเพื่อปิด
                          </>
                        ) : (
                          <>
                            <CaptionsOff size={16} /> ซับปิดอยู่ · กดเพื่อเปิด
                          </>
                        )}
                      </Button>
                    </div>

                    <div className="translate-quick-bar">
                      <div className="translate-quick-group">
                        <span>ตำแหน่งซับบนจอ Presenter</span>
                        <div className="kv-filter-row mb-0" role="group" aria-label="ตำแหน่งซับบนจอ">
                          <button
                            type="button"
                            className={`kv-filter-pill${captionPos === "top" ? " is-active" : ""}`}
                            onClick={() =>
                              setCaptions({
                                ...captionTrack,
                                style: { ...captionTrack.style, position: "top" },
                              })
                            }
                          >
                            <PanelTop size={13} className="inline mr-1" /> ด้านบน (Top)
                          </button>
                          <button
                            type="button"
                            className={`kv-filter-pill${captionPos === "bottom" ? " is-active" : ""}`}
                            onClick={() =>
                              setCaptions({
                                ...captionTrack,
                                style: { ...captionTrack.style, position: "bottom" },
                              })
                            }
                          >
                            <PanelBottom size={13} className="inline mr-1" /> ด้านล่าง (Bottom)
                          </button>
                          <button
                            type="button"
                            className={`kv-filter-pill${captionTrack.style.showLogo !== false ? " is-active" : ""}`}
                            aria-pressed={captionTrack.style.showLogo !== false}
                            onClick={() =>
                              setCaptions({
                                ...captionTrack,
                                style: {
                                  ...captionTrack.style,
                                  showLogo: captionTrack.style.showLogo === false,
                                },
                              })
                            }
                          >
                            โลโก้ซับซ้ายบน: {captionTrack.style.showLogo !== false ? "เปิด" : "ปิด"}
                          </button>
                        </div>
                      </div>

                      <div className="translate-quick-group">
                        <span>หน้าต่างซับแปลสดแยกจอ (Realtime Window)</span>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => {
                              window.open(
                                roomPath(roomId, "captions"),
                                `captions-${roomId}`,
                                "popup,width=1100,height=340",
                              );
                            }}
                          >
                            <ExternalLink size={14} /> เปิดหน้าต่างซับแยก
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => void copy("captions")}
                          >
                            <Copy size={14} /> คัดลอกลิงก์ซับ Realtime
                          </Button>
                        </div>
                      </div>
                    </div>

                    <GeminiDock
                      roomId={roomId}
                      onWallet={wallet.setWallet}
                      ready={sync.ready}
                      active={tab === "translate"}
                      settings={sync.translation}
                      onSettings={sync.saveTranslation}
                      onPublish={(source, text, pair) => publish(source, text, pair, true)}
                      onTranslationStart={() => {
                        commit((current) => {
                          const track = current.captions ?? defaultCaption();
                          if (track.reserveSpace) return current;
                          return {
                            ...current,
                            captions: {
                              ...track,
                              reserveSpace: true,
                              sequence: track.sequence + 1,
                            },
                          };
                        });
                      }}
                      onTranslationEnd={() => {
                        commit((current) =>
                          current.captions?.liveTranslation
                            ? { ...current, captions: finishLiveCaption(current.captions) }
                            : current,
                        );
                      }}
                      dockMuted={dockMuted}
                      onDockMutedChange={setDockMuted}
                      onAudioState={setDockAudio}
                      controlRef={geminiControlRef}
                    />
                    <CaptionAppearance track={captionTrack} onChange={setCaptions} />
                    <details className="control-gemini-more control-caption-manual">
                      <summary>พิมพ์ซับเองและตั้งค่าข้อความ</summary>
                      <CaptionControls
                        track={captionTrack}
                        onChange={setCaptions}
                        onPublish={publish}
                      />
                    </details>
                  </section>
                </div>
              );
            })()}
          </TabsContent>
          <TabsContent value="stream" forceMount className="data-[state=inactive]:hidden">
            <LiveStreamPanel
              key={roomId}
              roomId={roomId}
              origin={import.meta.env["VITE_CAMERA_RELAY_URL"]}
              occupied={(id) =>
                session.participants.some((p) => p.role === id) || !!program.holdImages?.[id]
              }
              receiving={(id) => !!streams[id]}
              onProgram={isDeckOnProgram}
              toggleLive={toggleCamera}
              directory={cameraDirectory}
              openPinSettings={() => setInviteOpen(true)}
            />
          </TabsContent>
          <TabsContent value="sources">
            <section className="control-card html-artifact-card mb-4">
              <div className="control-section-heading mb-3">
                <div>
                  <h2>
                    <Code2 size={17} className="inline mr-1.5" />
                    HTML / Claude Artifact Sync Deck
                  </h2>
                  <p className="control-muted">
                    อัปโหลดไฟล์ .html หรือวางโค้ดจาก Claude Artifact เพื่อเรนเดอร์คมชัดบน Presenter —
                    คลิกหรือกดลูกศรเปลี่ยนหน้าตรงนี้ จอ Presenter เปลี่ยนตามทันที
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="control-file-button">
                    <Upload size={14} className="mr-1.5" />
                    อัปโหลดไฟล์ .html
                    <input
                      type="file"
                      accept=".html,.htm,text/html"
                      onChange={(e) => {
                        void loadHtmlArtifactFile(e.target.files?.[0]);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setHtmlPasteOpen((v) => !v)}
                  >
                    <Code2 size={14} /> {htmlPasteOpen ? "ปิดช่องวางโค้ด" : "วางโค้ด HTML"}
                  </Button>
                  {htmlArtifact && (
                    <Button
                      type="button"
                      size="sm"
                      variant={program.htmlArtifact?.live ? "destructive" : "default"}
                      onClick={toggleHtmlArtifactLive}
                    >
                      {program.htmlArtifact?.live ? "● กำลัง LIVE · กดเพื่อปิด" : "ส่ง HTML ขึ้น LIVE"}
                    </Button>
                  )}
                </div>
              </div>

              {htmlPasteOpen && (
                <div className="html-artifact-paste">
                  <textarea
                    rows={5}
                    placeholder="วางโค้ด HTML จาก Claude Artifact ที่นี่ (<!DOCTYPE html>...)"
                    value={htmlPasteDraft}
                    onChange={(e) => setHtmlPasteDraft(e.target.value)}
                  />
                  <div className="flex items-center justify-end gap-2 mt-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setHtmlPasteOpen(false)}
                    >
                      ยกเลิก
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={!htmlPasteDraft.trim()}
                      onClick={applyPastedHtmlArtifact}
                    >
                      นำเข้า HTML
                    </Button>
                  </div>
                </div>
              )}

              {htmlArtifact && (
                <div className="html-artifact-controller">
                  <div className="html-artifact-bar">
                    <span className="html-artifact-name">
                      <span
                        className={`control-source-dot${program.htmlArtifact?.live ? " is-online" : ""}`}
                      />
                      <strong>{htmlArtifact.title}</strong>
                      <small className="control-muted">
                        {program.htmlArtifact?.live ? "กำลังซิงก์สดกับ Presenter" : "พร้อมส่งขึ้น LIVE"}
                      </small>
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => sendHtmlNavKey("ArrowLeft")}
                      >
                        <ChevronLeft size={14} /> ก่อนหน้า
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => sendHtmlNavKey("ArrowRight")}
                      >
                        ถัดไป <ChevronRight size={14} />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={resetHtmlArtifactSlide}
                        title="กลับไปหน้าแรกของ Artifact"
                      >
                        <RotateCcw size={13} /> หน้าแรก
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setHtmlArtifact(null);
                          saveHtmlArtifact(roomId, null);
                          commit((current) => ({ ...current, htmlArtifact: null }));
                        }}
                      >
                        <X size={13} /> ลบ
                      </Button>
                    </div>
                  </div>
                  <div className="html-artifact-stage">
                    <HtmlArtifactFrame
                      mode="controller"
                      artifact={htmlArtifact}
                      onEvent={emitHtmlArtifactEvent}
                      commandRef={htmlCmdRef}
                    />
                  </div>
                </div>
              )}
            </section>

            <div className="decks-split-layout">
              <section className="control-card">
                <div className="control-section-heading mb-3">
                  <div>
                    <h2>Decks · พรีวิวสัญญาณทุกจอ</h2>
                    <p className="control-muted">คลิกการ์ดเพื่อตั้งค่าด้านขวา หรือกดปุ่มเพื่อเปิด/ซ่อนบน LIVE</p>
                  </div>
                  <span className="deck-online-summary">
                    Online {SOURCES.filter((s) => streams[s.id]).length} / {SOURCES.length}
                  </span>
                </div>
                <div className="deck-preview-grid">
                  {SOURCES.map((s) => {
                    const online = !!streams[s.id];
                    const hasSignal = hasDeckSignal(s.id);
                    const liveNow = isDeckLiveNow(s.id);
                    const isSelected = active === s.id;
                    return (
                      <article
                        key={s.id}
                        className={`deck-preview-card${isSelected ? " is-selected" : ""}${online ? " is-online" : ""}`}
                      >
                        <div className="deck-preview-media" onClick={() => select(s.id)}>
                          {online ? (
                            <CroppedVideo stream={streams[s.id]!} />
                          ) : draft.holdImages?.[s.id] ? (
                            <img
                              className="control-deck-standby-preview"
                              src={draft.holdImages[s.id]}
                              alt={`ภาพพักจอ ${deckLabel(s.id)}`}
                            />
                          ) : (
                            <div className="deck-preview-offline">
                              <span>ไม่มีสัญญาณภาพ</span>
                            </div>
                          )}
                          <span
                            className={`deck-status-pill is-overlay${online ? " is-online" : " is-offline"}`}
                          >
                            <span className={`control-source-dot${online ? " is-online" : ""}`} />
                            {online ? "Online" : "Offline"}
                          </span>
                        </div>
                        <div className="deck-preview-body">
                          <div className="deck-preview-title">
                            <strong>{sourceTitle(s.id, draft.layers[s.id].name)}</strong>
                            <span className="control-muted text-xs">{deckLabel(s.id)}</span>
                          </div>
                          <div className="deck-preview-actions">
                            <Button
                              size="sm"
                              disabled={!hasSignal && !liveNow}
                              variant={liveNow ? "default" : "outline"}
                              onClick={() => (liveNow ? hideDeckLive(s.id) : showDeckLive(s.id))}
                            >
                              {liveNow ? "● กำลัง LIVE" : hasSignal ? "ส่งขึ้น LIVE" : "รอสัญญาณ"}
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => select(s.id)}>
                              ตั้งค่า
                            </Button>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>

              <aside className="control-card decks-inspector">
                <h2>ตั้งค่า {deckLabel(active)}</h2>
                <Tabs value={active} onValueChange={(id) => select(id as SourceId)}>
                  <TabsList
                    className="control-source-tabs is-compact"
                    aria-label={`เลือก Deck 1 ถึง ${SOURCES.length}`}
                  >
                    {SOURCES.map((s) => (
                      <TabsTrigger key={s.id} value={s.id}>
                        <span
                          className={`control-source-dot${streams[s.id] ? " is-online" : ""}`}
                        />
                        {deckLabel(s.id)}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                  {SOURCES.map((s) => (
                    <TabsContent key={s.id} value={s.id}>
                      <div className="decks-inspector-body">
                        <label>
                          ชื่อ Deck (ไม่บังคับ)
                          <input
                            maxLength={60}
                            placeholder="เช่น สไลด์หลัก, กล้องเวที"
                            value={draft.layers[s.id].name ?? s.name}
                            onChange={(e) => changeLayer(s.id, { name: e.target.value })}
                          />
                        </label>
                        <div className="control-actions">
                          <Button size="sm" variant="outline" onClick={() => void copy(s.id)}>
                            คัดลอกลิงก์ส่งภาพ
                          </Button>
                          <Button asChild size="sm" variant="outline">
                            <a href={roomPath(roomId, s.id)} target="_blank" rel="noreferrer">
                              เปิดเครื่องส่ง
                            </a>
                          </Button>
                          <Button size="sm" onClick={() => setTab("stage")}>
                            จัดตำแหน่ง
                          </Button>
                        </div>
                        <fieldset className="control-deck-standby">
                          <legend>ภาพพักจอของ {deckLabel(s.id)}</legend>
                          <p className="control-muted text-xs">ขึ้นแทนเมื่อกดพักจอ หรือเมื่อเครื่องส่งหลุด</p>
                          <div className="control-actions">
                            <label className="control-file-button">
                              {draft.holdImages?.[s.id] ? "เปลี่ยนภาพ" : "เลือกภาพพักจอ"}
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                disabled={uploading}
                                onChange={(e) => {
                                  void upload(s.id, e.target.files?.[0]);
                                  e.target.value = "";
                                }}
                              />
                            </label>
                            {draft.holdImages?.[s.id] && (
                              <>
                                <Button
                                  size="sm"
                                  variant={program.deckStandby?.[s.id] ? "default" : "outline"}
                                  aria-pressed={!!program.deckStandby?.[s.id]}
                                  onClick={() => toggleDeckStandby(s.id)}
                                >
                                  {program.deckStandby?.[s.id]
                                    ? `กลับไปภาพสดของ ${deckLabel(s.id)}`
                                    : `พักจอ ${deckLabel(s.id)} บน LIVE`}
                                </Button>
                                <Button size="sm" variant="ghost" onClick={() => removeImage(s.id)}>
                                  ลบภาพ
                                </Button>
                              </>
                            )}
                          </div>
                          <details className="control-gemini-more">
                            <summary>พัก {deckLabel(s.id)} ด้วยข้อความ</summary>
                            <div className="control-actions">
                              {(["wait", "title", "technical"] as const).map((id) => (
                                <Button
                                  key={id}
                                  size="sm"
                                  variant="outline"
                                  onClick={() =>
                                    commit((current) => ({
                                      ...current,
                                      hold: { id, target: s.id },
                                      blackout: false,
                                    }))
                                  }
                                >
                                  {program.holdTexts[id].title}
                                </Button>
                              ))}
                            </div>
                            <small>ขึ้น LIVE ทันทีเฉพาะ {deckLabel(s.id)}</small>
                          </details>
                        </fieldset>
                      </div>
                    </TabsContent>
                  ))}
                </Tabs>
              </aside>
            </div>
          </TabsContent>
          <TabsContent value="stage">
            <div className="control-editor-grid">
              <section className="control-card">
                <div className="control-section-heading">
                  <div>
                    <h2>PREVIEW · กำลังแก้ {sourceTitle(active, layer.name)}</h2>
                    <p>การปรับในหน้านี้รอ TAKE ก่อนออก LIVE</p>
                  </div>
                  <Button
                    variant="outline"
                    onClick={() =>
                      setDraft((current) => ({
                        ...current,
                        ...takeScene(current, program),
                        activeLayer: current.activeLayer,
                      }))
                    }
                  >
                    คืนฉากจาก Program
                  </Button>
                </div>
                <div className="control-editor-tools">
                  {(
                    [
                      ["mask", "Mask · ช่องเปิดภาพ"],
                      ["content", "Content · ภาพด้านใน"],
                      ["group", "ย้ายทั้งเลเยอร์"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      type="button"
                      key={id}
                      aria-pressed={mode === id}
                      onClick={() => setMode(id)}
                    >
                      {label}
                    </button>
                  ))}
                  <label>
                    ซูมพื้นที่ทำงาน
                    <select value={zoom} onChange={(e) => setZoom(Number(e.target.value))}>
                      {[0, 50, 100, 150, 200].map((z) => (
                        <option key={z} value={z}>
                          {z ? `${z}%` : "Fit"}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button type="button" disabled={!history.canUndo} onClick={history.undo}>
                    Undo
                  </button>
                  <button type="button" disabled={!history.canRedo} onClick={history.redo}>
                    Redo
                  </button>
                </div>
                <div ref={workspace} className="control-editor-viewport">
                  <div
                    style={{ width: zoom ? (draft.aspect.w * zoom) / 100 : "100%", flexShrink: 0 }}
                  >
                    <StageCanvas
                      layout={{ ...draft, hold: null, blackout: false }}
                      streams={streams}
                      caption=""
                      editable
                      editMode={mode}
                      onSelect={select}
                      onChangeLayer={changeLayer}
                      onSourceSize={sourceSize}
                      onDoubleClickLayer={() =>
                        setMode((current) => (current === "content" ? "mask" : "content"))
                      }
                      onEditStart={history.beginEdit}
                      onEditEnd={history.endEdit}
                    />
                  </div>
                </div>
                <p className="control-muted">
                  {mode === "mask"
                    ? "Mask เปลี่ยนช่องเปิด · ไม่ย่อหรือขยายภาพด้านใน"
                    : mode === "content"
                      ? "Content เลื่อน/ขยายภาพโดยคงสัดส่วน · Mask คงเดิม"
                      : "ย้าย Content และ Mask พร้อมกัน"}
                </p>
              </section>
              <aside className="control-card">
                <label>
                  กำลังแก้ Source
                  <select value={active} onChange={(e) => select(e.target.value as SourceId)}>
                    {SOURCES.map((s) => (
                      <option key={s.id} value={s.id}>
                        {sourceTitle(s.id, draft.layers[s.id].name)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="control-checkbox">
                  <input
                    type="checkbox"
                    checked={layer.visible}
                    onChange={(e) => changeLayer(active, { visible: e.target.checked })}
                  />
                  แสดงใน Preview
                </label>
                <label className="control-checkbox">
                  <input
                    type="checkbox"
                    checked={!!layer.locked}
                    onChange={(e) => changeLayer(active, { locked: e.target.checked })}
                  />
                  ล็อกเลเยอร์
                </label>
                <label className="control-checkbox">
                  <input
                    type="checkbox"
                    checked={!!layer.lockAspect}
                    onChange={(e) => changeLayer(active, { lockAspect: e.target.checked })}
                  />
                  ล็อกสัดส่วน Mask
                </label>
                <label>
                  ความทึบ (%)
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={layer.opacity ?? 100}
                    onChange={(e) =>
                      changeLayer(active, {
                        opacity: Math.max(0, Math.min(100, Number(e.target.value))),
                      })
                    }
                  />
                </label>
                <label className="control-checkbox">
                  <input
                    type="checkbox"
                    checked={layer.knockout}
                    onChange={(e) => changeLayer(active, { knockout: e.target.checked })}
                  />
                  Screen blend · พื้นดำโปร่งใส
                </label>
                <LayerGeometryControls
                  layer={layer}
                  layout={draft}
                  mode={mode}
                  onChange={(next) => changeLayer(active, next)}
                />
                <div className="control-actions">
                  <Button
                    variant="outline"
                    onClick={() =>
                      setDraft((current) => ({
                        ...current,
                        layers: bringToFront(current.layers, active),
                      }))
                    }
                  >
                    นำมาด้านหน้า
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() =>
                      setDraft((current) => ({
                        ...current,
                        layers: sendToBack(current.layers, active),
                      }))
                    }
                  >
                    ส่งไปด้านหลัง
                  </Button>
                </div>
              </aside>
            </div>
            <section className="control-card">
              <h2>ความละเอียดและการจัดวาง</h2>
              <div className="control-form-row">
                <div className="control-res-presets" role="group" aria-label="ความละเอียดเวที">
                  {ASPECT_GROUPS.map((g) => (
                    <div key={g} className="control-res-group">
                      <small>{g}</small>
                      <div>
                        {ASPECT_PRESETS.filter((p) => p.group === g).map((p) => (
                          <button
                            key={p.label}
                            type="button"
                            className={
                              p.w === draft.aspect.w && p.h === draft.aspect.h ? "is-active" : ""
                            }
                            onClick={() =>
                              setDraft((current) => ({ ...current, aspect: { w: p.w, h: p.h } }))
                            }
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
                {(["w", "h"] as const).map((axis) => (
                  <label key={axis}>
                    {axis === "w" ? "ความกว้างเวที (px)" : "ความสูงเวที (px)"}
                    <input
                      type="number"
                      min={320}
                      max={8192}
                      value={draft.aspect[axis]}
                      onChange={(e) => {
                        const value = Number(e.target.value);
                        if (Number.isFinite(value) && value >= 320 && value <= 8192)
                          setDraft((current) => ({
                            ...current,
                            aspect: { ...current.aspect, [axis]: value },
                          }));
                      }}
                    />
                  </label>
                ))}
                <label>
                  เอฟเฟกต์พักจอ
                  <select
                    value={draft.transition}
                    onChange={(e) =>
                      setDraft((current) => ({
                        ...current,
                        transition: e.target.value as StageLayout["transition"],
                      }))
                    }
                  >
                    {TRANSITIONS.map((transition) => (
                      <option key={transition.id} value={transition.id}>
                        {transition.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  การจัด A/B
                  <select
                    value={draft.arrangement ?? "overlay"}
                    onChange={(e) =>
                      setDraft((current) =>
                        applyArrangement({
                          ...current,
                          arrangement: e.target.value as "overlay" | "stack" | "side",
                        }),
                      )
                    }
                  >
                    <option value="overlay">อิสระ</option>
                    <option value="stack">บน / ล่าง</option>
                    <option value="side">ซ้าย / ขวา</option>
                  </select>
                </label>
                <label>
                  สัดส่วน A/B (%)
                  <input
                    type="number"
                    min={10}
                    max={90}
                    value={draft.split ?? 75}
                    onChange={(e) =>
                      setDraft((current) =>
                        applyArrangement({
                          ...current,
                          split: Math.max(10, Math.min(90, Number(e.target.value))),
                        }),
                      )
                    }
                  />
                </label>
                <label className="control-checkbox">
                  <input
                    type="checkbox"
                    checked={!!draft.splitSwap}
                    onChange={(e) =>
                      setDraft((current) =>
                        applyArrangement({ ...current, splitSwap: e.target.checked }),
                      )
                    }
                  />
                  สลับ A/B
                </label>
              </div>
            </section>
            <details className="control-card mt-4">
              <summary>เทมเพลตฉาก &amp; ปุ่มลัด Layout 4–8</summary>
              <div className="control-template-grid mt-3">
                {allTemplates.map((t) => (
                  <div key={t.id}>
                    <button
                      type="button"
                      onClick={() => setDraft((current) => applyTemplate(current, t))}
                    >
                      <TemplatePreview template={t} />
                      <span>{t.name}</span>
                    </button>
                    {!t.builtIn && (
                      <button
                        type="button"
                        aria-label={`ลบเทมเพลต ${t.name}`}
                        onClick={() => {
                          const list = deleteTemplate(localStorage, t.id);
                          setTemplates(list);
                          void sync.syncTemplates(list);
                        }}
                      >
                        ลบ
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <div className="control-actions">
                <input
                  aria-label="ชื่อเทมเพลต"
                  placeholder="ชื่อเทมเพลต"
                  maxLength={60}
                  value={templateName}
                  onChange={(e) => setTemplateName(e.target.value)}
                />
                <Button
                  variant="outline"
                  disabled={!templateName.trim()}
                  onClick={() => {
                    {
                      const list = saveTemplate(localStorage, templateName.trim(), draft);
                      setTemplates(list);
                      void sync.syncTemplates(list);
                    }
                    setTemplateName("");
                  }}
                >
                  บันทึก Preview
                </Button>
              </div>
              <div className="control-form-row">
                {[0, 1, 2, 3, 4].map((i) => (
                  <label key={i}>
                    ปุ่ม {i + 4} · Layout {i + 1}
                    <select
                      value={(draft.quickSlots ?? BUILT_IN_TEMPLATES)[i]?.id}
                      onChange={(e) => {
                        const slots = [...(draft.quickSlots ?? BUILT_IN_TEMPLATES.slice(0, 5))];
                        slots[i] = allTemplates.find((t) => t.id === e.target.value)!;
                        setDraft((current) => ({ ...current, quickSlots: slots }));
                        localStorage.setItem(`relay-slots-${roomId}`, JSON.stringify(slots));
                      }}
                    >
                      {allTemplates.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </details>
          </TabsContent>
          {tab === "hold" && (
            <section aria-label="จัดการ KV" className="mt-2">
              <KvLibraryPanel
                items={kvItems}
                tags={kvTags}
                tag={activeTag}
                onTagChange={setKvTag}
                onTagsChange={(id, tags) =>
                  persistKvItems(
                    kvItems.map((item) =>
                      item.id === id ? { ...item, tags, updatedAt: Date.now() } : item,
                    ),
                  )
                }
                activeHoldId={liveKv?.id ?? null}
                primaryAspect={primaryKvAspect}
                uploading={uploading}
                onChange={updateKvItems}
                onPrimaryAspectChange={(aspect) => {
                  setPrimaryKvAspect(aspect);
                  savePrimaryKvAspect(roomId, aspect);
                  void sync.saveKvNow(kvItems, aspect);
                }}
                onGoLive={fireKvLive}
                onClearLive={clearKvLive}
                onUploadFile={(slide, file) => upload(slide, file)}
                onNotice={setNotice}
              />
            </section>
          )}
          <TabsContent value="transition">
            <TransitionPanel
              value={draft.transition ?? "fade"}
              durationMs={draft.transitionMs ?? 450}
              onChange={(transition) => {
                setDraft((current) => ({ ...current, transition }));
                commit((current) => ({ ...current, transition }));
                try {
                  localStorage.setItem(
                    transitionKey(roomId),
                    JSON.stringify({ transition, transitionMs: draft.transitionMs ?? 450 }),
                  );
                } catch {
                  /* optional local copy */
                }
                setNotice(
                  `ตั้งค่าเอฟเฟกต์เปลี่ยนสไลด์เป็น ${TRANSITIONS.find((t) => t.id === transition)?.name ?? transition} แล้ว`,
                );
              }}
              onDurationChange={(transitionMs) => {
                setDraft((current) => ({ ...current, transitionMs }));
                commit((current) => ({ ...current, transitionMs }));
                try {
                  localStorage.setItem(
                    transitionKey(roomId),
                    JSON.stringify({ transition: draft.transition ?? "fade", transitionMs }),
                  );
                } catch {
                  /* optional local copy */
                }
              }}
            />
          </TabsContent>
          <footer
            ref={dock.dock}
            className="control-show-dock is-collapsed"
            onMouseEnter={dock.cancel}
            onMouseLeave={dock.leave}
          >
            {hoverDockPanel && (
              <div
                className={`control-dock-hover-panel${
                  hoverDockPanel === "timer"
                    ? " is-timer"
                    : hoverDockPanel === "translate" || hoverDockPanel === "live"
                      ? " is-compact"
                      : ""
                }`}
                data-dock-panel={hoverDockPanel}
                id="quick-dock-panel"
                role="region"
                aria-label={
                  hoverDockPanel === "stream"
                    ? "กล้อง Live Stream"
                    : hoverDockPanel === "timer"
                      ? "ควบคุมเวลา"
                      : hoverDockPanel === "live"
                        ? "ควบคุมกล่องพรีวิว LIVE"
                        : hoverDockPanel === "kv"
                          ? "ส่ง KV ขึ้น LIVE ด่วน"
                          : hoverDockPanel === "decks"
                            ? "ส่ง Deck ขึ้น LIVE ด่วน"
                            : "เริ่ม/หยุด แปลสดด้วยค่าที่ตั้งไว้"
                }
                onMouseEnter={dock.cancel}
              >
                {hoverDockPanel === "stream" ? (
                  <CameraTray
                    directory={cameraDirectory}
                    manage={() => switchTab("stream")}
                    live={isDeckLiveNow}
                    toggle={toggleCamera}
                  />
                ) : hoverDockPanel === "timer" ? (
                  <div onPointerDown={dock.pin}>
                    <StageTimerControls
                      timer={program.timer ?? defaultStageTimer()}
                      onAction={(action) =>
                        commit((current) => ({
                          ...current,
                          timer: updateStageTimer(
                            current.timer ?? defaultStageTimer(),
                            action,
                            Date.now(),
                          ),
                        }))
                      }
                    />
                  </div>
                ) : hoverDockPanel === "live" ? (
                  <div className="control-dock-hover-translate">
                    <div className="control-dock-hover-translate-info">
                      <span
                        className={`control-source-dot${!program.hold && !program.blackout ? " is-online" : ""}`}
                      />
                      <strong>LIVE Monitor Box</strong>
                      <span className="control-dock-hover-pill is-subtle">
                        {program.blackout
                          ? "จอดำ (Blackout)"
                          : program.hold
                            ? `${program.hold.target === "stage" ? "KV" : deckLabel(program.hold.target)} · ${program.hold.customTitle || program.holdTexts[program.hold.id].title}`
                            : "กำลังฉายภาพสด"}
                      </span>
                      {tab === "live" && (
                        <small className="control-dock-hover-status">
                          (หน้า Live แสดงจอเต็มอยู่แล้ว — ใช้ตั้งค่าจอเล็กตอนสลับแท็บอื่น)
                        </small>
                      )}
                    </div>
                    <div className="control-dock-hover-translate-controls">
                      <button
                        type="button"
                        aria-pressed={showMiniLive}
                        className={`control-dock-play-btn is-caption${showMiniLive ? " is-shown" : ""}`}
                        onClick={() => {
                          setShowMiniLive((prev) => {
                            const next = !prev;
                            if (next) setMiniLiveOpen(true);
                            return next;
                          });
                        }}
                      >
                        {showMiniLive ? (
                          <>
                            <EyeOff size={14} /> ซ่อน LIVE Box
                          </>
                        ) : (
                          <>
                            <Eye size={14} /> แสดง LIVE Box
                          </>
                        )}
                      </button>
                      {tab !== "live" && (
                        <button
                          type="button"
                          className="control-dock-hover-action"
                          onClick={() => switchTab("live")}
                        >
                          ไปหน้า Live
                        </button>
                      )}
                    </div>
                  </div>
                ) : hoverDockPanel === "translate" ? (
                  (() => {
                    const translateLive =
                      dockAudio.status === "live" ||
                      dockAudio.status === "connecting" ||
                      dockAudio.status === "reconnecting";
                    const captionVisible = !!program.captions?.visible;
                    return (
                      <div className="control-dock-hover-translate">
                        <div className="control-dock-hover-translate-info">
                          <span
                            className={`control-source-dot${dockAudio.status === "live" ? " is-online" : ""}`}
                          />
                          <strong>Translation</strong>
                          <span className="control-dock-hover-pill">
                            {sync.translation.source} → {sync.translation.target}
                          </span>
                          <span className="control-dock-hover-pill is-subtle">
                            {dockAudio.sourceKind === "tauri" ? (
                              <Laptop size={11} className="inline mr-1" />
                            ) : (
                              <Mic size={11} className="inline mr-1" />
                            )}
                            {micKindLabel(dockAudio.sourceKind)}
                          </span>
                          <small className="control-dock-hover-status">
                            {dockAudio.status === "live"
                              ? "กำลังแปลสด"
                              : dockAudio.status === "connecting" ||
                                  dockAudio.status === "reconnecting"
                                ? "กำลังเชื่อมต่อ…"
                                : "ใช้ค่าที่ตั้งไว้"}
                          </small>
                        </div>
                        <div className="control-dock-hover-translate-controls">
                          <button
                            type="button"
                            className={`control-dock-play-btn is-play${translateLive ? " is-active" : ""}`}
                            disabled={translateLive || !sync.ready}
                            onClick={() => geminiControlRef.current?.start()}
                          >
                            <Play size={14} fill="currentColor" /> Play
                          </button>
                          <button
                            type="button"
                            className="control-dock-play-btn is-stop"
                            disabled={!translateLive}
                            onClick={() => geminiControlRef.current?.stop()}
                          >
                            <Square size={13} fill="currentColor" /> Stop
                          </button>
                          <button
                            type="button"
                            aria-pressed={captionVisible}
                            className={`control-dock-play-btn is-caption${captionVisible ? " is-shown" : ""}`}
                            onClick={() => onCommand("captions")}
                            title={captionVisible ? "ซ่อนซับ" : "แสดงซับ"}
                          >
                            {captionVisible ? (
                              <>
                                <CaptionsOff size={14} /> ซ่อนซับ (Hide)
                              </>
                            ) : (
                              <>
                                <Captions size={14} /> แสดงซับ (Show)
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            className="control-dock-hover-action"
                            onClick={() => switchTab("translate")}
                          >
                            ตั้งค่า
                          </button>
                        </div>
                      </div>
                    );
                  })()
                ) : (
                  <>
                    <div className="control-dock-hover-head">
                      <div className="control-dock-hover-title">
                        <strong>
                          {hoverDockPanel === "kv"
                            ? `KV · ส่งขึ้นจอทันที (${filteredKvs.length})`
                            : `Decks (1–7) · กดเพื่อสลับขึ้น LIVE ทันที`}
                        </strong>
                        {hoverDockPanel === "decks" && (
                          <span className="control-dock-hover-pill">
                            Online {SOURCES.filter((s) => streams[s.id]).length} / {SOURCES.length}
                          </span>
                        )}
                        {hoverDockPanel === "kv" && primaryKvAspect && (
                          <span className="control-dock-hover-pill">
                            Primary: {primaryKvAspect}
                          </span>
                        )}
                      </div>
                      <div className="control-dock-hover-actions">
                        {hoverDockPanel === "kv" && (
                          <button
                            type="button"
                            className="control-dock-hover-action is-clear"
                            disabled={!program.hold && !program.blackout}
                            onClick={clearKvLive}
                          >
                            กลับภาพสด
                          </button>
                        )}
                        <button
                          type="button"
                          className="control-dock-hover-action"
                          onClick={() => switchTab(hoverDockPanel === "kv" ? "hold" : "sources")}
                        >
                          {hoverDockPanel === "kv" ? "จัดการ KV" : "เปิดหน้า Decks"}
                        </button>
                      </div>
                    </div>

                    {hoverDockPanel === "kv" && tagFilter}
                    <div
                      key={hoverDockPanel === "kv" ? "kv-" + activeTag : "decks"}
                      className="control-dock-hover-strip"
                      onWheel={(e) => {
                        const el = e.currentTarget;
                        if (
                          el.scrollWidth > el.clientWidth &&
                          Math.abs(e.deltaY) > Math.abs(e.deltaX)
                        ) {
                          el.scrollLeft += e.deltaY;
                          e.preventDefault();
                        }
                      }}
                    >
                      {hoverDockPanel === "kv"
                        ? filteredKvs.map((item, idx) => {
                            const variant = activeKvVariant(item);
                            const isLive = item === liveKv;
                            const shortcut =
                              item.builtInHoldId === "wait"
                                ? "1"
                                : item.builtInHoldId === "title"
                                  ? "2"
                                  : item.builtInHoldId === "technical"
                                    ? "3"
                                    : `#${idx + 1}`;
                            return (
                              <button
                                key={item.id}
                                type="button"
                                className={`control-dock-hover-card${isLive ? " is-live" : ""}`}
                                aria-pressed={isLive}
                                aria-label={
                                  isLive ? `กลับภาพสดจาก ${item.title}` : `ส่ง ${item.title} ขึ้นจอ`
                                }
                                onClick={() => (isLive ? clearKvLive() : fireKvLive(item, variant))}
                              >
                                <div className="control-dock-hover-thumb">
                                  {variant ? (
                                    <img src={variant.url} alt={item.title} draggable={false} />
                                  ) : (
                                    <span className="control-dock-hover-thumb-text">
                                      {item.title}
                                    </span>
                                  )}
                                  <kbd className="control-dock-hover-kbd">{shortcut}</kbd>
                                  <span
                                    className={`control-dock-hover-go${isLive ? " is-live" : ""}`}
                                  >
                                    {isLive ? "● LIVE" : "GO LIVE"}
                                  </span>
                                </div>
                                <div className="control-dock-hover-meta">
                                  <strong>
                                    {item.pinned && <Pin size={12} aria-hidden="true" />}
                                    {item.title}
                                  </strong>
                                  <small>
                                    {variant ? resolutionBadge(variant) : item.note || "สไลด์ข้อความ"}
                                  </small>
                                </div>
                              </button>
                            );
                          })
                        : SOURCES.map((s, idx) => {
                            const online = !!streams[s.id];
                            const hasSignal = hasDeckSignal(s.id);
                            const liveNow = isDeckLiveNow(s.id);
                            const deckKey = ["P", "H", "C", "D", "E", "G", "J"][idx] ?? "";
                            return (
                              <button
                                key={s.id}
                                type="button"
                                disabled={!hasSignal && !liveNow}
                                className={`control-dock-hover-card is-deck${liveNow ? " is-live" : ""}${online ? " is-online" : ""}`}
                                onClick={() => (liveNow ? hideDeckLive(s.id) : showDeckLive(s.id))}
                              >
                                <div className="control-dock-hover-thumb">
                                  {online ? (
                                    <CroppedVideo stream={streams[s.id]!} />
                                  ) : draft.holdImages?.[s.id] ? (
                                    <img
                                      src={draft.holdImages[s.id]}
                                      alt={`ภาพพักจอ ${deckLabel(s.id)}`}
                                    />
                                  ) : (
                                    <span className="control-dock-hover-thumb-text">Offline</span>
                                  )}
                                  <kbd className="control-dock-hover-kbd">{deckKey}</kbd>
                                  <span
                                    className={`control-dock-hover-go${liveNow ? " is-live" : hasSignal ? "" : " is-off"}`}
                                  >
                                    {liveNow ? "● LIVE" : hasSignal ? "GO LIVE" : "รอสัญญาณ"}
                                  </span>
                                </div>
                                <div className="control-dock-hover-meta">
                                  <strong>
                                    <span
                                      className={`control-source-dot${online ? " is-online" : ""}`}
                                    />
                                    {sourceTitle(s.id, draft.layers[s.id].name)}
                                  </strong>
                                  <small>
                                    {online ? "Online · กดเพื่อสลับขึ้น LIVE" : "ยังไม่มีสัญญาณภาพ"}
                                  </small>
                                </div>
                              </button>
                            );
                          })}
                    </div>
                  </>
                )}
              </div>
            )}

            <div className="control-dock-header">
              <TabsList className="control-dock-nav" aria-label="งานควบคุมเวที">
                <TabsTrigger
                  value="live"
                  onMouseEnter={() => dock.open("live")}
                  onMouseLeave={dock.cancel}
                >
                  Live
                </TabsTrigger>
                <TabsTrigger
                  value="sources"
                  onMouseEnter={() => dock.open("decks")}
                  onMouseLeave={dock.cancel}
                >
                  Decks
                </TabsTrigger>
                <TabsTrigger
                  value="stream"
                  ref={dock.streamTrigger}
                  onMouseEnter={() => dock.open("stream")}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowUp") {
                      event.preventDefault();
                      dock.toggle("stream");
                    }
                  }}
                  onMouseLeave={dock.cancel}
                >
                  Live Stream
                </TabsTrigger>
                <TabsTrigger
                  value="transition"
                  onMouseEnter={() => dock.open(null)}
                  onMouseLeave={dock.cancel}
                >
                  Transition
                </TabsTrigger>
                <TabsTrigger
                  value="translate"
                  onMouseEnter={() => dock.open("translate")}
                  onMouseLeave={dock.cancel}
                >
                  Translation
                </TabsTrigger>
                <TabsTrigger
                  value="stage"
                  onMouseEnter={() => dock.open(null)}
                  onMouseLeave={dock.cancel}
                >
                  จัดเวที
                </TabsTrigger>
              </TabsList>

              <div className="control-dock-quick" role="group" aria-label="คำสั่งออกจอทันที">
                <button
                  type="button"
                  ref={dock.trigger}
                  className={`control-dock-chip${tab === "hold" || hoverDockPanel === "kv" ? " is-on" : ""}`}
                  onMouseEnter={() => dock.open("kv")}
                  onMouseLeave={dock.cancel}
                  aria-expanded={hoverDockPanel === "kv"}
                  aria-controls={hoverDockPanel === "kv" ? "quick-dock-panel" : undefined}
                  onClick={() => dock.toggle("kv")}
                >
                  KV {hoverDockPanel === "kv" ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                </button>
                <button
                  type="button"
                  className={`control-dock-chip${!program.hold && !program.blackout ? " is-live" : ""}`}
                  onClick={() => onCommand("live")}
                >
                  LIVE <kbd>0</kbd>
                </button>
                <button
                  type="button"
                  className={`control-dock-chip${program.captions?.visible ? " is-on" : ""}`}
                  aria-pressed={!!program.captions?.visible}
                  onClick={() => onCommand("captions")}
                >
                  ซับ {tab !== "translate" && <kbd>S</kbd>}
                </button>
                <button
                  type="button"
                  ref={dock.timerTrigger}
                  className={`control-dock-chip control-time-chip${program.timer?.visible ? " is-on" : ""}`}
                  aria-label="เวลา"
                  aria-expanded={hoverDockPanel === "timer"}
                  aria-controls={hoverDockPanel === "timer" ? "quick-dock-panel" : undefined}
                  onMouseEnter={() => dock.open("timer")}
                  onMouseLeave={dock.cancel}
                  onClick={() => dock.toggle("timer")}
                >
                  <Clock3 size={14} /> เวลา
                  {program.timer && <StageTime timer={program.timer} compact />}
                </button>
                <button
                  type="button"
                  className={`control-dock-chip${program.blackout ? " is-on" : ""}`}
                  aria-pressed={!!program.blackout}
                  onClick={() => onCommand("blackout")}
                >
                  จอดำ <kbd>K</kbd>
                </button>
              </div>
            </div>
          </footer>
        </Tabs>
      </div>

      {showProgramPreview && (
        <aside
          className={`mini-live-pip${miniLiveOpen ? " is-open" : " is-min"}${
            hoverDockPanel === "translate" || hoverDockPanel === "live"
              ? " is-hover-compact"
              : hoverDockPanel
                ? " is-hover-open"
                : ""
          }`}
          aria-label="หน้าต่างพรีวิว Program LIVE"
        >
          {miniLiveOpen ? (
            <>
              <div className="mini-live-pip-head">
                <span
                  className={`mini-live-pip-dot${program.blackout ? " is-blackout" : program.hold ? " is-hold" : " is-live"}`}
                >
                  ● {program.blackout ? "จอดำ" : program.hold ? "พักจอ" : "PROGRAM LIVE"}
                </span>
                <div className="mini-live-pip-actions">
                  <button
                    type="button"
                    className="mini-live-pip-btn"
                    onClick={() => switchTab("live")}
                    title="กลับไปหน้า Live"
                  >
                    หน้า Live
                  </button>
                  <button
                    type="button"
                    className="mini-live-pip-btn"
                    onClick={() => setMiniLiveOpen(false)}
                    aria-label="ย่อจอพรีวิว LIVE"
                    title="ย่อจอพรีวิว"
                  >
                    <ChevronDown size={14} />
                  </button>
                </div>
              </div>
              <div
                className="mini-live-pip-stage"
                onClick={() => switchTab("live")}
                title="คลิกเพื่อกลับไปหน้า Live"
              >
                <StageCanvas layout={program} streams={streams} caption="" editable={false} />
              </div>
            </>
          ) : (
            <button
              type="button"
              className="mini-live-pip-restore"
              onClick={() => setMiniLiveOpen(true)}
            >
              <span className="mini-live-pip-dot is-live">●</span> ดูจอ LIVE
              <ChevronUp size={14} />
            </button>
          )}
        </aside>
      )}

      {inviteOpen && (
        <div
          className="kv-preview-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="เชิญเพื่อน ลิงก์ห้อง และ PIN"
          onClick={() => setInviteOpen(false)}
        >
          <div className="kv-preview-modal invite-modal" onClick={(e) => e.stopPropagation()}>
            <div className="kv-preview-head">
              <div>
                <h3>เชิญเพื่อน · ลิงก์ห้อง &amp; PIN</h3>
                <p className="control-muted text-sm">
                  ส่งลิงก์ Deck 1–7 ให้เครื่องแชร์จอ หรือคัดลอก Endpoint + PIN สำหรับ Live Relay App
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="ปิดหน้าต่างเชิญ"
                onClick={() => setInviteOpen(false)}
              >
                <X size={18} />
              </Button>
            </div>
            <GuestAccessPanel roomId={roomId} />
            <ul className="control-link-list invite-link-list">
              {SOURCES.map((s) => (
                <li key={s.id}>
                  <span className={`relay-connection-light${streams[s.id] ? " is-online" : ""}`} />
                  <strong>{deckLabel(s.id)}</strong>
                  <span className="control-muted">
                    {streams[s.id] ? "กำลังส่งภาพ" : "ยังไม่เชื่อมต่อ"}
                  </span>
                  <Button variant="outline" size="sm" onClick={() => void copy(s.id)}>
                    คัดลอกลิงก์
                  </Button>
                </li>
              ))}
              <li>
                <span
                  className={`relay-connection-light${dockAudio.tauriConnected ? " is-online" : ""}`}
                />
                <strong>Live Relay App (Desktop · ส่งเสียงข้ามแท็บ)</strong>
                <span className="control-muted">
                  Room ID: <code>{roomId}</code>
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(companionMicEndpoint(window.location.origin))
                      .then(() => setNotice("คัดลอกลิงก์ API สำหรับ Live Relay App แล้ว"))
                      .catch(() => setNotice("คัดลอกลิงก์ไม่สำเร็จ"));
                  }}
                >
                  คัดลอกลิงก์ App
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(roomId)
                      .then(() => setNotice("คัดลอก Room ID แล้ว"))
                      .catch(() => setNotice("คัดลอก Room ID ไม่สำเร็จ"));
                  }}
                >
                  คัดลอก ID
                </Button>
              </li>
              <li>
                <span
                  className={`relay-connection-light${session.participants.some((p) => p.role === "translation-display") ? " is-online" : ""}`}
                />
                <strong>หน้าต่างซับแปลสด Realtime (แยกจอ)</strong>
                <span className="control-muted">เปิดเฉพาะซับบนอีกจอหรือ OBS</span>
                <Button variant="outline" size="sm" onClick={() => void copy("captions")}>
                  คัดลอกลิงก์
                </Button>
              </li>
            </ul>
          </div>
        </div>
      )}
    </main>
  );
}
