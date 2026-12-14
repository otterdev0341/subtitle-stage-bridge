/**
 * Shared decoded KV image registry for Presenter / Stage outputs.
 * Keeps strong references to decoded HTMLImageElement instances so the browser
 * retains them in memory, and verifies exact URL match before triggering transitions.
 */
const decodedImages = new Map<string, HTMLImageElement>();
const inflightLoads = new Map<string, Promise<boolean>>();

/** True only when `url` is already loaded and decoded in memory with valid pixel dimensions. */
export function isKvImageReady(url: string | undefined): boolean {
  if (!url) return true;
  const img = decodedImages.get(url);
  return !!img && img.complete && img.naturalWidth > 0;
}

/**
 * Ensures the exact `url` is loaded and decoded in memory.
 * Resolves immediately if already ready; otherwise loads, decodes, and caches it.
 */
export function ensureKvImageLoaded(url: string): Promise<boolean> {
  if (!url || typeof Image === "undefined") return Promise.resolve(true);
  if (isKvImageReady(url)) return Promise.resolve(true);
  const existing = inflightLoads.get(url);
  if (existing) return existing;

  const task = new Promise<boolean>((resolve) => {
    const img = new Image();
    img.decoding = "async";
    const finish = (ok: boolean) => {
      inflightLoads.delete(url);
      if (ok && img.naturalWidth > 0) decodedImages.set(url, img);
      resolve(ok);
    };
    const afterLoad = () => {
      if (typeof img.decode === "function") {
        void img.decode().then(
          () => finish(true),
          () => finish(img.naturalWidth > 0),
        );
      } else {
        finish(img.naturalWidth > 0);
      }
    };
    img.onload = afterLoad;
    img.onerror = () => finish(false);
    img.src = url;
    if (img.complete && img.naturalWidth > 0) afterLoad();
  });

  inflightLoads.set(url, task);
  return task;
}

/** Eagerly preloads and decodes a batch of KV image URLs into the shared registry. */
export function preloadKvImages(urls: readonly string[]) {
  for (const url of urls) {
    if (url && !isKvImageReady(url)) {
      void ensureKvImageLoaded(url);
    }
  }
}
