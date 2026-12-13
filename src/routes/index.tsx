import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowUpRight,
  Crop,
  Languages,
  Layers,
  MonitorUp,
  Presentation,
  RadioTower,
  ShieldCheck,
  Sparkles,
  ZoomIn,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { AccountMenu } from "@/components/AccountMenu";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Live Relay — รวมจอ แชร์สไลด์ และซับแปลสดบนเวทีเดียว" },
      {
        name: "description",
        content:
          "แชร์พรีเซนเทชัน ครอปเฉพาะกรอบที่ต้องการ ซูมจัดเวทีแบบ OBS-lite พร้อมซับแปลสดแบบ Typewriter ลื่นไหล",
      },
      { property: "og:title", content: "Live Relay — รวมจอและแปลสดบนเวทีเดียว" },
      { property: "og:description", content: "แชร์จอ จัดเวที และขึ้นซับแปลสดจากห้องควบคุมเดียว" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Home,
});

const HIGHLIGHTS = [
  {
    icon: Languages,
    title: "ซับแปลสดแบบ Typewriter",
    text: "คำแปลไหลขึ้นทีละคำอย่างนุ่มนวล ไม่กระตุกหรือกระพริบทั้งกล่อง รองรับ 2 ภาษาและพจนานุกรมคำศัพท์เฉพาะ",
  },
  {
    icon: Crop,
    title: "เพื่อนครอปส่งเฉพาะกรอบที่ต้องการ",
    text: "ส่งลิงก์ให้เพื่อนลากครอปแค่ตารางหรือหน้าต่างสไลด์จากจอใหญ่ ภาพนอกกรอบไม่หลุดออกจากเครื่องเพื่อน",
  },
  {
    icon: ZoomIn,
    title: "ซูมและจัดเวทีแบบ OBS-lite",
    text: "ยืดขยาย ซูมเข้า-ออกบนตารางที่เพื่อนส่งมา และสลับโหมดออกจอทันที (Auto-Live) ได้ในคลิกเดียว",
  },
];

const STEPS = [
  { icon: RadioTower, title: "สร้างห้อง", text: "เปิดห้องจากบัญชีเดียว จำเลย์เอาต์ เทมเพลต และคำศัพท์เฉพาะให้อัตโนมัติ" },
  { icon: MonitorUp, title: "ส่งลิงก์แชร์จอ", text: "ส่งลิงก์ Deck 1–7 ให้เพื่อน เลือกจอแล้วลากครอปเฉพาะตารางหรือสไลด์" },
  { icon: Layers, title: "จัดเฟรมและซูม", text: "ลากย้าย ยืดขยาย ซูมเข้า-ออก หรือใช้ปุ่มจัดวางด่วนแบบ OBS-lite" },
  { icon: Presentation, title: "แปลสดขึ้นโปรเจกเตอร์", text: "เปิดไมค์แปลสด ซับ Typewriter ขึ้นบนจอ Presenter เต็มจอทันที" },
];

/** Liquid-glass miniature of the live stage: cropped data table + PiP + zoom pill + typewriter caption. */
function StageMock() {
  return (
    <div className="relay-stage-mock" aria-hidden="true">
      <div className="relay-stage-mock-screen">
        <span className="relay-stage-mock-zoom">Zoom 140%</span>
        <div className="relay-stage-mock-layer relay-stage-mock-a">
          <div className="flex items-center justify-between text-[10px] font-bold tracking-wider text-emerald-200/90">
            <span>DECK 1 · CROPPED TABLE</span>
            <span className="rounded-full bg-emerald-400/20 px-2 py-0.5 text-[9px] text-emerald-200">
              15fps HD
            </span>
          </div>
          <div className="relay-stage-mock-table">
            <div className="relay-stage-mock-row is-head">
              <span>ไตรมาส</span>
              <span>รายได้รวม</span>
              <span>เติบโต</span>
            </div>
            <div className="relay-stage-mock-row">
              <span>Q3 2026</span>
              <span>฿42.8M</span>
              <span className="text-emerald-300">+18.4%</span>
            </div>
            <div className="relay-stage-mock-row">
              <span>Q4 2026</span>
              <span>฿56.2M</span>
              <span className="text-rose-200">+31.3%</span>
            </div>
          </div>
        </div>
        <div className="relay-stage-mock-layer relay-stage-mock-b">
          <span className="rounded-full bg-rose-200/20 px-2 py-0.5 text-[9px] tracking-wider text-rose-100">
            DECK 2
          </span>
          <span>PiP Frame</span>
        </div>
        <div className="relay-stage-mock-caption">
          <span className="relay-stage-mock-live" />
          <span>
            Our fourth-quarter revenue grew 31.3% year over year
            <span className="relay-mock-caret" />
          </span>
        </div>
      </div>
      <div className="relay-stage-mock-bar">
        <span>
          <span className="relay-stage-mock-dot is-live" /> PROGRAM · AUTO-LIVE
        </span>
        <span className="text-rose-200/80">TYPEWRITER SUBTITLE · P2P</span>
      </div>
    </div>
  );
}

