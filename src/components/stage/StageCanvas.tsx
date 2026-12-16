import { SOURCES, sourceTitle } from "@/lib/sources";
import { captionIsVisible, defaultCaption } from "@/lib/captions";
import { ensureKvImageLoaded, isKvImageReady } from "@/lib/kv-preload";
import { StageTime } from "./StageTimer";
import { CaptionOverlay } from "./CaptionOverlay";
import { HtmlArtifactFrame } from "./HtmlArtifactFrame";
import * as React from "react";
import { useEffect, useRef, useState } from "react";
import { FileVideo2, Languages, Move } from "lucide-react";
import {
  deckStandbyImage,
  arrangementRegions,
  clampToRegion,
  moveRect,
  type Corner,
  type LayerName,
  type LayerRect,
  type StageLayout,
} from "@/lib/stage-layout";

function useHoldTransition(
  hold: StageLayout["hold"],
  holdImages: StageLayout["holdImages"],
  cut: boolean,
  durationMs = 450,
) {
  // Snapshot the exact slide so loading a new image cannot change the outgoing one.
  // A text-only KV is independent of the built-in "title" shortcut's image.
  const id = hold?.id;
  const target = hold?.target;
  const kvId = hold?.kvId;
  const customTitle = hold?.customTitle;
  const customSubtitle = hold?.customSubtitle;
  const image = hold?.customImage ?? (id && !kvId ? holdImages?.[id] : undefined);
  const next = React.useMemo(
    () =>
      id && target ? { id, target, kvId, customTitle, customSubtitle, customImage: image } : null,
    [id, target, kvId, customTitle, customSubtitle, image],
  );
  const [shown, setShown] = useState(() =>
    next?.customImage && !isKvImageReady(next.customImage) ? null : next,
  );
  const [prevShown, setPrevShown] = useState<typeof next>(null);
  const [leaving, setLeaving] = useState(false);
  const shownRef = useRef(shown);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const current = shownRef.current;
    const show = (slide: typeof next) => {
      if (cancelled) return;
      shownRef.current = slide;
      setShown(slide);
      if (!cut && current && slide && current !== slide) {
        setPrevShown(current);
        timer = window.setTimeout(() => setPrevShown(null), durationMs + 50);
      }
    };

    setPrevShown(null);
    setLeaving(false);
    if (!next && current && !cut) {
      setLeaving(true);
      timer = window.setTimeout(() => {
        show(null);
        setLeaving(false);
      }, durationMs);
    } else if (next?.customImage && !isKvImageReady(next.customImage)) {
      void ensureKvImageLoaded(next.customImage).then((ok) => {
        show(ok ? next : { ...next, customImage: undefined });
      });
    } else {
      show(next);
    }
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [next, cut, durationMs]);

  return { shown, prevShown, leaving };
}
import { HoldSlide } from "./HoldSlide";
import { StageMedia, SourcePlane } from "./StageMedia";
import {
  freezeContent,
  resolveContent,
  resizeContent,
  resizeMask,
  scaleContent,
  translateGroup,
  type StageEditMode,
  type SourceSize,
} from "@/lib/stage-geometry";

type Props = {
  layout: StageLayout;
  streams: Partial<Record<LayerName, MediaStream | null>>;
  caption: string;
  editable: boolean;
  editMode?: StageEditMode;
  onSelect?: (name: LayerName) => void;
  onChangeLayer?: (name: LayerName, rect: LayerRect) => void;
  onSourceSize?: (name: LayerName, size: SourceSize) => void;
  onDoubleClickLayer?: (name: LayerName) => void;
  stageRef?: React.RefObject<HTMLDivElement | null>;
  className?: string;
  children?: React.ReactNode;
  onEditStart?: () => void;
  onEditEnd?: () => void;
};

const CORNERS: Corner[] = ["nw", "ne", "sw", "se"];
const MASK_HANDLES: Corner[] = [...CORNERS, "n", "s", "w", "e"];
const label = (name: LayerName, title?: string) => `จอ ${sourceTitle(name, title)}`;

