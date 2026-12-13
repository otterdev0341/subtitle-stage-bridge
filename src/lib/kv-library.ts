import type { HoldSlideId, HoldTexts } from "./stage-layout";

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
  pinned: boolean;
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

export function kvStorageKey(roomId: string) {
  return `relay-kv-library-${roomId}`;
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

export function sortKvItems(items: KvItem[]): KvItem[] {
  return [...items].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt - a.updatedAt;
  });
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
    img.onload = () => resolve({ width: img.naturalWidth || 1920, height: img.naturalHeight || 1080 });
    img.onerror = () => resolve({ width: 1920, height: 1080 });
    img.src = url;
  });
}
