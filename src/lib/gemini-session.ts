import { GEMINI_LIVE_WS } from "./gemini-live";
import { GEMINI_TOKEN_ERRORS } from "./gemini-errors";

export type GeminiStatus = "idle" | "connecting" | "reconnecting" | "live" | "error";
export type GeminiMessage = {
  setupComplete?: unknown;
  sessionResumptionUpdate?: { resumable?: boolean; newHandle?: string };
  goAway?: { timeLeft?: string };
  error?: { code?: number; status?: string };
  serverContent?: {
    inputTranscription?: { text?: string };
    /** Live transcription model: a speculative hypothesis of the segment being spoken. */
    interimInputTranscription?: { text?: string };
    outputTranscription?: { text?: string };
    turnComplete?: boolean;
  };
};

/** One microphone run, multiple resumable Live connections; handles stay in memory. */
export class GeminiSession {
  private socket: WebSocket | null = null;
  private active = false;
  private ready = false;
  private epoch = 0;
  private attempts = 0;
  private handle: string | undefined;
  private frames: string[] = [];
  private voicedSince = 0;
  private voicedFrames = 0;
  private lastVoice = 0;
  private lastHypothesis = "";

  private resetSpeechWatch() {
    this.voicedFrames = 0;
    this.lastVoice = 0;
    this.lastHypothesis = "";
  }
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private setupTimer: ReturnType<typeof setTimeout> | undefined;
  private stableTimer: ReturnType<typeof setTimeout> | undefined;
  private rotateTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly options: {
      getToken: () => Promise<{ token: string; model: string }>;
      prompt: () => string;
      onState: (status: GeminiStatus, error: string) => void;
      onMessage: (message: GeminiMessage) => void;
      onFatal: () => void;
      /** Overrides the setup message, for models that are not speech-to-speech interpreters. */
      setup?: (model: string) => Record<string, unknown>;
      /** Reconnects before a server-side session limit is reached (no resumption across it). */
      maxSessionMs?: number;
    },
  ) {}

  start() {
    if (this.active) return;
    this.active = true;
    this.attempts = 0;
    void this.connect();
  }

  stop() {
    this.active = false;
    this.epoch++;
    this.clearTimers();
    const socket = this.socket;
    this.socket = null;
    this.ready = false;
    this.frames = [];
    this.handle = undefined;
    socket?.close(1000);
  }

  restart() {
    if (!this.active) return;
    // Language swaps start a fresh interpretation context, never reuse old instructions.
    this.handle = undefined;
    this.frames = [];
    this.attempts = 0;
    this.replace();
  }

  sendAudio(data: string, voiced = false) {
    if (!this.active) return;
    if (!this.ready || this.socket?.readyState !== WebSocket.OPEN) {
      // Keep at most two seconds during a short handover, not an unbounded backlog.
      this.frames.push(data);
      if (this.frames.length > 20) this.frames.shift();
      return;
    }
    // OPEN alone does not mean the transcriber is still answering. Require
    // sustained voiced audio; pauses, mute and room silence must never cause retries.
    if (voiced) {
      const now = Date.now();
      if (!this.voicedFrames || now - this.lastVoice > 1800) {
        this.voicedSince = now;
        this.voicedFrames = 0;
      }
      this.lastVoice = now;
      if (
        ++this.voicedFrames >= 25 &&
        now - this.voicedSince >= (this.options.setup ? 8500 : 15000)
      ) {
        const stalled = this.socket;
        this.socket = null;
        this.ready = false;
        this.handle = undefined;
        this.clearTimers();
        stalled.close(1000);
        this.frames = [data];
        this.retry("ยังมีเสียงพูด แต่ไม่ได้รับข้อความ กำลังต่อบริการแปลใหม่…");
        return;
      }
    }
    try {
      this.socket.send(
        JSON.stringify({ realtimeInput: { audio: { data, mimeType: "audio/pcm;rate=16000" } } }),
      );
    } catch {
      const socket = this.socket;
      this.socket = null;
      this.ready = false;
      clearTimeout(this.setupTimer);
      clearTimeout(this.stableTimer);
      clearTimeout(this.rotateTimer);
      socket?.close(1000);
      this.frames.push(data);
      if (this.frames.length > 20) this.frames.shift();
      this.retry();
    }
  }

  private clearTimers() {
    clearTimeout(this.retryTimer);
    clearTimeout(this.setupTimer);
    clearTimeout(this.stableTimer);
    clearTimeout(this.rotateTimer);
  }

  private fatal(message: string) {
    this.stop();
    this.options.onState("error", message);
    this.options.onFatal();
  }

  private retry(reason = "การเชื่อมต่อขาดช่วง กำลังเชื่อมต่อใหม่…") {
    if (!this.active) return;
    if (this.attempts >= 5) {
      this.fatal("เชื่อมต่อใหม่ไม่สำเร็จ กรุณาตรวจอินเทอร์เน็ตแล้วกดเริ่มแปลอีกครั้ง");
      return;
    }
    this.options.onState("reconnecting", reason);
    const delay = Math.min(1000 * 2 ** this.attempts++, 16000);
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => void this.connect(), delay);
  }

  private replace() {
    this.epoch++;
    this.clearTimers();
    this.ready = false;
    const old = this.socket;
    this.socket = null;
    old?.close(1000);
    void this.connect();
  }

  private async connect() {
    if (!this.active) return;
    const epoch = ++this.epoch;
    this.options.onState(this.attempts || this.handle ? "reconnecting" : "connecting", "");
    this.setupTimer = setTimeout(() => {
      if (!this.active || epoch !== this.epoch) return;
      this.epoch++;
      const socket = this.socket;
      this.socket = null;
      this.ready = false;
      socket?.close(1000);
      this.retry();
    }, 20000);
    try {
      const { token, model } = await this.options.getToken();
      if (!this.active || epoch !== this.epoch) return;
      const socket = new WebSocket(`${GEMINI_LIVE_WS}?access_token=${encodeURIComponent(token)}`);
      // Decode binary frames synchronously in wire order. Parallel Blob.text()
      // calls can otherwise deliver a final transcript ahead of its interim.
      socket.binaryType = "arraybuffer";
      this.socket = socket;
      this.ready = false;
      socket.onopen = () => {
        if (this.socket !== socket || !this.active) return;
        if (this.options.setup) {
          socket.send(JSON.stringify({ setup: this.options.setup(model) }));
          return;
        }
        socket.send(
          JSON.stringify({
            setup: {
              model: `models/${model}`,
              generationConfig: { responseModalities: ["AUDIO"] },
              systemInstruction: { parts: [{ text: this.options.prompt() }] },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              contextWindowCompression: { slidingWindow: {} },
              sessionResumption: this.handle ? { handle: this.handle } : {},
            },
          }),
        );
      };
      socket.onmessage = async (event) => {
        if (this.socket !== socket || !this.active) return;
        try {
          const raw = event.data;
          const text =
            typeof raw === "string"
              ? raw
              : raw instanceof ArrayBuffer
                ? new TextDecoder().decode(raw)
                : await (raw as Blob).text();
          if (this.socket !== socket || !this.active) return;
          const message = JSON.parse(text) as GeminiMessage;
          if (message.error) {
            this.fatal(
              message.error.code === 429 || message.error.status === "RESOURCE_EXHAUSTED"
                ? "Gemini จำกัดการใช้งานชั่วคราว กรุณาตรวจโควตาหรือเครดิตก่อนเริ่มใหม่"
                : "Gemini ไม่รับการเชื่อมต่อ กรุณาตรวจสิทธิ์ของคีย์แล้วลองใหม่",
            );
            return;
          }
          if (message.setupComplete) {
            clearTimeout(this.setupTimer);
            this.ready = true;
            this.resetSpeechWatch();
            this.options.onState("live", "");
            this.stableTimer = setTimeout(() => {
              this.attempts = 0;
            }, 30000);
            if (this.options.maxSessionMs) {
              clearTimeout(this.rotateTimer);
              this.rotateTimer = setTimeout(() => {
                if (this.socket === socket && this.active) this.replace();
              }, this.options.maxSessionMs);
            }
            const frames = this.frames;
            this.frames = [];
            for (const frame of frames) this.sendAudio(frame);
          }
          const update = message.sessionResumptionUpdate;
          // During generation Gemini temporarily sends resumable=false; retain the
          // last checkpoint rather than discarding the entire interpretation context.
          if (update?.resumable && update.newHandle) this.handle = update.newHandle;
          const sc = message.serverContent;
          const hypothesis = sc?.interimInputTranscription?.text;
          if (
            sc?.inputTranscription?.text ||
            sc?.outputTranscription?.text ||
            (hypothesis && hypothesis !== this.lastHypothesis)
          ) {
            this.resetSpeechWatch();
            this.lastHypothesis = hypothesis ?? "";
          }
          this.options.onMessage(message);
          if (message.goAway) {
            const seconds = Number.parseFloat(message.goAway.timeLeft ?? "5s");
            clearTimeout(this.rotateTimer);
            this.rotateTimer = setTimeout(
              () => {
                if (this.socket === socket && this.active) this.replace();
              },
              Number.isFinite(seconds) ? Math.max(0, Math.min(5000, (seconds - 1) * 1000)) : 4000,
            );
          }
        } catch {
          // Ignore a malformed frame, rather than crashing the audio receiver.
        }
      };
      socket.onerror = () => {
        // Browser sockets deliver onclose after transport errors; retry there only once.
        if (this.socket === socket) this.options.onState("reconnecting", "กำลังตรวจการเชื่อมต่อ…");
      };
      socket.onclose = (event) => {
        if (this.socket !== socket || !this.active) return;
        this.socket = null;
        this.ready = false;
        clearTimeout(this.setupTimer);
        clearTimeout(this.stableTimer);
        clearTimeout(this.rotateTimer);
        if ([1003, 1007, 1008, 4401, 4403].includes(event.code)) {
          this.fatal("Gemini ปฏิเสธการเชื่อมต่อ กรุณาตรวจสิทธิ์และโควตาก่อนเริ่มใหม่");
        } else this.retry();
      };
    } catch (error) {
      if (!this.active || epoch !== this.epoch) return;
      clearTimeout(this.setupTimer);
      const message = error instanceof Error ? error.message : "";
      const terminal = [
        GEMINI_TOKEN_ERRORS.missing,
        GEMINI_TOKEN_ERRORS.access,
        GEMINI_TOKEN_ERRORS.quota,
        GEMINI_TOKEN_ERRORS.invalid,
      ].find((known) => known === message);
      if (terminal) this.fatal(terminal);
      else this.retry();
    }
  }
}
