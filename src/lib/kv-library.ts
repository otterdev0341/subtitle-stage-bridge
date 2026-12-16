import type { HoldSlideId, HoldTexts, StageLayout } from "./stage-layout";

export type KvCategory = "hold" | "speaker" | "intermission";

export type KvVariant = {
  id: string;
  label: string;
  width: number;
  height: number;
  aspectLabel: string;
  url: string;
  fileName?: string;
};

export type KvItem = {
  id: string;
  title: string;
  subtitle: string;
  category: KvCategory;
  note: string;
  tags?: string[];
  pinned: boolean;
  order?: number | undefined;
  builtInHoldId?: HoldSlideId | undefined;
  activeVariantId?: string | undefined;
  variants: KvVariant[];
  updatedAt: number;
};

export const KV_CATEGORY_LABELS: Record<KvCategory, string> = {
  hold: "ภาพพักหน้าจอ",
  speaker: "รูป Speaker",
  intermission: "สไลด์คั่น / อื่นๆ",
};

/** Backwards compatible with saved rooms that predate tags. */
export function normalizeKvTags(tags: string[] | undefined): string[] {
  const unique = new Map<string, string>();
  if (!Array.isArray(tags)) return [];
  for (const value of tags) {
    if (typeof value !== "string") continue;
    const tag = value.trim().replace(/^#+/, "").trim().replace(/\s+/g, " ").normalize();
    const key = tag.toLowerCase();
    if (tag && !unique.has(key)) unique.set(key, tag);
  }
  return [...unique.values()];
}

export function matchesKvTag(item: KvItem, tag: string): boolean {
  return (
    !tag || normalizeKvTags(item.tags).some((value) => value.toLowerCase() === tag.toLowerCase())
  );
}

export function kvStorageKey(roomId: string) {
  return `relay-kv-library-${roomId}`;
}

export function kvPrimaryAspectKey(roomId: string) {
  return `relay-kv-primary-aspect-${roomId}`;
}

export function loadPrimaryKvAspect(roomId: string): string | null {
  try {
    const val = window.localStorage.getItem(kvPrimaryAspectKey(roomId));
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function savePrimaryKvAspect(roomId: string, aspect: string | null) {
  try {
    if (aspect) window.localStorage.setItem(kvPrimaryAspectKey(roomId), aspect);
    else window.localStorage.removeItem(kvPrimaryAspectKey(roomId));
  } catch {
    /* ignore */
  }
}

/** Flags the matching aspect ratio variant as Primary (`activeVariantId`) across all KV items that have it. */
export function applyPrimaryAspectToItems(items: KvItem[], aspect: string): KvItem[] {
  const now = Date.now();
  return items.map((item) => {
    const match = item.variants.find((v) => v.aspectLabel === aspect);
    if (!match || item.activeVariantId === match.id) return item;
    return { ...item, activeVariantId: match.id, updatedAt: now };
  });
}

export function formatAspectLabel(w: number, h: number): string {
  if (!w || !h) return "Auto";
  const ratio = w / h;
  if (Math.abs(ratio - 16 / 9) < 0.06) return "16:9";
  if (Math.abs(ratio - 32 / 9) < 0.12) return "32:9 LED";
  if (Math.abs(ratio - 21 / 9) < 0.08) return "21:9";
  if (Math.abs(ratio - 4 / 3) < 0.06) return "4:3";
  if (Math.abs(ratio - 9 / 16) < 0.06) return "9:16";
  if (Math.abs(ratio - 1) < 0.05) return "1:1";
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const d = gcd(Math.round(w), Math.round(h)) || 1;
  const rw = Math.round(w / d);
  const rh = Math.round(h / d);
  return rw <= 40 && rh <= 40 ? `${rw}:${rh}` : `${ratio.toFixed(2)}:1`;
}

export function resolutionBadge(v: Pick<KvVariant, "width" | "height" | "aspectLabel">): string {
  if (!v.width || !v.height) return v.aspectLabel || "Auto";
  return `${v.width}×${v.height} · ${v.aspectLabel}`;
}

export function activeKvVariant(item: KvItem): KvVariant | undefined {
  if (!item.variants.length) return undefined;
  return item.variants.find((v) => v.id === item.activeVariantId) ?? item.variants[0];
}

/** Program can still show an older revision after restoring a session or syncing the library. */
export function liveKvItem(items: KvItem[], program: StageLayout): KvItem | undefined {
  const { hold } = program;
  if (program.blackout || hold?.target !== "stage") return;
  const item = items.find((kv) => (hold.kvId ? kv.id === hold.kvId : kv.builtInHoldId === hold.id));
  if (!item) return;
  const image = hold.customImage ?? (hold.kvId ? undefined : program.holdImages?.[hold.id]);
  if (image !== activeKvVariant(item)?.url) return;
  if (!image) {
    const text = program.holdTexts[hold.id];
    const title = hold.customTitle ?? text.title;
    const subtitle = hold.customSubtitle ?? (hold.kvId ? "" : text.subtitle);
    if (title !== item.title || subtitle !== item.subtitle) return;
  }
  return item;
}

export function sortKvItems(items: KvItem[]): KvItem[] {
  return [...items]
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      if (a.item.pinned !== b.item.pinned) return a.item.pinned ? -1 : 1;
      const ao = a.item.order ?? a.idx;
      const bo = b.item.order ?? b.idx;
      if (ao !== bo) return ao - bo;
      return b.item.updatedAt - a.item.updatedAt;
    })
    .map(({ item }) => item);
}

/** Reorders `items` by moving `fromId` to the position of `toId` and normalizes `order` indices. */
export function reorderKvItems(items: KvItem[], fromId: string, toId: string): KvItem[] {
  if (fromId === toId) return items;
  const list = sortKvItems(items);
  const fromIdx = list.findIndex((i) => i.id === fromId);
  const toIdx = list.findIndex((i) => i.id === toId);
  if (fromIdx < 0 || toIdx < 0) return items;
  const [moved] = list.splice(fromIdx, 1);
  if (!moved) return items;
  list.splice(toIdx, 0, moved);
  return list.map((item, index) => ({ ...item, order: index }));
}

/** Moves an item up (-1) or down (+1) in the sorted KV list and normalizes `order` indices. */
export function moveKvItem(items: KvItem[], id: string, delta: -1 | 1): KvItem[] {
  const list = sortKvItems(items);
  const idx = list.findIndex((i) => i.id === id);
  const target = idx + delta;
  if (idx < 0 || target < 0 || target >= list.length) return items;
  const [moved] = list.splice(idx, 1);
  if (!moved) return items;
  list.splice(target, 0, moved);
  return list.map((item, index) => ({ ...item, order: index }));
}

export function defaultKvItems(
  holdTexts: HoldTexts,
  holdImages?: Partial<Record<HoldSlideId, string>>,
): KvItem[] {
  const now = Date.now();
  const makeBuiltIn = (
    holdId: HoldSlideId,
    category: KvCategory,
    note: string,
    pinned: boolean,
    offset: number,
  ): KvItem => {
    const img = holdImages?.[holdId];
    const variant: KvVariant | null = img
      ? {
          id: `v-${holdId}`,
          label: "1920×1080 · 16:9",
          width: 1920,
          height: 1080,
          aspectLabel: "16:9",
          url: img,
        }
      : null;
    return {
      id: `builtin-${holdId}`,
      title: holdTexts[holdId].title,
      subtitle: holdTexts[holdId].subtitle,
      category,
      note,
      pinned,
      builtInHoldId: holdId,
      activeVariantId: variant?.id,
      variants: variant ? [variant] : [],
      updatedAt: now - offset,
    };
  };
  return [
    makeBuiltIn("wait", "hold", "ใช้พักหน้าจอก่อนเริ่มหรือระหว่างเบรก (คีย์ลัด 1)", true, 10),
    makeBuiltIn("title", "speaker", "ใช้ขึ้นชื่อวิทยากรหรือหัวข้อหลัก (คีย์ลัด 2)", true, 20),
    makeBuiltIn("technical", "intermission", "ใช้เมื่อมีเหตุขัดข้องทางเทคนิค (คีย์ลัด 3)", false, 30),
  ];
}

export function loadKvLibrary(
  roomId: string,
  holdTexts: HoldTexts,
  holdImages?: Partial<Record<HoldSlideId, string>>,
): KvItem[] {
  try {
    const raw = window.localStorage.getItem(kvStorageKey(roomId));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed as KvItem[];
    }
  } catch {
    /* ignore */
  }
  return defaultKvItems(holdTexts, holdImages);
}

export function saveKvLibrary(roomId: string, items: KvItem[]) {
  try {
    window.localStorage.setItem(kvStorageKey(roomId), JSON.stringify(items));
  } catch {
    /* ignore quota errors */
  }
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("อ่านไฟล์ภาพไม่สำเร็จ"));
    reader.readAsDataURL(file);
  });
}

export function measureImageUrl(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () =>
      resolve({ width: img.naturalWidth || 1920, height: img.naturalHeight || 1080 });
    img.onerror = () => resolve({ width: 1920, height: 1080 });
    img.src = url;
  });
}