export function StageCanvas({
  layout,
  streams,
  caption,
  editable,
  onSelect,
  onChangeLayer,
  stageRef,
  className,
  children,
  onEditStart,
  onEditEnd,
  editMode = "mask",
  onSourceSize,
  onDoubleClickLayer,
}: Props) {
  const innerRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{
    name: LayerName;
    mode: "move" | Corner;
    sx: number;
    sy: number;
    start: LayerRect;
    editMode: StageEditMode;
  } | null>(null);

  const begin = (name: LayerName, mode: "move" | Corner) => (event: React.PointerEvent) => {
    if (!editable || layout.layers[name].locked) return;
    event.preventDefault();
    event.stopPropagation();
    onSelect?.(name);
    if (editMode === "group" && mode !== "move") return;
    onEditStart?.();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    setDragging(true);
    drag.current = {
      name,
      mode,
      sx: event.clientX,
      sy: event.clientY,
      start: freezeContent(layout.layers[name], layout.aspect),
      editMode,
    };
  };
  const move = (event: React.PointerEvent) => {
    const d = drag.current;
    const box = innerRef.current?.getBoundingClientRect();
    if (!d || !box) return;
    const dx = ((event.clientX - d.sx) / box.width) * 100;
    const dy = ((event.clientY - d.sy) / box.height) * 100;
    let next: LayerRect;
    if (d.editMode === "content") {
      const content = resolveContent(d.start, layout.aspect);
      const px = (dx * layout.aspect.w) / 100,
        py = (dy * layout.aspect.h) / 100;
      next = {
        ...d.start,
        content:
          d.mode === "move"
            ? { ...content, x: content.x + px, y: content.y + py }
            : resizeContent(content, d.mode, px, py),
      };
    } else {
      next =
        d.mode === "move"
          ? moveRect(d.start, dx, dy)
          : resizeMask(
              d.start,
              d.mode,
              (dx * layout.aspect.w) / 100,
              (dy * layout.aspect.h) / 100,
              layout.aspect,
              event.shiftKey || !!d.start.lockAspect,
            );
      const regions = arrangementRegions(layout.arrangement, layout.split, layout.splitSwap);
      if (regions?.[d.name])
        next = clampToRegion(next, regions[d.name]!, event.shiftKey || !!d.start.lockAspect);
      if (d.editMode === "group") next = translateGroup(d.start, next, layout.aspect);
    }
    onChangeLayer?.(d.name, next);
  };
  const end = () => {
    if (drag.current) onEditEnd?.();
    drag.current = null;
    setDragging(false);
  };

  const { shown, prevShown, leaving } = useHoldTransition(
    layout.hold,
    layout.holdImages,
    layout.transition === "cut",
    layout.transitionMs ?? 450,
  );
  const holdTarget = shown?.target;
  const animClass = `relay-hold-anim relay-hold-anim-${layout.transition ?? "fade"}${leaving ? " is-leaving" : ""}`;
  const selected = layout.layers[layout.activeLayer];
  const selectedContent = resolveContent(selected, layout.aspect);
  const contentStyle = {
    left: `${(selectedContent.x / layout.aspect.w) * 100}%`,
    top: `${(selectedContent.y / layout.aspect.h) * 100}%`,
    width: `${(selectedContent.width / layout.aspect.w) * 100}%`,
    height: `${(selectedContent.height / layout.aspect.h) * 100}%`,
  };
  const guides = editable && !shown && !layout.blackout;
  const ghostClip = `polygon(evenodd, 0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% 0%, ${selected.x}% ${selected.y}%, ${selected.x}% ${selected.y + selected.height}%, ${selected.x + selected.width}% ${selected.y + selected.height}%, ${selected.x + selected.width}% ${selected.y}%, ${selected.x}% ${selected.y}%)`;
  const names: LayerName[] = SOURCES.map((s) => s.id);
  // Keep subtitles and logo visible over KV / Hold slides; only blackout hides them.
  const showCaptions = !layout.blackout;
  const [captionTick, setCaptionTick] = useState(0);
  useEffect(() => {
    const exp = layout.captions?.expiresAt;
    if (!exp || layout.captions?.held || !layout.captions?.visible) return undefined;
    const wait = exp - Date.now();
    if (wait <= 0) return undefined;
    const t = window.setTimeout(() => setCaptionTick((n) => n + 1), wait + 40);
    return () => window.clearTimeout(t);
  }, [
    layout.captions?.expiresAt,
    layout.captions?.held,
    layout.captions?.visible,
    layout.captions?.sequence,
  ]);
  void captionTick;
  const captionAppearance = { ...defaultCaption().style, ...layout.captions?.style };
  // Logo sits inline on the same row as line 1, so only bilingual mode adds vertical space.
  const captionExtraSpace = captionAppearance.bilingual
    ? captionAppearance.maxLines * 1.044 + 0.2
    : 0;
  const captionDockStyle = {
    fontSize: `${captionAppearance.fontSize / 19.2}cqw`,
    "--caption-lines": captionAppearance.maxLines,
    "--caption-extra-space": `${captionExtraSpace}em`,
  } as React.CSSProperties;
  // The timer never controls the reserved translation area. Only hiding subtitles releases it.
  const hasVisibleCaption = !!layout.captions && captionIsVisible(layout.captions);
  const stageTimer = !editable && !layout.blackout && layout.timer?.visible ? layout.timer : null;
  const cornerTimer = stageTimer && stageTimer.placement !== "strip" ? stageTimer : null;
  const stripTimer = stageTimer?.placement === "strip" ? stageTimer : null;
  const reserved = layout.captions?.visible && layout.captions.reserveSpace;
  const dockCaptions = !editable && showCaptions &&
    (reserved || !!stripTimer || (!cornerTimer && hasVisibleCaption));

  const stageLayers = (
    <>
      {guides && streams[layout.activeLayer] && (
        <div className="relay-content-ghost" style={{ clipPath: ghostClip }}>
          <div style={{ position: "absolute", ...contentStyle }}>
            <SourcePlane stream={streams[layout.activeLayer] ?? null} layer={selected} />
          </div>
        </div>
      )}
      {names.map((name) => {
        const rect = layout.layers[name];
        if (!rect.visible && (!editable || layout.activeLayer !== name)) return null;
        const stream = streams[name] ?? null;
        const active = editable && layout.activeLayer === name;
        const standby = deckStandbyImage(layout, name, !!stream);
        return (
          <div
            key={name}
            className={`relay-stage-layer relay-stage-layer-${name}${active ? " is-active" : ""}${editable ? " is-editable" : ""}${rect.knockout ? " is-knockout" : ""}${!rect.visible ? " is-hidden-layer" : ""}`}
            style={{
              left: `${rect.x}%`,
              top: `${rect.y}%`,
              width: `${rect.width}%`,
              height: `${rect.height}%`,
              zIndex: rect.z,
              opacity: (rect.opacity ?? 100) / 100,
            }}
            onPointerDown={editMode === "content" ? () => onSelect?.(name) : begin(name, "move")}
            onDoubleClick={(event) => {
              if (!editable || rect.locked) return;
              event.stopPropagation();
              onSelect?.(name);
              onDoubleClickLayer?.(name);
            }}
            onWheel={(event) => {
              if (!editable || rect.locked || (!event.ctrlKey && !event.metaKey)) return;
              event.preventDefault();
              event.stopPropagation();
              const stable = freezeContent(rect, layout.aspect);
              const content = resolveContent(stable, layout.aspect);
              const factor = event.deltaY < 0 ? 1.08 : 0.92;
              onChangeLayer?.(name, { ...stable, content: scaleContent(content, factor) });
            }}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
            onLostPointerCapture={end}
          >
            {holdTarget === name && shown && (
              <div
                key={`${shown.kvId ?? shown.id}-${shown.customImage ?? ""}`}
                className={`relay-stage-hold-layer ${animClass}`}
              >
                <HoldSlide
                  id={shown.id}
                  texts={layout.holdTexts}
                  image={shown.customImage}
                  override={shown}
                />
              </div>
            )}
            {standby && (
              <div className="relay-deck-standby">
                <img src={standby} alt={`ภาพพักจอ ${label(name, rect.name)}`} />
              </div>
            )}
            {!(standby && layout.deckStandby?.[name]) && (
              <StageMedia
                stream={stream}
                layer={rect}
                aspect={layout.aspect}
                caption={name === "translation" ? caption : ""}
                fontScale={layout.fontScale}
                onSourceSize={onSourceSize ? (size) => onSourceSize(name, size) : undefined}
              />
            )}
            {!stream && !standby && !(name === "translation" && caption) && editable && (
              <div className="relay-stage-layer-empty relay-empty-overlay">
                {name === "presentation" ? <FileVideo2 size={20} /> : <Languages size={20} />}
                <span>รอภาพจากจอ {sourceTitle(name, rect.name)}</span>
              </div>
            )}
            {editable && (
              <>
                <span className="relay-stage-layer-tag">
                  {label(name, rect.name)} · Mask{active && <Move size={11} />}
                </span>
                {active &&
                  editMode === "mask" &&
                  !rect.locked &&
                  MASK_HANDLES.map((c) => (
                    <span
                      key={c}
                      role="button"
                      aria-label={`ปรับ Mask ${label(name, rect.name)} ขอบ ${c}`}
                      className={`relay-stage-handle relay-stage-handle-${c}`}
                      onPointerDown={begin(name, c)}
                      onPointerMove={move}
                      onPointerUp={end}
                      onPointerCancel={end}
                      onLostPointerCapture={end}
                    />
                  ))}
              </>
            )}
          </div>
        );
      })}
      {!editable && layout.htmlArtifact?.live && layout.htmlArtifact.html && (
        <div className="relay-html-artifact-layer">
          <HtmlArtifactFrame mode="receiver" artifact={layout.htmlArtifact} />
        </div>
      )}
    </>
  );

  const stageHoldOverlay = (
    <>
      {prevShown && prevShown.target === "stage" && shown && shown.target === "stage" && (
        <div className="relay-stage-hold-full" aria-hidden="true">
          <HoldSlide
            id={prevShown.id}
            texts={layout.holdTexts}
            image={prevShown.customImage}
            override={prevShown}
          />
        </div>
      )}
      {holdTarget === "stage" && shown && (
        <div
          key={`${shown.kvId ?? shown.id}-${shown.customImage ?? ""}`}
          className={`relay-stage-hold-full ${animClass}`}
        >
          <HoldSlide
            id={shown.id}
            texts={layout.holdTexts}
            image={shown.customImage}
            override={shown}
          />
        </div>
      )}
    </>
  );

  return (
    <div ref={stageRef} className={`relay-stage-frame ${className ?? ""}`}>
      <div
        ref={innerRef}
        className={`relay-stage-box${dragging ? " is-dragging" : ""}${dockCaptions ? " has-caption-dock" : ""}`}
        style={
          {
            aspectRatio: `${layout.aspect.w} / ${layout.aspect.h}`,
            "--stage-fit-width": `${(100 * layout.aspect.w) / layout.aspect.h}cqh`,
            "--stage-fit-height": `${(100 * layout.aspect.h) / layout.aspect.w}cqw`,
            "--tr-ms": `${layout.transitionMs ?? 450}ms`,
          } as React.CSSProperties
        }
      >
        {/* Preserve video and HTML deck instances when the strip opens or closes. */}
        <div className={dockCaptions
          ? `relay-stage-dock-layout${captionAppearance.position === "top" ? " is-caption-top" : ""}`
          : `relay-stage-undocked${cornerTimer && captionAppearance.position === "top" ? " has-top-timer" : ""}`}>
          <div className="relay-stage-dock-media">
            <div className="relay-stage-dock-viewport"
              style={{ aspectRatio: `${layout.aspect.w} / ${layout.aspect.h}` }}>
              {stageLayers}
              {stageHoldOverlay}
              {cornerTimer && (
                <div className="stage-time-corner">
                  <StageTime timer={cornerTimer} />
                </div>
              )}
            </div>
          </div>
          {dockCaptions ? (
            <div
              className={`relay-stage-caption-dock${stripTimer ? " has-time" : ""}${stripTimer && !layout.captions?.visible ? " time-only" : ""}`}
              style={captionDockStyle}
            >
              <CaptionOverlay track={layout.captions} />
              {stripTimer && <StageTime timer={stripTimer} />}
            </div>
          ) : showCaptions && <CaptionOverlay track={layout.captions} />}
        </div>
        {guides && (
          <div
            className={`relay-content-guide${editMode === "content" ? " is-editing" : ""}`}
            style={contentStyle}
            onPointerDown={begin(layout.activeLayer, "move")}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
            onLostPointerCapture={end}
          >
            <span className="relay-content-guide-label">
              {sourceTitle(layout.activeLayer, selected.name)} · Content ·{" "}
              {Math.round(selectedContent.width)}×{Math.round(selectedContent.height)}
            </span>
            {editMode === "content" &&
              !selected.locked &&
              CORNERS.map((c) => (
                <span
                  key={c}
                  role="button"
                  aria-label={`ปรับ Content มุม ${c}`}
                  className={`relay-stage-handle relay-stage-handle-${c}`}
                  onPointerDown={begin(layout.activeLayer, c)}
                  onPointerMove={move}
                  onPointerUp={end}
                  onPointerCancel={end}
                  onLostPointerCapture={end}
                />
              ))}
          </div>
        )}
        {layout.blackout && <div className="relay-blackout" />}
        {children}
      </div>
    </div>
  );
}
