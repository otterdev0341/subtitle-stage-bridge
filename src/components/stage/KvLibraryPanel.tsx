import { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Eye,
  Flag,
  GripVertical,
  ImagePlus,
  Pin,
  Plus,
  Trash2,
  Tv,
  X,
} from "lucide-react";
import { KvTagEditor, KvTagFilter } from "./KvTags";
import { Button } from "@/components/ui/button";
import {
  KV_CATEGORY_LABELS,
  activeKvVariant,
  applyPrimaryAspectToItems,
  formatAspectLabel,
  measureImageUrl,
  matchesKvTag,
  normalizeKvTags,
  readFileAsDataUrl,
  reorderKvItems,
  resolutionBadge,
  sortKvItems,
  type KvCategory,
  type KvItem,
  type KvVariant,
} from "@/lib/kv-library";
import { HOLD_IMAGE_MAX_BYTES, HOLD_IMAGE_TYPES, type HoldSlideId } from "@/lib/stage-layout";

type Props = {
  items: KvItem[];
  tags: string[];
  tag: string;
  onTagChange: (tag: string) => void;
  onTagsChange: (id: string, tags: string[]) => void;
  activeHoldId?: string | null;
  primaryAspect?: string | null;
  uploading?: boolean;
  onChange: (next: KvItem[]) => void;
  onPrimaryAspectChange?: (aspect: string | null) => void;
  onGoLive: (item: KvItem, variant?: KvVariant) => void;
  onClearLive: () => void;
  onUploadFile?: (slide: HoldSlideId | "kv", file: File) => Promise<string | undefined>;
  onNotice?: (message: string) => void;
};

