import { useEffect, useMemo, useRef } from "react";
import {
  injectArtifactSyncBridge,
  type HtmlArtifactEvent,
  type HtmlArtifactState,
} from "@/lib/html-artifact";

type Props = {
  artifact: HtmlArtifactState;
  mode: "controller" | "receiver";
  onEvent?: (event: Omit<HtmlArtifactEvent, "seq">) => void;
  commandRef?: React.MutableRefObject<((event: Omit<HtmlArtifactEvent, "seq">) => void) | null>;
  className?: string;
};

/**
 * Renders a self-contained HTML / Claude Artifact inside a sandboxed iframe.
 * - `controller`: captures keyboard/click/hash/scroll actions and emits them via `onEvent`.
 * - `receiver`: replays and mirrors live sync events from `artifact.eventLog` / `artifact.lastEvent`.
 */
export function HtmlArtifactFrame({ artifact, mode, onEvent, commandRef, className }: Props) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const lastSeqRef = useRef(0);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  const srcDoc = useMemo(
    () => injectArtifactSyncBridge(artifact.html, mode),
    [artifact.html, mode],
  );

  // Reset applied sequence when the HTML document itself changes.
  useEffect(() => {
    lastSeqRef.current = 0;
  }, [artifact.id, artifact.html]);

  // Controller: listen to postMessage events coming out of our sandboxed iframe.
  useEffect(() => {
    if (mode !== "controller") return undefined;
    const onMsg = (e: MessageEvent) => {
      if (e.source !== iframeRef.current?.contentWindow) return;
      const data = e.data as {
        __liveRelayArtifact?: boolean;
        event?: Omit<HtmlArtifactEvent, "seq">;
      } | null;
      if (!data?.__liveRelayArtifact || !data.event) return;
      onEventRef.current?.(data.event);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [mode]);

  // Controller: allow parent toolbar buttons (Prev / Next) to drive the controller iframe directly.
  useEffect(() => {
    if (mode !== "controller" || !commandRef) return undefined;
    commandRef.current = (event) => {
      iframeRef.current?.contentWindow?.postMessage(
        { __liveRelayArtifactCmd: true, event },
        "*",
      );
    };
    return () => {
      commandRef.current = null;
    };
  }, [mode, commandRef]);

  // Receiver: forward incremental sync events immediately to the Presenter iframe.
  useEffect(() => {
    if (mode !== "receiver") return;
    const ev = artifact.lastEvent;
    if (!ev || ev.seq <= lastSeqRef.current) return;
    lastSeqRef.current = ev.seq;
    iframeRef.current?.contentWindow?.postMessage(
      { __liveRelayArtifactCmd: true, event: ev },
      "*",
    );
  }, [mode, artifact.lastEvent]);

  const handleLoad = () => {
    if (mode !== "receiver") return;
    const log = artifact.eventLog ?? [];
    const pending = log.filter((ev) => ev.seq > lastSeqRef.current);
    if (pending.length) {
      lastSeqRef.current = pending[pending.length - 1]!.seq;
      iframeRef.current?.contentWindow?.postMessage(
        { __liveRelayArtifactCmd: true, events: pending },
        "*",
      );
    } else if (artifact.lastEvent && artifact.lastEvent.seq > lastSeqRef.current) {
      lastSeqRef.current = artifact.lastEvent.seq;
      iframeRef.current?.contentWindow?.postMessage(
        { __liveRelayArtifactCmd: true, event: artifact.lastEvent },
        "*",
      );
    }
  };

  return (
    <iframe
      ref={iframeRef}
      key={`${artifact.id}-${mode}`}
      title={artifact.title || "HTML Artifact"}
      srcDoc={srcDoc}
      sandbox="allow-scripts allow-forms"
      onLoad={handleLoad}
      className={className ? `relay-html-artifact-frame ${className}` : "relay-html-artifact-frame"}
    />
  );
}
