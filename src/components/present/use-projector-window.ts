import { useCallback, useEffect, useRef, useState } from "react";
import { pickProjectorScreen, projectorWindowFeatures, type ScreenLike } from "@/lib/simple-show";

type ScreenDetails = { screens: ScreenLike[] };
type WindowWithScreens = Window & { getScreenDetails?: () => Promise<ScreenDetails> };

export type Projector = {
  win: Window;
  container: HTMLElement;
  fullscreen: boolean;
};

/** Copies this page's stylesheets so portal content in the popup looks the same. */
function adoptStyles(target: Document) {
  for (const node of Array.from(document.head.querySelectorAll('style,link[rel="stylesheet"]'))) {
    target.head.appendChild(target.importNode(node, true));
  }
}

/**
 * Owns the projector popup: a same-origin window whose body is a React portal
 * target, so the slide stream and captions render there without any network hop.
 */
export function useProjectorWindow(name: string) {
  const [projector, setProjector] = useState<Projector | null>(null);
  const [placement, setPlacement] = useState<"unknown" | "projector" | "manual">("unknown");
  const current = useRef<Projector | null>(null);
  current.current = projector;

  /** Must run synchronously inside the click handler, or the popup is blocked. */
  const open = useCallback((): boolean => {
    const existing = current.current;
    if (existing && !existing.win.closed) {
      existing.win.focus();
      return true;
    }
    const win = window.open("", name, projectorWindowFeatures(null));
    if (!win) return false;
    const doc = win.document;
    doc.title = "จอฉาย · Live Relay";
    doc.documentElement.lang = "th";
    doc.head.replaceChildren();
    adoptStyles(doc);
    doc.body.replaceChildren();
    doc.body.className = "present-proj-window";
    const container = doc.createElement("div");
    container.className = "present-proj-root";
    doc.body.appendChild(container);
    setProjector({ win, container, fullscreen: false });
    return true;
  }, [name]);

  /** Moves the popup onto the external screen when Chrome's Window Management API allows it. */
  const place = useCallback(async () => {
    const proj = current.current;
    const getDetails = (window as WindowWithScreens).getScreenDetails;
    if (!proj || !getDetails) {
      setPlacement("manual");
      return;
    }
    try {
      const details = await getDetails.call(window);
      const screen = pickProjectorScreen(details.screens);
      if (!screen) {
        setPlacement("manual");
        return;
      }
      proj.win.moveTo(screen.availLeft, screen.availTop);
      proj.win.resizeTo(screen.availWidth, screen.availHeight);
      setPlacement("projector");
    } catch {
      setPlacement("manual");
    }
  }, []);

  const close = useCallback(() => {
    current.current?.win.close();
    setProjector(null);
  }, []);

  useEffect(() => {
    if (!projector) return;
    const { win } = projector;
    const doc = win.document;
    const onFullscreen = () =>
      setProjector((p) => (p && p.win === win ? { ...p, fullscreen: !!doc.fullscreenElement } : p));
    doc.addEventListener("fullscreenchange", onFullscreen);
    const timer = window.setInterval(() => {
      if (win.closed) setProjector((p) => (p?.win === win ? null : p));
    }, 1000);
    return () => {
      doc.removeEventListener("fullscreenchange", onFullscreen);
      window.clearInterval(timer);
    };
  }, [projector]);

  useEffect(() => () => current.current?.win.close(), []);

  return { projector, placement, open, place, close };
}
