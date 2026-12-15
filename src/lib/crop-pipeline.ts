import { cropToPixels, type CropRect } from "./screen-crop";

const MAX_W = 1920;

type TrackProcessorCtor = new (init: { track: MediaStreamTrack }) => {
  readable: ReadableStream<VideoFrame>;
};

type CanvasTrack = MediaStreamTrack & { requestFrame?: () => void };

/**
 * Draws a cropped region of a captured screen/tab into a canvas and exposes it as a stream.
 * Uses MediaStreamTrackProcessor (WebCodecs) when available so background tabs and sandboxed
 * HTML/iframe content (such as Claude Artifacts) keep delivering every new frame immediately,
 * with a DOM-attached <video> + Web Worker fallback for browsers without WebCodecs.
 */
export class CropPipeline {
  readonly stream: MediaStream;
  crop: CropRect;
  paused = false;
  outSize = { w: 0, h: 0 };
  private video: HTMLVideoElement | null = null;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private outTrack: CanvasTrack | undefined;
  private worker: Worker;
  private workerUrl: string;
  private reader: ReadableStreamDefaultReader<VideoFrame> | null = null;
  private usingProcessor = false;
  private stopped = false;

  constructor(raw: MediaStream, crop: CropRect, fps = 24) {
    this.crop = crop;
    this.canvas = document.createElement("canvas");
    this.canvas.width = 1280;
    this.canvas.height = 720;
    const context = this.canvas.getContext("2d", { alpha: false });
    if (!context) {
      throw new Error("สร้างภาพสำหรับส่งไม่สำเร็จ");
    }
    this.ctx = context;
    this.stream = this.canvas.captureStream(fps);
    this.outTrack = this.stream.getVideoTracks()[0] as CanvasTrack | undefined;
    if (this.outTrack && "contentHint" in this.outTrack) this.outTrack.contentHint = "detail";

    const rawTrack = raw.getVideoTracks()[0];
    const Processor = (globalThis as { MediaStreamTrackProcessor?: TrackProcessorCtor })
      .MediaStreamTrackProcessor;

    if (rawTrack && typeof Processor === "function") {
      try {
        const processor = new Processor({ track: rawTrack });
        this.reader = processor.readable.getReader();
        this.usingProcessor = true;
        void this.pumpFrames(raw);
      } catch {
        this.usingProcessor = false;
      }
    }

    if (!this.usingProcessor) {
      this.attachVideoFallback(raw);
    }

    const tickMs = this.usingProcessor ? 250 : Math.round(1000 / fps);
    this.workerUrl = URL.createObjectURL(
      new Blob([`setInterval(() => postMessage(0), ${tickMs});`], { type: "text/javascript" }),
    );
    this.worker = new Worker(this.workerUrl);
    this.worker.onmessage = () => {
      if (this.stopped) return;
      if (this.usingProcessor) {
        if (this.paused) {
          this.ctx.fillStyle = "#000";
          this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
        }
        // Keep WebRTC encoder alive on static slides even when the sender tab is in the background.
        this.outTrack?.requestFrame?.();
      } else {
        this.drawFromVideo();
      }
    };
  }

  private attachVideoFallback(raw: MediaStream) {
    if (this.video || this.stopped) return;
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    // Keep attached to the DOM at 1x1 so Chromium does not freeze decoding in background tabs.
    video.style.cssText =
      "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0.001;pointer-events:none;z-index:-1;";
    video.srcObject = raw;
    if (typeof document !== "undefined" && document.body) {
      document.body.appendChild(video);
    }
    void video.play().catch(() => undefined);
    this.video = video;
  }

  private async pumpFrames(raw: MediaStream) {
    const reader = this.reader;
    if (!reader) return;
    try {
      while (!this.stopped) {
        const { value: frame, done } = await reader.read();
        if (done || !frame) break;
        try {
          const vw = frame.displayWidth || frame.codedWidth;
          const vh = frame.displayHeight || frame.codedHeight;
          if (vw && vh) {
            this.drawSource(frame, vw, vh);
          }
        } finally {
          frame.close();
        }
      }
    } catch {
      if (!this.stopped) {
        this.usingProcessor = false;
        this.attachVideoFallback(raw);
      }
    }
  }

  private drawFromVideo() {
    const video = this.video;
    if (!video) return;
    if (video.paused && video.readyState >= 2) {
      void video.play().catch(() => undefined);
    }
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh) return;
    this.drawSource(video, vw, vh);
  }

  private drawSource(source: CanvasImageSource, vw: number, vh: number) {
    const px = cropToPixels(this.crop, vw, vh);
    const scale = Math.min(1, MAX_W / px.w);
    const ow = Math.max(2, Math.round((px.w * scale) / 2) * 2);
    const oh = Math.max(2, Math.round((px.h * scale) / 2) * 2);
    if (this.canvas.width !== ow || this.canvas.height !== oh) {
      this.canvas.width = ow;
      this.canvas.height = oh;
    }
    this.outSize = { w: ow, h: oh };
    if (this.paused) {
      this.ctx.fillStyle = "#000";
      this.ctx.fillRect(0, 0, ow, oh);
    } else {
      this.ctx.drawImage(source, px.x, px.y, px.w, px.h, 0, 0, ow, oh);
    }
    this.outTrack?.requestFrame?.();
  }

  stop() {
    this.stopped = true;
    void this.reader?.cancel().catch(() => undefined);
    this.reader = null;
    this.worker.terminate();
    URL.revokeObjectURL(this.workerUrl);
    this.stream.getTracks().forEach((t) => t.stop());
    if (this.video) {
      this.video.srcObject = null;
      this.video.remove();
      this.video = null;
    }
  }
}
