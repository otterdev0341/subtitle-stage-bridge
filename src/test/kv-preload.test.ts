import { afterEach, expect, it, vi } from "vitest";
import { ensureKvImageLoaded, isKvImageReady } from "@/lib/kv-preload";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("releases stalled KV loads, deduplicates requests and allows a later retry", async () => {
  vi.useFakeTimers();
  const images: HTMLImageElement[] = [];
  vi.stubGlobal(
    "Image",
    class {
      complete = false;
      naturalWidth = 0;
      constructor() {
        images.push(this as unknown as HTMLImageElement);
      }
    },
  );
  const url = "https://test.invalid/slide";
  const first = ensureKvImageLoaded(url);
  expect(ensureKvImageLoaded(url)).toBe(first);
  await vi.advanceTimersByTimeAsync(8000);
  expect(await first).toBe(false);
  expect(images[0]?.onload).toBeNull();
  const retry = ensureKvImageLoaded(url);
  const image = images[1]!;
  Object.assign(image, { complete: true, naturalWidth: 400 });
  image.onload?.(new Event("load"));
  expect(await retry).toBe(true);
  expect(isKvImageReady(url)).toBe(true);
});
