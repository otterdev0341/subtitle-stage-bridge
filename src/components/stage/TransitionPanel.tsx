import { useEffect, useState, type CSSProperties } from "react";
import { Check, Play, Repeat, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TRANSITIONS, type TransitionKind } from "@/lib/stage-layout";

const SPEED_OPTIONS = [
  { ms: 200, label: "เร็วมาก (200ms)" },
  { ms: 300, label: "เร็ว (300ms)" },
  { ms: 450, label: "มาตรฐาน (450ms)" },
  { ms: 700, label: "นุ่มนวล (700ms)" },
  { ms: 1000, label: "ช้า (1000ms)" },
] as const;

type Props = {
  value: TransitionKind;
  durationMs: number;
  onChange: (next: TransitionKind) => void;
  onDurationChange: (ms: number) => void;
};

export function TransitionPanel({ value, durationMs, onChange, onDurationChange }: Props) {
  const [slideIndex, setSlideIndex] = useState(0);
  const [playKey, setPlayKey] = useState(0);
  const [autoLoop, setAutoLoop] = useState(true);

  const selected = TRANSITIONS.find((t) => t.id === value) ?? TRANSITIONS[1]!;

  const replay = () => {
    setSlideIndex((i) => (i === 0 ? 1 : 0));
    setPlayKey((k) => k + 1);
  };

  useEffect(() => {
    if (!autoLoop) return;
    const interval = window.setInterval(() => {
      setSlideIndex((i) => (i === 0 ? 1 : 0));
      setPlayKey((k) => k + 1);
    }, Math.max(1900, durationMs + 1450));
    return () => window.clearInterval(interval);
  }, [autoLoop, durationMs, value]);

  const pick = (id: TransitionKind) => {
    onChange(id);
    setSlideIndex((i) => (i === 0 ? 1 : 0));
    setPlayKey((k) => k + 1);
  };

  const previewStyle = { "--tr-ms": `${durationMs}ms` } as CSSProperties;

  return (
    <section className="control-card tr-panel">
      <div className="control-section-heading">
        <div>
          <h2>Transition · แอนิเมชันเปลี่ยนสไลด์ ({TRANSITIONS.length} รูปแบบ)</h2>
          <p className="control-muted">
            เลือกเอฟเฟกต์เวลาเปลี่ยนสไลด์ พักจอ หรือส่ง KV ขึ้นเวที พร้อมดูตัวอย่างจริงและคำอธิบายแต่ละแบบ
          </p>
        </div>
        <div className="tr-speed-controls">
          <div className="tr-speed-group" role="group" aria-label="ความเร็วแอนิเมชัน">
            {SPEED_OPTIONS.map((opt) => (
              <button
                key={opt.ms}
                type="button"
                className={`kv-filter-pill${durationMs === opt.ms ? " is-active" : ""}`}
                onClick={() => {
                  onDurationChange(opt.ms);
                  replay();
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <label className="tr-speed-slider">
            <span>ปรับละเอียด: {durationMs} ms</span>
            <input
              type="range"
              min={150}
              max={1200}
              step={50}
              value={durationMs}
              onChange={(e) => {
                onDurationChange(Number(e.target.value));
              }}
            />
          </label>
        </div>
      </div>

      {/* Live Interactive Preview Stage */}
      <div className="tr-preview-shell">
        <div className="tr-preview-stage" style={previewStyle}>
          {/* Underlying previous slide */}
          <div className={`tr-mock-slide ${slideIndex === 0 ? "is-b" : "is-a"}`}>
            <span className="tr-mock-pill">
              {slideIndex === 0 ? "KV · SPEAKER CARD" : "DECK 1 · PRESENTATION"}
            </span>
            <strong>{slideIndex === 0 ? "Keynote · ดร.สมชาย ใจดี" : "Q4 Performance Overview"}</strong>
            <small>
              {slideIndex === 0 ? "Next-Gen Live Translation Stage" : "รายได้รวมเติบโต +31.3% เทียบปีก่อน"}
            </small>
          </div>
          {/* Incoming animated slide */}
          <div
            key={`${value}-${playKey}`}
            className={`tr-mock-slide is-incoming relay-hold-anim relay-hold-anim-${value} ${
              slideIndex === 0 ? "is-a" : "is-b"
            }`}
          >
            <span className="tr-mock-pill">
              {slideIndex === 0 ? "DECK 1 · PRESENTATION" : "KV · SPEAKER CARD"}
            </span>
            <strong>{slideIndex === 0 ? "Q4 Performance Overview" : "Keynote · ดร.สมชาย ใจดี"}</strong>
            <small>
              {slideIndex === 0 ? "รายได้รวมเติบโต +31.3% เทียบปีก่อน" : "Next-Gen Live Translation Stage"}
            </small>
          </div>
        </div>

        <div className="tr-preview-info">
          <span className="tr-active-badge">
            <Sparkles size={13} /> กำลังใช้งาน · {selected.name}
          </span>
          <h3>
            {selected.name} · <span>{selected.label}</span>
          </h3>
          <p className="tr-desc">{selected.description}</p>
          <p className="tr-usecase">{selected.useCase}</p>
          <div className="tr-preview-controls">
            <Button type="button" onClick={replay}>
              <Play size={15} /> เล่นตัวอย่างสลับสไลด์
            </Button>
            <Button
              type="button"
              variant={autoLoop ? "secondary" : "outline"}
              aria-pressed={autoLoop}
              onClick={() => setAutoLoop((v) => !v)}
            >
              <Repeat size={15} /> {autoLoop ? "วนตัวอย่างอัตโนมัติ: เปิด" : "วนตัวอย่างอัตโนมัติ: ปิด"}
            </Button>
          </div>
        </div>
      </div>

      {/* 10 Transition Cards */}
      <div className="tr-grid" role="radiogroup" aria-label="เลือกแอนิเมชันเปลี่ยนสไลด์">
        {TRANSITIONS.map((item, idx) => {
          const isSelected = item.id === value;
          return (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              className={`tr-card${isSelected ? " is-selected" : ""}`}
              onClick={() => pick(item.id)}
            >
              <div className="tr-card-top">
                <span className="tr-card-num">{String(idx + 1).padStart(2, "0")}</span>
                <div className="tr-card-mini" aria-hidden="true">
                  <span className={`tr-mini-bar tr-mini-${item.id}`} />
                </div>
                {isSelected && (
                  <span className="tr-card-check">
                    <Check size={13} /> ใช้งานอยู่
                  </span>
                )}
              </div>
              <strong>
                {item.name} <small>{item.label}</small>
              </strong>
              <p>{item.description}</p>
            </button>
          );
        })}
      </div>
    </section>
  );
}
