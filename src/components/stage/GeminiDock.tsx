import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeftRight, Laptop, Mic, MicOff, Volume2, VolumeX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useServerFn } from "@tanstack/react-start";
import { createGeminiLiveToken } from "@/lib/gemini-live.functions";
import { translateClause } from "@/lib/clause-translation.functions";
import { ClauseCommitter, TranscriptFeeder, type Clause } from "@/lib/clause-commit";
import { InOrderPublisher, requestClause, rollingLine } from "@/lib/clause-translation";
import { workerInterval } from "@/lib/realtime-room";
import { resolveDirection, type Pair } from "@/lib/flex-direction";
import {
  LANGUAGES,
  TRANSCRIBE_SESSION_MS,
  swapLanguages,
  transcribeSetup,
  translationPrompt,
} from "@/lib/gemini-live";
import { GeminiSession, type GeminiStatus } from "@/lib/gemini-session";
import type { TranslationSettings } from "@/lib/account-sync";
import { useLiveMeter } from "@/hooks/use-room-wallet";
import { micKindLabel, useMicListener, type RemoteMicKind } from "@/lib/remote-mic";
import { MicInvite } from "@/components/station/MicInvite";
import type { RoomWallet } from "@/lib/time-wallet.functions";

const WORKLET = `class P extends AudioWorkletProcessor{constructor(){super();this.b=[];this.n=0}
process(i){const c=i[0]&&i[0][0];if(c){this.b.push(new Float32Array(c));this.n+=c.length;
if(this.n>=1600){const o=new Float32Array(this.n);let k=0;for(const x of this.b){o.set(x,k);k+=x.length}
this.port.postMessage(o,[o.buffer]);this.b=[];this.n=0}}return true}}registerProcessor("pcm-capture",P)`;

function toBase64Pcm(input: Float32Array): string {
  const pcm = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i] ?? 0));
    pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(pcm.buffer);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 8192)
    bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(bin);
}

/**
 * fast: the live transcription model streams text while the speaker talks, and each phrase is
 * translated as soon as it is complete. classic: the speech-to-speech interpreter model, which
 * waits for whole sentences and is noticeably slower.
 */
export type TranslateMode = "fast" | "classic";
// A new key so everyone starts on the fast mode, including people who tried the old toggle.
const MODE_KEY = "relay-translate-mode-v2";
const readMode = (): TranslateMode => {
  try {
    return localStorage.getItem(MODE_KEY) === "classic" ? "classic" : "fast";
  } catch {
    return "fast";
  }
};
type Shown = { source: string; text: string; pair: Pair };

export type DockAudioState = {
  status: GeminiStatus;
  sourceKind: RemoteMicKind | "local";
  sourceName: string;
  muted: boolean;
  tauriConnected: boolean;
  tauriName?: string | undefined;
};

/**
 * Live translation: the Control Room microphone streams to Gemini Live and the
 * translated transcription is published as Program captions.
 */