function Home() {
  return (
    <main className="relay-home">
      <section className="relay-hero">
        <div className="mx-auto max-w-6xl px-5 sm:px-10">
          <header className="relay-hero-nav flex items-center justify-between gap-4">
            <Link to="/" className="relay-brand relay-brand-inverse" aria-label="Live Relay">
              <span className="relay-brand-mark">
                <RadioTower size={18} strokeWidth={2.2} />
              </span>
              <span>
                live<span className="relay-brand-light">{" relay"}</span>
              </span>
            </Link>
            <div className="flex items-center gap-3">
              <a
                href="#how-it-works"
                className="hidden text-xs font-semibold text-emerald-50/80 transition hover:text-rose-200 sm:inline"
              >
                วิธีใช้งาน
              </a>
              <AccountMenu inverse />
            </div>
          </header>

          <div className="relay-hero-grid grid items-center gap-12 pb-16 pt-12 lg:grid-cols-[1.05fr_.95fr] md:pb-24 md:pt-16">
            <div>
              <p className="relay-hero-kicker">
                <span className="relay-hero-kicker-dot" /> LIVE STAGE &amp; TRANSLATION
              </p>
              <h1 className="relay-display-title">
                แชร์หลายจอ.
                <br />
                <em>ซับสดเวทีเดียว.</em>
              </h1>
              <p className="relay-hero-sub">
                ให้เพื่อนครอปเฉพาะตารางหรือสไลด์ส่งเข้าห้อง ซูมและจัดวางเฟรมแบบ OBS ที่ใช้ง่ายกว่า
                พร้อมซับแปลสดแบบ Typewriter ที่ไหลลื่นขึ้นจอโปรเจกเตอร์ทันที
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Button asChild className="relay-primary-button relay-primary-button-lg">
                  <Link to="/rooms">
                    ไปที่ห้องของฉัน <ArrowUpRight size={17} />
                  </Link>
                </Button>
                <Button asChild variant="outline" className="relay-glass-cta">
                  <Link to="/auth">เข้าสู่ระบบ / สร้างบัญชี</Link>
                </Button>
              </div>
              <div className="relay-hero-pills">
                <span className="relay-hero-pill">
                  <ShieldCheck size={14} className="text-emerald-300" /> ภาพส่งตรง P2P ไม่เก็บไฟล์
                </span>
                <span className="relay-hero-pill">
                  <Sparkles size={14} className="text-rose-200" /> ซับแปลสดอัตโนมัติแบบ Typewriter
                </span>
              </div>
            </div>
            <StageMock />
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 pt-14 sm:px-10" aria-label="จุดเด่นหลัก">
        <p className="relay-steps-kicker">ออกแบบเพื่องานพรีเซนต์และเวทีสด</p>
        <div className="relay-bento-grid">
          {HIGHLIGHTS.map(({ icon: Icon, title, text }) => (
            <article key={title} className="relay-glass-card">
              <span className="relay-glass-icon">
                <Icon size={20} />
              </span>
              <h3>{title}</h3>
              <p>{text}</p>
            </article>
          ))}
        </div>
      </section>

      <section id="how-it-works" className="mx-auto max-w-6xl px-5 py-14 sm:px-10" aria-label="ขั้นตอน">
        <p className="relay-steps-kicker">เริ่มใน 4 ขั้นตอน</p>
        <div className="relay-steps">
          {STEPS.map(({ icon: Icon, title, text }, i) => (
            <div key={title} className="relay-step-card">
              <div className="flex items-center justify-between">
                <span className="relay-setup-number">0{i + 1}</span>
                <Icon size={19} />
              </div>
              <h3>{title}</h3>
              <p>{text}</p>
            </div>
          ))}
        </div>
      </section>

      <footer className="relay-home-footer mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-8 sm:px-10">
        <span>LIVE RELAY · LIVE STAGE &amp; REALTIME SUBTITLES</span>
        <span>ภาพส่งตรงระหว่างอุปกรณ์ · ไม่บันทึกหน้าจอ</span>
      </footer>
    </main>
  );
}
