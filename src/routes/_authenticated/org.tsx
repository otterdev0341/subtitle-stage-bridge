import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { RadioTower } from "lucide-react";
import "@/control-room.css";
import { AccountMenu } from "@/components/AccountMenu";
import { Button } from "@/components/ui/button";
import { CreateOrgForm, OrgDashboard } from "@/components/org/OrgDashboard";
import { listMyOrgs } from "@/lib/org.functions";

export const Route = createFileRoute("/_authenticated/org")({
  validateSearch: (search: Record<string, unknown>): { org?: string } =>
    typeof search["org"] === "string" ? { org: search["org"] } : {},
  head: () => ({
    meta: [
      { title: "องค์กร — Live Relay" },
      { name: "description", content: "จัดการสมาชิก แผนก และเวลาใช้งานแปลสดขององค์กร" },
      { property: "og:title", content: "องค์กร — Live Relay" },
      { property: "og:description", content: "จัดการสมาชิก แผนก และเวลาใช้งานแปลสดขององค์กร" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: OrgPage,
});

function OrgPage() {
  const { org: selected } = Route.useSearch();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const list = useServerFn(listMyOrgs);
  const orgs = useQuery({ queryKey: ["my-orgs"], queryFn: () => list() });
  const current = orgs.data?.find((o) => o.id === selected) ?? orgs.data?.[0];
  const pick = (id: string) => void navigate({ to: "/org", search: { org: id } });

  return (
    <main className="relay-home min-h-screen px-5 py-6 sm:px-10 sm:py-9">
      <div className="mx-auto max-w-6xl">
        <header className="flex items-center justify-between gap-3">
          <Link to="/" className="relay-brand">
            <span className="relay-brand-mark">
              <RadioTower size={18} />
            </span>
            <span>
              live<span className="relay-brand-light">{" relay"}</span>
            </span>
          </Link>
          <div className="flex items-center gap-2">
            <Button asChild variant="ghost">
              <Link to="/rooms">ห้องของฉัน</Link>
            </Button>
            <AccountMenu />
          </div>
        </header>
        <section className="org-page">
          <div className="org-heading">
            <div>
              <span className="rooms-eyebrow">ORGANIZATION</span>
              <h1>{current?.name ?? "องค์กร"}</h1>
            </div>
            {orgs.data && orgs.data.length > 1 && (
              <select
                aria-label="เลือกองค์กร"
                value={current?.id}
                onChange={(e) => pick(e.target.value)}
              >
                {orgs.data.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          {orgs.isPending ? (
            <p className="org-muted">กำลังโหลด…</p>
          ) : orgs.isError ? (
            <p className="control-error">โหลดองค์กรไม่สำเร็จ</p>
          ) : current ? (
            <OrgDashboard key={current.id} org={current} />
          ) : null}
          {!orgs.isPending && (
            <details className="org-create" open={!orgs.data?.length}>
              <summary>สร้างองค์กรใหม่</summary>
              <CreateOrgForm
                onCreated={(id) => {
                  void qc.invalidateQueries({ queryKey: ["my-orgs"] });
                  pick(id);
                }}
              />
            </details>
          )}
        </section>
      </div>
    </main>
  );
}