export function GeminiDock({
  settings,
  onSettings,
  onPublish,
  onTranslationStart,
  onTranslationEnd,
  active = true,
  ready = true,
  roomId,
  onWallet,
  dockMuted,
  onDockMutedChange,
  onAudioState,
  controlRef,
}: {
  settings: TranslationSettings;
  onSettings: (next: TranslationSettings) => void;
  onTranslationStart?: () => void;
  onTranslationEnd?: () => void;
  onPublish: (source: string, text: string, pair?: Pair) => void;
  active?: boolean;
  ready?: boolean;
  /** When set, live translation is metered against the room's time wallet. */
  roomId?: string;
  onWallet?: (wallet: RoomWallet) => void;
  dockMuted?: boolean;
  onDockMutedChange?: (muted: boolean) => void;
  onAudioState?: (state: DockAudioState) => void;
  controlRef?: React.MutableRefObject<{ start: () => void; stop: () => void } | null>;
}) {
  const requestToken = useServerFn(createGeminiLiveToken);
  const stopRef = useRef<() => void>(() => undefined);
  const meter = useLiveMeter(
    roomId,
    () => {
      stopRef.current();
      setStatus("error");
      setError("เวลาของห้องหมดแล้ว (รวมเวลาผ่อนผัน) การแปลจึงหยุด กรุณาเติมโค้ดใช้งานแล้วเริ่มใหม่");
    },
    onWallet,
  );
  const getToken = useCallback(
    (purpose: "interpret" | "transcribe") =>
      requestToken({ data: { liveSessionId: meter.sessionId(), purpose } }),
    [requestToken, meter],
  );
  const feeder = useRef(new TranscriptFeeder());
  const translate = useServerFn(translateClause);
  const [mode, setMode] = useState<TranslateMode>(readMode);
  const clauseRun = useRef<{
    committer: ClauseCommitter;
    publisher: InOrderPublisher<Shown>;
    stopTick: () => void;
    requests: AbortController;
    publishedTarget: string | null;
    pair: Pair | null;
    context: string[];
    endedSentence: boolean;
    src: string[];
    out: string[];
  } | null>(null);
  const [status, setStatus] = useState<GeminiStatus>("idle");
  const [error, setError] = useState("");
  const [missedClauses, setMissedClauses] = useState(0);
  const [heard, setHeard] = useState("");
  const [micWarning, setMicWarning] = useState("");
  const level = useRef<HTMLMeterElement>(null);
  const disconnectCapture = useRef<(() => void) | null>(null);
  const [line, setLine] = useState("");
  const [glossary, setGlossary] = useState(settings.glossary);
  const running = useRef(false);
  const session = useRef<GeminiSession | null>(null);
  const startEpoch = useRef(0);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const audio = useRef<{ ctx: AudioContext; stream: MediaStream; owned: boolean } | null>(null);
  const remote = useMicListener(roomId);
  const [micSource, setMicSource] = useState("local");
  const [internalMuted, setInternalMuted] = useState(false);
  const muted = dockMuted ?? internalMuted;
  const setMuted = useCallback(
    (next: boolean) => {
      setInternalMuted(next);
      onDockMutedChange?.(next);
    },
    [onDockMutedChange],
  );
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const remoteMic = remote.mics.find((m) => m.id === micSource) ?? null;
  const tauriMic = remote.mics.find((m) => m.kind === "tauri" && !!m.stream) ?? null;
  const activeSourceKind: RemoteMicKind | "local" = remoteMic ? remoteMic.kind : "local";
  const activeSourceName = remoteMic ? remoteMic.name : "ไมค์จาก Chrome (เครื่องนี้)";
  const onAudioStateRef = useRef(onAudioState);
  onAudioStateRef.current = onAudioState;
  useEffect(() => {
    onAudioStateRef.current?.({
      status,
      sourceKind: activeSourceKind,
      sourceName: activeSourceName,
      muted,
      tauriConnected: !!tauriMic,
      tauriName: tauriMic?.name,
    });
  }, [status, activeSourceKind, activeSourceName, muted, tauriMic]);
  const buf = useRef({ src: "", out: "", last: 0 });
  const onEndRef = useRef(onTranslationEnd);
  onEndRef.current = onTranslationEnd;
  const previousTurn = useRef({ source: "", text: "" });
  const publishRef = useRef(onPublish);
  publishRef.current = onPublish;
  useEffect(() => setGlossary(settings.glossary), [settings.glossary]);

  const trailingFlush = useRef<number | undefined>(undefined);
  const flush = useCallback(function flush(final: boolean) {
    window.clearTimeout(trailingFlush.current);
    const b = buf.current;
    const text = b.out.trim();
    const wait = b.last + 250 - Date.now();
    if (text && !final && wait > 0) {
      trailingFlush.current = window.setTimeout(() => flush(false), wait);
      return;
    }
    if (text) {
      const previous = previousTurn.current;
      // Start a new turn with the previous sentence still in view, rather
      // than replacing several lines with the first fragment of the next one.
      const combine = (prior: string, next: string) =>
        prior ? rollingLine([prior], next, 160).join(" ").trim() : next;
      const source = b.src.trim();
      publishRef.current(combine(previous.source, source), combine(previous.text, text));
      if (final) previousTurn.current = { source, text };
      b.last = Date.now();
    }
    if (final) {
      b.src = "";
      b.out = "";
      b.last = 0;
    }
  }, []);

  const releaseMicrophone = useCallback(() => {
    disconnectCapture.current?.();
    disconnectCapture.current = null;
    setMicWarning("");
    // A remote mic's stream belongs to its WebRTC connection; only a local capture is stopped here.
    if (audio.current?.owned) audio.current.stream.getTracks().forEach((track) => track.stop());
    void audio.current?.ctx.close();
    audio.current = null;
  }, []);

  const endClauses = useCallback(() => {
    const run = clauseRun.current;
    if (!run) return;
    run.stopTick();
    run.requests.abort();
    run.publisher.reset();
    run.committer.reset();
    clauseRun.current = null;
  }, []);

  const stop = useCallback(() => {
    const wasRunning = running.current;
    running.current = false;
    meter.end();
    endClauses();
    startEpoch.current++;
    session.current?.stop();
    session.current = null;
    releaseMicrophone();
    flush(true);
    previousTurn.current = { source: "", text: "" };
    if (wasRunning) onEndRef.current?.();
    setError("");
    setStatus("idle");
  }, [releaseMicrophone, flush, endClauses, meter]);
  stopRef.current = stop;
  useEffect(() => stop, [stop]);

  const sendClause = useCallback(
    (clause: Clause) => {
      const run = clauseRun.current;
      if (!run) return;
      const settings = settingsRef.current;
      const pair = resolveDirection(
        clause.text,
        { source: settings.source, target: settings.target },
        run.pair,
      );
      const switched = !!run.pair && run.pair.source !== pair.source;
      run.pair = pair;
      const continues = !run.endedSentence && !switched;
      const context = switched ? [] : run.context.slice(-2);
      run.context = [...context, clause.text].slice(-2);
      run.endedSentence = clause.endsSentence;
      const work = requestClause(run.requests.signal, (signal) =>
        translate({
          signal,
          data: {
            text: clause.text.slice(0, 600),
            source: pair.source,
            target: pair.target,
            glossary: settings.glossary,
            context,
            continues,
            endsSentence: clause.endsSentence,
            liveSessionId: meter.sessionId(),
          },
        }),
      ).then(
        (result) => ({ source: clause.text, text: result.text, pair }),
        (e: unknown) => {
          if (clauseRun.current !== run) return null;
          setMissedClauses((count) => count + 1);
          const reason = e instanceof Error && e.message ? e.message : "";
          setError(`แปลบางวลีไม่สำเร็จ ระบบจะแปลวลีถัดไปต่อ${reason ? ` · ${reason}` : ""}`);
          return null;
        },
      );
      void run.publisher.add(work);
    },
    [translate, meter],
  );

  const startClauses = useCallback(() => {
    endClauses();
    const committer = new ClauseCommitter();
    const publisher = new InOrderPublisher<Shown>((shown) => {
      const run = clauseRun.current;
      if (!run) return;
      // A new language direction starts a fresh caption line with its own label.
      const fresh = run.publishedTarget !== shown.pair.target;
      run.publishedTarget = shown.pair.target;
      run.out = rollingLine(fresh ? [] : run.out, shown.text);
      run.src = rollingLine(fresh ? [] : run.src, shown.source);
      setLine(run.out.join(" "));
      setError("");
      publishRef.current(run.src.join(" "), run.out.join(" "), shown.pair);
    });
    const stopTick = workerInterval(() => {
      for (const clause of committer.tick(Date.now())) sendClause(clause);
    }, 200);
    clauseRun.current = {
      committer,
      publisher,
      stopTick,
      requests: new AbortController(),
      publishedTarget: null,
      pair: null,
      context: [],
      endedSentence: true,
      src: [],
      out: [],
    };
  }, [endClauses, sendClause]);

  const start = async () => {
    if (running.current || !ready) return;
    running.current = true;
    const epoch = ++startEpoch.current;
    setStatus("connecting");
    setError("");
    setMissedClauses(0);
    setHeard("");
    setLine("");
    if (roomId) {
      // Metered rooms open their billing session before asking for the microphone.
      try {
        await meter.begin();
      } catch (e) {
        if (epoch !== startEpoch.current) return;
        running.current = false;
        setStatus("error");
        setError(e instanceof Error ? e.message : "เริ่มแปลไม่สำเร็จ กรุณาลองใหม่");
        return;
      }
      if (!running.current || epoch !== startEpoch.current) {
        meter.end();
        return;
      }
    }
    let stream: MediaStream | undefined;
    let ctx: AudioContext | undefined;
    const owned = micSource === "local";
    if (!owned && !remoteMic?.stream) {
      meter.end();
      running.current = false;
      setStatus("error");
      setError("ไมค์ที่เลือกยังไม่ได้เชื่อมต่อ กรุณากดเริ่มส่งเสียงบนมือถือหรือเครื่องที่สองก่อน");
      return;
    }
    try {
      stream = owned
        ? await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
          })
        : remoteMic!.stream!;
      if (!running.current || epoch !== startEpoch.current) {
        if (owned) stream.getTracks().forEach((track) => track.stop());
        return;
      }
      ctx = new AudioContext({ sampleRate: 16000 });
      audio.current = { ctx, stream, owned };
      const url = URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" }));
      try {
        await ctx.audioWorklet.addModule(url);
      } finally {
        URL.revokeObjectURL(url);
      }
      if (!running.current || epoch !== startEpoch.current) return;
      const context = ctx;
      const input = context.createMediaStreamSource(stream);
      const silent = context.createGain();
      silent.gain.value = 0;
      silent.connect(context.destination);
      await ctx.resume();
      if (!running.current || epoch !== startEpoch.current) return;
      const fast = mode === "fast";
      feeder.current.reset();
      const pushClauses = (text: string, final: boolean) => {
        const run = clauseRun.current;
        if (!run) return;
        if (text) for (const clause of run.committer.push(text, Date.now())) sendClause(clause);
        if (final) for (const clause of run.committer.flush(Date.now())) sendClause(clause);
      };
      let connectedOnce = false;
      const liveSession = new GeminiSession({
        getToken: () => getToken(fast ? "transcribe" : "interpret"),
        ...(fast
          ? {
              setup: (model: string) =>
                transcribeSetup(
                  model,
                  settingsRef.current.source,
                  settingsRef.current.target,
                  settingsRef.current.glossary,
                ),
              maxSessionMs: TRANSCRIBE_SESSION_MS,
            }
          : {}),
        prompt: () =>
          translationPrompt(
            settingsRef.current.source,
            settingsRef.current.target,
            settingsRef.current.glossary,
          ),
        onState: (next, message) => {
          if (fast && next === "live") {
            // Transcription handovers start a new hypothesis, not a continuation.
            if (connectedOnce) {
              pushClauses("", true);
              feeder.current.reset();
            }
            connectedOnce = true;
          }
          setStatus(next);
          setError(message);
        },
        onFatal: () => {
          running.current = false;
          meter.end();
          endClauses();
          releaseMicrophone();
          flush(true);
          previousTurn.current = { source: "", text: "" };
          onEndRef.current?.();
        },
        onMessage: (msg) => {
          const sc = msg.serverContent;
          if (!sc) return;
          if (fast) {
            // Interim hypotheses start translation early; the final text completes the segment.
            if (sc.interimInputTranscription?.text) {
              const hypothesis = sc.interimInputTranscription.text;
              setHeard((buf.current.src + hypothesis).slice(-300));
              pushClauses(feeder.current.interim(hypothesis), false);
            }
            if (sc.inputTranscription?.text) {
              const text = sc.inputTranscription.text;
              buf.current.src = `${buf.current.src}${text} `.slice(-600);
              setHeard(buf.current.src.slice(-300));
              pushClauses(feeder.current.final(text), true);
            }
            return;
          }
          if (sc.inputTranscription?.text) {
            buf.current.src += sc.inputTranscription.text;
            setHeard(buf.current.src.slice(-300));
          }
          if (sc.outputTranscription?.text) {
            buf.current.out += sc.outputTranscription.text;
            setLine(buf.current.out);
            flush(false);
          }
          if (sc.turnComplete) flush(true);
        },
      });
      session.current = liveSession;
      if (fast) startClauses();
      let node: AudioWorkletNode | undefined;
      let lastFrame = Date.now();
      let repairs = 0;
      const disconnect = () => {
        if (node) {
          node.port.onmessage = null;
          node.port.close?.();
          input.disconnect?.();
          node.disconnect?.();
        }
      };
      const attach = () => {
        disconnect();
        node = new AudioWorkletNode(context, "pcm-capture");
        input.connect(node);
        node.connect(silent);
        node.port.onmessage = (event: MessageEvent<Float32Array>) => {
          if (!running.current || epoch !== startEpoch.current) return;
          lastFrame = Date.now();
          if (repairs) {
            repairs = 0;
            setMicWarning("");
          }
          if (mutedRef.current) {
            if (level.current) level.current.value = 0;
            return;
          }
          const samples = event.data;
          let energy = 0;
          for (const value of samples) energy += value * value;
          const rms = Math.sqrt(energy / Math.max(1, samples.length));
          if (level.current) level.current.value = Math.min(1, rms * 9);
          liveSession.sendAudio(toBase64Pcm(samples), rms >= 0.009);
        };
      };
      attach();
      const cancelWatch = workerInterval(() => {
        if (epoch !== startEpoch.current || !running.current || Date.now() - lastFrame < 3500)
          return;
        if (level.current) level.current.value = 0;
        if (repairs >= 3) {
          stop();
          setStatus("error");
          setError("ไมค์ไม่ส่งเสียงเข้าแอป กรุณาตรวจอุปกรณ์แล้วกดเริ่มแปลใหม่");
          return;
        }
        repairs++;
        lastFrame = Date.now();
        setMicWarning("ไม่ได้รับข้อมูลจากไมค์ กำลังเชื่อมต่อเสียงใหม่…");
        void context.resume().catch(() => {});
        try {
          attach();
        } catch {
          // The next tick retries, bounded above.
        }
      }, 1000);
      disconnectCapture.current = () => {
        cancelWatch();
        disconnect();
        silent.disconnect?.();
      };
      for (const track of stream.getAudioTracks())
        track.addEventListener(
          "ended",
          () => {
            if (!running.current || epoch !== startEpoch.current) return;
            stop();
            setStatus("error");
            setError(
              owned
                ? "ไมโครโฟนหยุดทำงาน กรุณาเชื่อมต่อไมค์แล้วเริ่มใหม่"
                : "ไมค์ระยะไกลหลุดการเชื่อมต่อ กรุณาเปิดหน้าไมค์บนอุปกรณ์นั้นแล้วเริ่มแปลใหม่",
            );
          },
          { once: true },
        );
      onTranslationStart?.();
      liveSession.start();
    } catch {
      meter.end();
      if (epoch === startEpoch.current) {
        endClauses();
        session.current?.stop();
        session.current = null;
        disconnectCapture.current?.();
        disconnectCapture.current = null;
      }
      if (owned) stream?.getTracks().forEach((track) => track.stop());
      if (ctx && ctx.state !== "closed") void ctx.close();
      if (epoch !== startEpoch.current) return;
      running.current = false;
      audio.current = null;
      setStatus("error");
      setError("เปิดไมโครโฟนไม่สำเร็จ กรุณาอนุญาตไมค์แล้วลองใหม่");
    }
  };

  const live = status === "live" || status === "connecting" || status === "reconnecting";
  if (controlRef) {
    controlRef.current = {
      start: () => {
        void start();
      },
      stop,
    };
  }
  useEffect(
    () => () => {
      if (controlRef) controlRef.current = null;
    },
    [controlRef],
  );
  const swap = useCallback(() => {
    const next = swapLanguages(settingsRef.current);
    settingsRef.current = next;
    onSettings(next);
    if (running.current) {
      flush(true);
      previousTurn.current = { source: "", text: "" };
      if (clauseRun.current) {
        feeder.current.reset();
        startClauses();
      } else session.current?.restart();
    }
  }, [onSettings, flush, startClauses]);
  useEffect(() => {
    if (!active || !ready) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.tagName === "SELECT" ||
          t.isContentEditable)
      )
        return;
      if (
        (e.key === "s" || e.key === "S") &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.repeat &&
        !e.isComposing
      ) {
        e.preventDefault();
        swap();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [swap, active, ready]);
  const glossaryTerms = glossary.split("\n").filter((l) => l.trim()).length;
  return (
    <section className="control-gemini" aria-label="แปลสด">
      <div className="control-lang-row">
        <label>
          ภาษาที่พูด
          <select
            disabled={live || !ready}
            value={settings.source}
            onChange={(e) => onSettings({ ...settings, source: e.target.value })}
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.flag} {l.label}
              </option>
            ))}
          </select>
        </label>
        <Button
          disabled={!ready}
          type="button"
          variant="outline"
          size="icon"
          className="control-lang-swap"
          onClick={swap}
          aria-label="สลับภาษา (S)"
          title="สลับภาษา (S)"
        >
          <ArrowLeftRight size={18} />
        </Button>
        <label>
          แปลเป็น
          <select
            disabled={live || !ready}
            value={settings.target}
            onChange={(e) => onSettings({ ...settings, target: e.target.value })}
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.flag} {l.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {roomId && (
        <div className="control-mic-source">
          <label>
            แหล่งเสียง
            <select
              disabled={live || !ready}
              value={remoteMic || micSource === "local" ? micSource : "local"}
              onChange={(e) => setMicSource(e.target.value)}
            >
              <option value="local">ไมค์จาก Chrome (เครื่องนี้)</option>
              {remote.mics.map((m) => (
                <option key={m.id} value={m.id} disabled={!m.stream}>
                  [{micKindLabel(m.kind)}] {m.name}
                  {m.stream ? "" : " (กำลังเชื่อมต่อ…)"}
                </option>
              ))}
            </select>
          </label>
          {activeSourceKind === "tauri" ? (
            <div className="control-tauri-banner is-active" role="status">
              <Laptop size={15} />
              <span>
                <strong>รับเสียงจาก Live Relay App (Desktop)</strong> · {activeSourceName} —{" "}
                <em>ไม่ได้ใช้ไมค์ของ Chrome (สลับแท็บหรือพับหน้าต่างได้ไม่หลุด)</em>
              </span>
            </div>
          ) : tauriMic && !live ? (
            <div className="control-tauri-banner" role="status">
              <Laptop size={15} />
              <span>
                ตรวจพบ <strong>Live Relay App (Desktop)</strong> ({tauriMic.name}) เชื่อมต่อเข้ามาแล้ว
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setMicSource(tauriMic.id)}
              >
                ใช้เสียงจาก Desktop App
              </Button>
            </div>
          ) : null}
          <MicInvite roomId={roomId} connected={remote.mics.length} />
        </div>
      )}
      <div className="control-actions">
        {live ? (
          <Button variant="destructive" onClick={stop}>
            <MicOff size={16} /> หยุดแปล
          </Button>
        ) : (
          <Button disabled={!ready} onClick={() => void start()}>
            <Mic size={16} />{" "}
            {micSource === "local" || !remoteMic
              ? "เริ่มแปลจากไมค์เครื่องนี้"
              : `เริ่มแปลจาก ${remoteMic.name}`}
          </Button>
        )}
        <Button
          type="button"
          variant={muted ? "destructive" : "outline"}
          aria-pressed={muted}
          onClick={() => setMuted(!muted)}
          title="ปิด/เปิดการส่งเสียงเข้าแปลของ Dock โดยไม่ต้องหยุดการเชื่อมต่อ"
        >
          {muted ? (
            <>
              <VolumeX size={16} /> ไมค์ Dock ปิดอยู่
            </>
          ) : (
            <>
              <Volume2 size={16} /> ปิดไมค์ Dock
            </>
          )}
        </Button>
        <span className={`control-mic-source-pill is-${activeSourceKind}`}>
          {micKindLabel(activeSourceKind)}
          {remoteMic ? ` · ${remoteMic.name}` : ""}
        </span>
        {live && <meter ref={level} aria-label="ระดับเสียงที่ส่งแปล" min={0} max={1} />}
        <span className={`control-gemini-status is-${status}`}>
          {status === "live"
            ? "กำลังแปลสด"
            : status === "reconnecting"
              ? "กำลังเชื่อมต่อใหม่…"
              : status === "connecting"
                ? "กำลังเชื่อมต่อ…"
                : status === "error"
                  ? "มีปัญหา"
                  : "ยังไม่เริ่ม"}
        </span>
      </div>
      <details className="control-gemini-more">
        <summary>
          ตั้งค่าเพิ่มเติม
          <span className="control-muted">
            {glossaryTerms > 0 ? ` · คำศัพท์เฉพาะ ${glossaryTerms} คำ` : " · คำศัพท์เฉพาะ"}
            {mode === "classic" ? " · โหมดแปลแบบเดิม" : ""}
          </span>
        </summary>
        <label>
          คำศัพท์เฉพาะ (บรรทัดละคำ รูปแบบ คำ = คำแปล)
          <textarea
            disabled={live || !ready}
            value={glossary}
            maxLength={8000}
            onChange={(e) => setGlossary(e.target.value)}
            onBlur={() => glossary !== settings.glossary && onSettings({ ...settings, glossary })}
            placeholder={"บอทน้อย = Botnoi\nสมชาย ใจดี = Somchai Jaidee"}
          />
        </label>
        <label className="control-gemini-mode">
          <input
            type="checkbox"
            disabled={live || !ready}
            checked={mode === "classic"}
            onChange={(e) => {
              const next: TranslateMode = e.target.checked ? "classic" : "fast";
              setMode(next);
              try {
                localStorage.setItem(MODE_KEY, next);
              } catch {
                // Not remembered; the choice still applies to this run.
              }
            }}
          />
          ใช้โหมดแปลแบบเดิม (โมเดลเสียงแปลทั้งประโยค ช้ากว่า) แทนการถอดเสียงสด + แปลทีละวลี
        </label>
      </details>
      {error && (
        <p className="control-error" role="status">
          {error}
        </p>
      )}
      {micWarning && (
        <p role="status" className="control-error">
          {micWarning}
        </p>
      )}
      {missedClauses > 0 && (
        <p className="control-muted" role="status">
          แปลไม่สำเร็จ {missedClauses} วลีในรอบนี้
        </p>
      )}
      {(heard || line) && (
        <div className="control-gemini-live">
          <p>
            <small>ได้ยิน</small>
            {heard || "…"}
          </p>
          <p>
            <small>คำแปล</small>
            {line || "…"}
          </p>
        </div>
      )}
    </section>
  );
}
