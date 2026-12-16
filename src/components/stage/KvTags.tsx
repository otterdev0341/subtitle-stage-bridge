import { useId, useState } from "react";
import { Tag, X } from "lucide-react";
import { normalizeKvTags } from "@/lib/kv-library";

export function KvTagFilter({
  tags,
  value,
  onChange,
}: {
  tags: string[];
  value: string;
  onChange: (value: string) => void;
}) {
  if (!tags.length) return null;
  return (
    <div className="kv-tag-filter" role="group" aria-label="กรอง KV ตามแท็ก">
      <Tag size={14} aria-hidden="true" />
      {["", ...tags].map((tag) => (
        <button
          key={tag}
          type="button"
          aria-pressed={tag === value}
          className={`kv-filter-pill${tag === value ? " is-active" : ""}`}
          onClick={() => onChange(tag)}
        >
          {tag || "ทุกแท็ก"}
        </button>
      ))}
    </div>
  );
}

export function KvTagEditor({
  label,
  tags,
  suggestions,
  onChange,
}: {
  label: string;
  tags: string[];
  suggestions: string[];
  onChange: (next: string[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const listId = useId();
  const save = (raw: string) => {
    const next = normalizeKvTags([...tags, ...raw.split(/[,，\n]/)]);
    if (next.length !== tags.length) onChange(next);
    setDraft("");
  };
  return (
    <div className="kv-tag-editor">
      {tags.map((tag) => (
        <button
          key={tag}
          type="button"
          aria-label={`ลบแท็ก ${tag} จาก ${label}`}
          onClick={() => onChange(tags.filter((t) => t !== tag))}
        >
          {tag} <X size={12} aria-hidden="true" />
        </button>
      ))}
      <input
        className="kv-inline-input"
        aria-label={`แท็ก ${label}`}
        list={listId}
        placeholder={tags.length ? "+ เพิ่มแท็ก" : "+ แท็ก เช่น เช้า, บ่าย"}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={(e) => save(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" || e.key === "," || e.key === "，") {
            e.preventDefault();
            save(e.currentTarget.value);
          } else if (e.key === "Escape") setDraft("");
        }}
      />
      <datalist id={listId}>
        {suggestions
          .filter((s) => !tags.includes(s))
          .map((tag) => (
            <option key={tag} value={tag} />
          ))}
      </datalist>
    </div>
  );
}
