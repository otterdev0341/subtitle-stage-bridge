import { expect, it } from "vitest";
import { captionStripHeight } from "@/components/present/ProjectorView";
import { defaultCaption, publishCaption } from "@/lib/captions";

it("sizes the caption strip from the caption's font, lines and bilingual setting", () => {
  const base = defaultCaption().style;
  const plain = parseFloat(captionStripHeight(base));
  const bilingual = parseFloat(captionStripHeight({ ...base, bilingual: true }));
  const bigger = parseFloat(captionStripHeight({ ...base, fontSize: base.fontSize * 1.5 }));
  const moreLines = parseFloat(captionStripHeight({ ...base, maxLines: 3 }));
  expect(bilingual).toBeGreaterThan(plain);
  expect(bigger).toBeCloseTo(plain * 1.5, 1);
  expect(moreLines).toBeGreaterThan(plain);
  expect(captionStripHeight(base)).toMatch(/cqw$/);
});

it("keeps one caption segment while the live line grows, so the overlay does not flash", () => {
  const first = publishCaption(defaultCaption(), "", "Hello everyone, today we", 1000);
  const grown = publishCaption(first, "", "Hello everyone, today we will talk about", 1200);
  expect(grown.segmentId).toBe(first.segmentId);
  expect(grown.revision).toBe(first.revision + 1);
  // The oldest clause scrolled off the front: still the same line.
  const rolled = publishCaption(grown, "", "today we will talk about live translation", 1400);
  expect(rolled.segmentId).toBe(first.segmentId);
  // A different line starts a new segment (and its entrance animation).
  const fresh = publishCaption(rolled, "", "สวัสดีครับ", 1600);
  expect(fresh.segmentId).not.toBe(first.segmentId);
  // After the caption expired, the next words are a new segment too.
  const later = publishCaption(first, "", "Hello everyone, today we will", 1000 + 13_000);
  expect(later.segmentId).not.toBe(first.segmentId);
});