export function KvLibraryPanel({
  items,
  tags,
  tag,
  onTagChange,
  onTagsChange,
  activeHoldId,
  primaryAspect = null,
  uploading = false,
  onChange,
  onPrimaryAspectChange,
  onGoLive,
  onClearLive,
  onUploadFile,
  onNotice,
}: Props) {
  const [filter, setFilter] = useState<"all" | "pinned" | KvCategory>("all");
  const [adding, setAdding] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newSubtitle, setNewSubtitle] = useState("");
  const [newCategory, setNewCategory] = useState<KvCategory>("speaker");
  const [newNote, setNewNote] = useState("");
  const [newTags, setNewTags] = useState<string[]>([]);
  const [newFile, setNewFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  const sorted = sortKvItems(items).filter((item) => matchesKvTag(item, tag));
  const visibleItems = sorted.filter((item) => {
    if (filter === "all") return true;
    if (filter === "pinned") return item.pinned;
    return item.category === filter;
  });

  const previewItem = items.find((i) => i.id === previewId) ?? null;

  const buildVariantFromFile = async (
    file: File,
    builtInHoldId?: HoldSlideId,
  ): Promise<KvVariant | null> => {
    if (!HOLD_IMAGE_TYPES.includes(file.type) || file.size > HOLD_IMAGE_MAX_BYTES) {
      onNotice?.("รองรับภาพ PNG / JPEG / WebP ขนาดไม่เกิน 5 MB");
      return null;
    }
    const localDataUrl = await readFileAsDataUrl(file);
    const dims = await measureImageUrl(localDataUrl);
    let url = localDataUrl;
    if (onUploadFile) {
      const uploaded = await onUploadFile(builtInHoldId ?? "kv", file);
      if (uploaded) url = uploaded;
    }
    const aspectLabel = formatAspectLabel(dims.width, dims.height);
    return {
      id: crypto.randomUUID(),
      label: resolutionBadge({ width: dims.width, height: dims.height, aspectLabel }),
      width: dims.width,
      height: dims.height,
      aspectLabel,
      url,
      fileName: file.name,
    };
  };

  const addItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setBusy(true);
    try {
      const variants: KvVariant[] = [];
      if (newFile) {
        const v = await buildVariantFromFile(newFile);
        if (v) variants.push(v);
      }
      const created: KvItem = {
        id: crypto.randomUUID(),
        title: newTitle.trim(),
        subtitle: newSubtitle.trim(),
        category: newCategory,
        note: newNote.trim(),
        tags: newTags,
        pinned: false,
        order: items.length,
        activeVariantId: variants[0]?.id,
        variants,
        updatedAt: Date.now(),
      };
      onChange([created, ...items]);
      if (!matchesKvTag(created, tag)) onTagChange("");
      setFilter("all");
      setNewTags([]);
      setNewTitle("");
      setNewSubtitle("");
      setNewNote("");
      setNewFile(null);
      setAdding(false);
    } finally {
      setBusy(false);
    }
  };

  const updateItem = (id: string, patch: Partial<KvItem>) => {
    onChange(
      items.map((item) => (item.id === id ? { ...item, ...patch, updatedAt: Date.now() } : item)),
    );
  };

  const addResolutionVariant = async (item: KvItem, file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const variant = await buildVariantFromFile(file, item.builtInHoldId);
      if (!variant) return;
      const shouldPromotePrimary =
        item.variants.length === 0 ||
        !item.activeVariantId ||
        (primaryAspect !== null && variant.aspectLabel === primaryAspect);
      updateItem(item.id, {
        variants: [...item.variants, variant],
        activeVariantId: shouldPromotePrimary ? variant.id : item.activeVariantId,
      });
      onNotice?.(
        shouldPromotePrimary
          ? `เพิ่มความละเอียด ${variant.label} และตั้งเป็น Primary ให้ "${item.title}" แล้ว`
          : `เพิ่มความละเอียด ${variant.label} ให้ "${item.title}" แล้ว (คง Primary เดิมไว้)`,
      );
    } finally {
      setBusy(false);
    }
  };

  const flagPrimaryVariant = (item: KvItem, variant: KvVariant) => {
    updateItem(item.id, { activeVariantId: variant.id });
    onNotice?.(
      `ตั้งความละเอียด ${variant.aspectLabel} (${variant.width}×${variant.height}) เป็น Primary ของ "${item.title}" แล้ว`,
    );
  };

  const flagRoomPrimaryAspect = (aspect: string | null) => {
    onPrimaryAspectChange?.(aspect);
    if (!aspect) {
      onNotice?.("ยกเลิก Flag ความละเอียดหลักรวมของห้องแล้ว (ใช้ค่า Primary ของแต่ละ KV)");
      return;
    }
    const updated = applyPrimaryAspectToItems(items, aspect);
    const matchedCount = items.filter((item) =>
      item.variants.some((v) => v.aspectLabel === aspect),
    ).length;
    onChange(updated);
    onNotice?.(
      matchedCount > 0
        ? `ตั้ง Flag Primary เป็น ${aspect} ให้ ${matchedCount} รายการที่มีไฟล์นี้แล้ว`
        : `ตั้ง Flag Primary เป็น ${aspect} แล้ว (จะเลือกให้อัตโนมัติเมื่ออัปโหลดไฟล์ ${aspect})`,
    );
  };

  const availableAspects = Array.from(
    new Set(["16:9", "4:3", ...items.flatMap((i) => i.variants.map((v) => v.aspectLabel))]),
  );

  const removeVariant = (item: KvItem, variantId: string) => {
    const remaining = item.variants.filter((v) => v.id !== variantId);
    updateItem(item.id, {
      variants: remaining,
      activeVariantId: item.activeVariantId === variantId ? remaining[0]?.id : item.activeVariantId,
    });
  };

  const deleteItem = (id: string) => {
    onChange(items.filter((item) => item.id !== id));
    if (previewId === id) setPreviewId(null);
  };

  return (
    <section className="control-card kv-panel">
      <div className="control-section-heading">
        <div>
          <h2>KV · คลังภาพพักหน้าจอ &amp; รูป Speaker</h2>
          <p className="control-muted">
            ใส่แท็กใต้ชื่อ KV แล้วกด Enter หรือคั่นด้วยจุลภาค เช่น เช้า, บ่าย เพื่อกรองตอนเรียกจาก Dock
          </p>
        </div>
        <Button
          type="button"
          onClick={() => {
            if (!adding && !newTags.length && tag) setNewTags([tag]);
            setAdding((v) => !v);
          }}
        >
          <Plus size={16} /> {adding ? "ปิดฟอร์ม" : "เพิ่ม KV / รูป Speaker"}
        </Button>
      </div>

      <KvTagFilter tags={tags} value={tag} onChange={onTagChange} />
      <div className="kv-filter-row" role="group" aria-label="กรองรายการ KV">
        {(
          [
            ["all", `ทั้งหมด (${sorted.length})`],
            ["pinned", `ปักหมุด (${sorted.filter((i) => i.pinned).length})`],
            ["hold", KV_CATEGORY_LABELS.hold],
            ["speaker", KV_CATEGORY_LABELS.speaker],
            ["intermission", KV_CATEGORY_LABELS.intermission],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`kv-filter-pill${filter === key ? " is-active" : ""}`}
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
          >
            {label}
          </button>
        ))}
      </div>

      <div
        className="kv-primary-bar"
        role="group"
        aria-label="ตั้งค่าความละเอียดหลัก (Primary Resolution)"
      >
        <span className="kv-primary-bar-label">
          <Flag size={13} /> Flag ความละเอียดหลัก (Primary):
        </span>
        <div className="kv-primary-bar-pills">
          {availableAspects.map((aspect) => {
            const count = items.filter((item) =>
              item.variants.some((v) => v.aspectLabel === aspect),
            ).length;
            const isFlagged = primaryAspect === aspect;
            return (
              <button
                key={aspect}
                type="button"
                aria-pressed={isFlagged}
                className={`kv-primary-pill${isFlagged ? " is-active" : ""}`}
                onClick={() => flagRoomPrimaryAspect(isFlagged ? null : aspect)}
                title={`ตั้ง ${aspect} เป็นความละเอียดหลัก (Primary) สำหรับ KV ทั้งห้อง`}
              >
                <Flag size={11} />
                <span>{aspect}</span>
                {count > 0 && <small>({count})</small>}
                {isFlagged && <em className="kv-primary-tag">Primary</em>}
              </button>
            );
          })}
          {primaryAspect && (
            <button
              type="button"
              className="kv-primary-clear"
              onClick={() => flagRoomPrimaryAspect(null)}
            >
              ล้าง Flag
            </button>
          )}
        </div>
      </div>

      {adding && (
        <form className="kv-add-form" onSubmit={(e) => void addItem(e)}>
          <div className="kv-add-grid">
            <label>
              ชื่อ KV / ชื่อ Speaker *
              <input
                required
                maxLength={80}
                placeholder="เช่น Keynote · ดร.สมชาย ใจดี หรือ พักเบรก 15 นาที"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
              />
            </label>
            <label>
              หมวดหมู่
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as KvCategory)}
              >
                <option value="speaker">รูป Speaker</option>
                <option value="hold">ภาพพักหน้าจอ</option>
                <option value="intermission">สไลด์คั่น / อื่นๆ</option>
              </select>
            </label>
            <label>
              ข้อความรอง (กรณีไม่มีภาพ)
              <input
                maxLength={120}
                placeholder="เช่น หัวข้อบรรยาย หรือ ตำแหน่งวิทยากร"
                value={newSubtitle}
                onChange={(e) => setNewSubtitle(e.target.value)}
              />
            </label>
            <label>
              หมายเหตุสำหรับทีมคุมเวที
              <input
                maxLength={160}
                placeholder="เช่น เปิดก่อนช่วงบ่าย 13:30 · ใช้กับจอ LED 32:9"
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
              />
            </label>
          </div>
          <KvTagEditor label="KV ใหม่" tags={newTags} suggestions={tags} onChange={setNewTags} />
          <div className="kv-add-actions">
            <label className="control-file-button">
              <ImagePlus size={15} className="mr-1.5" />
              {newFile ? `ไฟล์: ${newFile.name}` : "อัปโหลดภาพความละเอียดแรก (ตรวจขนาดอัตโนมัติ)"}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => setNewFile(e.target.files?.[0] ?? null)}
              />
            </label>
            <Button type="submit" disabled={busy || uploading || !newTitle.trim()}>
              บันทึกรายการ KV
            </Button>
          </div>
        </form>
      )}

      <div className="kv-table-wrap">
        <table className="kv-table">
          <thead>
            <tr>
              <th scope="col" className="w-24">
                ลำดับ
              </th>
              <th scope="col" className="w-12">
                ปักหมุด
              </th>
              <th scope="col" className="w-36">
                ตัวอย่าง
              </th>
              <th scope="col">ชื่อ &amp; หมวดหมู่</th>
              <th scope="col">ความละเอียดภาพ (หลายขนาด)</th>
              <th scope="col">หมายเหตุ</th>
              <th scope="col" className="w-48">
                จัดการ
              </th>
            </tr>
          </thead>
          <tbody>
            {visibleItems.map((item, rowIndex) => {
              const active = activeKvVariant(item);
              const isLive = activeHoldId === item.id;
              const isDragOver = dragOverId === item.id && dragId !== item.id;
              return (
                <tr
                  key={item.id}
                  draggable
                  onDragStart={() => setDragId(item.id)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragOverId !== item.id) setDragOverId(item.id);
                  }}
                  onDragLeave={() => {
                    if (dragOverId === item.id) setDragOverId(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragId && dragId !== item.id) {
                      onChange(reorderKvItems(items, dragId, item.id));
                    }
                    setDragId(null);
                    setDragOverId(null);
                  }}
                  onDragEnd={() => {
                    setDragId(null);
                    setDragOverId(null);
                  }}
                  className={
                    `${isLive ? "is-live-row" : ""}${isDragOver ? " is-drag-over" : ""}`.trim() ||
                    undefined
                  }
                >
                  <td>
                    <div className="kv-order-cell">
                      <span className="kv-drag-handle" title="ลากเพื่อจัดลำดับ">
                        <GripVertical size={14} />
                      </span>
                      <span className="kv-order-num">#{rowIndex + 1}</span>
                      <div className="kv-order-arrows">
                        <button
                          type="button"
                          aria-label={`เลื่อน ${item.title} ขึ้น`}
                          disabled={rowIndex === 0}
                          onClick={() =>
                            onChange(reorderKvItems(items, item.id, visibleItems[rowIndex - 1]!.id))
                          }
                        >
                          <ArrowUp size={12} />
                        </button>
                        <button
                          type="button"
                          aria-label={`เลื่อน ${item.title} ลง`}
                          disabled={rowIndex === visibleItems.length - 1}
                          onClick={() =>
                            onChange(reorderKvItems(items, item.id, visibleItems[rowIndex + 1]!.id))
                          }
                        >
                          <ArrowDown size={12} />
                        </button>
                      </div>
                    </div>
                  </td>
                  <td>
                    <button
                      type="button"
                      aria-label={item.pinned ? `เลิกปักหมุด ${item.title}` : `ปักหมุด ${item.title}`}
                      aria-pressed={item.pinned}
                      className={`kv-pin-btn${item.pinned ? " is-pinned" : ""}`}
                      onClick={() => updateItem(item.id, { pinned: !item.pinned })}
                      title={item.pinned ? "ปักหมุดไว้บนแถบ Live แล้ว" : "ปักหมุดขึ้นแถบ Live"}
                    >
                      <Pin size={15} />
                    </button>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="kv-thumb"
                      onClick={() => setPreviewId(item.id)}
                      title="คลิกเพื่อดูตัวอย่างเต็ม"
                    >
                      {active ? (
                        <img src={active.url} alt={item.title} />
                      ) : (
                        <span className="kv-thumb-text">{item.title}</span>
                      )}
                      {active && <span className="kv-thumb-res">{active.aspectLabel}</span>}
                    </button>
                  </td>
                  <td>
                    <div className="kv-title-cell">
                      <input
                        className="kv-inline-input is-title"
                        aria-label={`ชื่อ ${item.title}`}
                        value={item.title}
                        maxLength={80}
                        onChange={(e) => updateItem(item.id, { title: e.target.value })}
                      />
                      <span className={`kv-cat-badge is-${item.category}`}>
                        {KV_CATEGORY_LABELS[item.category]}
                      </span>
                      <KvTagEditor
                        label={item.title}
                        tags={normalizeKvTags(item.tags)}
                        suggestions={tags}
                        onChange={(next) => onTagsChange(item.id, next)}
                      />
                      {isLive && <span className="kv-live-badge">● ON AIR</span>}
                    </div>
                  </td>
                  <td>
                    <div className="kv-res-list">
                      {item.variants.length === 0 && (
                        <span className="control-muted text-xs">ยังไม่มีไฟล์ภาพ (แสดงสไลด์ข้อความ)</span>
                      )}
                      {item.variants.map((v) => {
                        const isPrimary = active?.id === v.id;
                        return (
                          <span
                            key={v.id}
                            className={`kv-res-chip${isPrimary ? " is-active" : ""}`}
                          >
                            <button
                              type="button"
                              className="kv-res-select"
                              aria-pressed={isPrimary}
                              onClick={() => flagPrimaryVariant(item, v)}
                              title={
                                isPrimary
                                  ? `ความละเอียดหลัก (Primary): ${v.label}`
                                  : `คลิกเพื่อ Flag ${v.label} เป็น Primary`
                              }
                            >
                              <Flag size={10} className="kv-res-flag-icon" />
                              <span>{resolutionBadge(v)}</span>
                              {isPrimary && <em className="kv-primary-tag">Primary</em>}
                            </button>
                            <button
                              type="button"
                              className="kv-res-remove"
                              aria-label={`ลบความละเอียด ${v.label}`}
                              onClick={() => removeVariant(item, v.id)}
                            >
                              <X size={11} />
                            </button>
                          </span>
                        );
                      })}
                      <label className="kv-add-res-btn">
                        <ImagePlus size={12} /> + เพิ่มความละเอียด
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          disabled={busy || uploading}
                          onChange={(e) => {
                            void addResolutionVariant(item, e.target.files?.[0]);
                            e.target.value = "";
                          }}
                        />
                      </label>
                    </div>
                  </td>
                  <td>
                    <input
                      className="kv-inline-input"
                      aria-label={`หมายเหตุ ${item.title}`}
                      placeholder="เพิ่มหมายเหตุ…"
                      maxLength={160}
                      value={item.note}
                      onChange={(e) => updateItem(item.id, { note: e.target.value })}
                    />
                  </td>
                  <td>
                    <div className="kv-row-actions">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setPreviewId(item.id)}
                      >
                        <Eye size={14} /> Preview
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={isLive ? "destructive" : "default"}
                        onClick={() => (isLive ? onClearLive() : onGoLive(item, active))}
                      >
                        <Tv size={14} /> {isLive ? "ปิด" : "LIVE"}
                      </Button>
                      {!item.builtInHoldId && (
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          aria-label={`ลบ ${item.title}`}
                          onClick={() => deleteItem(item.id)}
                        >
                          <Trash2 size={14} />
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {visibleItems.length === 0 && (
              <tr>
                <td colSpan={7} className="kv-empty-cell">
                  {tag ? `ไม่พบ KV แท็ก “${tag}” ในหมวดนี้` : "ยังไม่มีรายการในหมวดนี้"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {previewItem && (
        <div
          className="kv-preview-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`ตัวอย่าง ${previewItem.title}`}
          onClick={() => setPreviewId(null)}
        >
          <div className="kv-preview-modal" onClick={(e) => e.stopPropagation()}>
            <div className="kv-preview-head">
              <div>
                <span className={`kv-cat-badge is-${previewItem.category}`}>
                  {KV_CATEGORY_LABELS[previewItem.category]}
                </span>
                <h3>{previewItem.title}</h3>
                {previewItem.note && <p className="control-muted text-sm">{previewItem.note}</p>}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="ปิดหน้าต่างตัวอย่าง"
                onClick={() => setPreviewId(null)}
              >
                <X size={18} />
              </Button>
            </div>

            {previewItem.variants.length > 0 && (
              <div className="kv-res-list mb-3">
                {previewItem.variants.map((v) => {
                  const isPrimary = activeKvVariant(previewItem)?.id === v.id;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      aria-pressed={isPrimary}
                      className={`kv-filter-pill inline-flex items-center gap-1.5${isPrimary ? " is-active" : ""}`}
                      onClick={() => flagPrimaryVariant(previewItem, v)}
                    >
                      <Flag size={11} />
                      <span>{resolutionBadge(v)}</span>
                      {isPrimary && <em className="kv-primary-tag">Primary</em>}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="kv-preview-stage">
              {activeKvVariant(previewItem) ? (
                <img src={activeKvVariant(previewItem)!.url} alt={previewItem.title} />
              ) : (
                <div className="kv-preview-fallback">
                  <strong>{previewItem.title}</strong>
                  <p>{previewItem.subtitle || "สไลด์ข้อความพักหน้าจอ"}</p>
                </div>
              )}
            </div>

            <div className="kv-preview-foot">
              <span className="control-muted text-xs">
                {activeKvVariant(previewItem)
                  ? `ความละเอียดที่เลือก: ${resolutionBadge(activeKvVariant(previewItem)!)}`
                  : "ยังไม่มีไฟล์ภาพ — แสดงเป็นสไลด์ข้อความ"}
              </span>
              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" onClick={() => setPreviewId(null)}>
                  ปิด
                </Button>
                <Button
                  type="button"
                  onClick={() => {
                    onGoLive(previewItem, activeKvVariant(previewItem));
                    setPreviewId(null);
                  }}
                >
                  <Tv size={15} /> ส่งขึ้นจอ LIVE ทันที
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
