import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Building2, Copy, Download, Link2, Plus, Ticket, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { formatDuration } from "@/lib/time-wallet";
import { generateUsageCodes } from "@/lib/time-wallet.functions";
import { isOrgAdmin, toCsv } from "@/lib/org-wallet";
import {
  allocateToRoom,
  assignRoomToOrg,
  createOrgInvite,
  createOrganization,
  getOrgOverview,
  listOrgMembers,
  reclaimFromRoom,
  saveDepartment,
  updateOrgMember,
} from "@/lib/org.functions";

type Org = { id: string; name: string; kind: string; role: string; departmentId: string | null };
type Overview = NonNullable<Awaited<ReturnType<typeof getOrgOverview>>>;

const errorText = (e: unknown) => (e instanceof Error && e.message) || "ทำรายการไม่สำเร็จ";
const minutes = (s: number) => Math.round(s / 60).toLocaleString("th-TH");
const KIND_LABEL: Record<string, string> = {
  purchase: "ซื้อเวลา",
  allocate: "จัดสรร",
  reclaim: "ดึงคืน",
  code_redeem: "เติมโค้ด",
  usage: "ใช้งาน",
  grace_debt: "ผ่อนผัน",
  adjust: "ปรับยอด",
};

function Card({ title, icon, children }: { title: string; icon?: ReactNode; children: ReactNode }) {
  return (
    <section className="org-card">
      <h2>
        {icon}
        {title}
      </h2>
      {children}
    </section>
  );
}

export function CreateOrgForm({ onCreated }: { onCreated: (id: string) => void }) {
  const create = useServerFn(createOrganization);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"enterprise" | "coworking">("enterprise");
  const mutation = useMutation({
    mutationFn: () => create({ data: { name, kind } }),
    onSuccess: (r) => r && onCreated(r.id),
    onError: (e) => toast.error(errorText(e)),
  });
  return (
    <Card title="สร้างองค์กร" icon={<Building2 size={18} />}>
      <p className="org-muted">
        องค์กรเริ่มต้นโดยไม่มีเวลา เมื่อซื้อแพ็กชั่วโมงแล้วจึงจัดสรรให้ห้องหรือสร้างโค้ดได้
      </p>
      <form
        className="org-inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          mutation.mutate();
        }}
      >
        <Input
          aria-label="ชื่อองค์กร"
          placeholder="ชื่อองค์กร"
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
        />
        <select
          aria-label="ประเภทองค์กร"
          value={kind}
          onChange={(e) => setKind(e.target.value as typeof kind)}
        >
          <option value="enterprise">Enterprise (บริษัท/หน่วยงาน)</option>
          <option value="coworking">Co-working space (แจกโค้ดให้ลูกค้า)</option>
        </select>
        <Button type="submit" disabled={name.trim().length < 2 || mutation.isPending}>
          <Plus size={16} /> สร้าง
        </Button>
      </form>
    </Card>
  );
}

export function OrgDashboard({ org }: { org: Org }) {
  const read = useServerFn(getOrgOverview);
  const overview = useQuery({
    queryKey: ["org-overview", org.id],
    queryFn: () => read({ data: { orgId: org.id } }),
  });
  if (overview.isPending) return <p className="org-muted">กำลังโหลด…</p>;
  if (overview.isError || !overview.data)
    return (
      <p className="control-error">
        {errorText(overview.error)}{" "}
        <Button variant="outline" size="sm" onClick={() => void overview.refetch()}>
          ลองอีกครั้ง
        </Button>
      </p>
    );
  const data = overview.data;
  const admin = isOrgAdmin(data.role);
  return (
    <div className="org-grid">
      {admin && data.balance && <WalletCard balance={data.balance} kind={data.org.kind} />}
      <DepartmentsCard orgId={org.id} data={data} admin={admin} />
      <RoomsCard orgId={org.id} data={data} admin={admin} />
      {admin && <CodesCard orgId={org.id} />}
      {admin && <MembersCard orgId={org.id} departments={data.departments} />}
      {admin && <LedgerCard data={data} />}
    </div>
  );
}

function WalletCard({
  balance,
  kind,
}: {
  balance: NonNullable<Overview["balance"]>;
  kind: string;
}) {
  return (
    <Card title="เวลาคงเหลือขององค์กร">
      <p className="org-big">{formatDuration(Math.max(0, balance.seconds))}</p>
      <p className="org-muted">
        {kind === "coworking"
          ? "ใช้สร้างโค้ดใช้งานให้ลูกค้า หรือจัดสรรให้ห้องขององค์กรโดยตรง"
          : "จัดสรรให้ห้องของแต่ละแผนก และดึงคืนได้เมื่อไม่ใช้"}
        {" · "}ติดต่อผู้ให้บริการเพื่อซื้อแพ็กชั่วโมงเพิ่ม
      </p>
    </Card>
  );
}

function DepartmentsCard({
  orgId,
  data,
  admin,
}: {
  orgId: string;
  data: Overview;
  admin: boolean;
}) {
  const save = useServerFn(saveDepartment);
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [quota, setQuota] = useState("");
  const mutation = useMutation({
    mutationFn: (v: { departmentId?: string; name: string; quota: string }) =>
      save({
        data: {
          orgId,
          departmentId: v.departmentId,
          name: v.name,
          monthlyQuotaMinutes: v.quota.trim() ? Math.max(1, Math.round(Number(v.quota))) : null,
        },
      }),
    onSuccess: () => {
      setName("");
      setQuota("");
      void qc.invalidateQueries({ queryKey: ["org-overview", orgId] });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const rows = data.departments.filter(
    (d) => admin || d.id === data.myDepartmentId || (d.id === null && !data.myDepartmentId),
  );
  const exportCsv = () => {
    const csv = toCsv([
      [
        "แผนก",
        "สมาชิก",
        "โควตา (นาที/เดือน)",
        `ใช้ ${data.months.current} (นาที)`,
        `ใช้ ${data.months.previous} (นาที)`,
      ],
      ...data.departments.map((d) => [
        d.name,
        d.members,
        d.quotaSeconds == null ? "" : Math.round(d.quotaSeconds / 60),
        Math.round(d.usedSeconds / 60),
        Math.round(d.lastMonthSeconds / 60),
      ]),
    ]);
    const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `usage-${data.months.current}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Card title="การใช้งานรายแผนก">
      <div className="org-table-scroll">
        <table className="org-table">
          <thead>
            <tr>
              <th scope="col">แผนก</th>
              <th scope="col">สมาชิก</th>
              <th scope="col">เดือนนี้</th>
              <th scope="col">เดือนก่อน</th>
              <th scope="col">โควตา/เดือน</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((d) => (
              <DepartmentRow
                key={d.id ?? "none"}
                dept={d}
                editable={admin && d.id !== null}
                onSave={(next) => mutation.mutate({ departmentId: d.id!, ...next })}
              />
            ))}
          </tbody>
        </table>
      </div>
      {admin && (
        <>
          <form
            className="org-inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) mutation.mutate({ name, quota });
            }}
          >
            <Input
              aria-label="ชื่อแผนกใหม่"
              placeholder="ชื่อแผนกใหม่"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Input
              aria-label="โควตานาทีต่อเดือน"
              placeholder="โควตา นาที/เดือน (ไม่บังคับ)"
              inputMode="numeric"
              value={quota}
              onChange={(e) => setQuota(e.target.value.replace(/\D/g, ""))}
            />
            <Button type="submit" variant="outline" disabled={!name.trim() || mutation.isPending}>
              <Plus size={16} /> เพิ่มแผนก
            </Button>
          </form>
          <Button variant="ghost" size="sm" onClick={exportCsv}>
            <Download size={14} /> ดาวน์โหลดรายงาน CSV
          </Button>
        </>
      )}
    </Card>
  );
}

function DepartmentRow({
  dept,
  editable,
  onSave,
}: {
  dept: Overview["departments"][number];
  editable: boolean;
  onSave: (v: { name: string; quota: string }) => void;
}) {
  const [quota, setQuota] = useState(
    dept.quotaSeconds == null ? "" : String(Math.round(dept.quotaSeconds / 60)),
  );
  const pct = dept.quotaSeconds
    ? Math.min(100, Math.round((dept.usedSeconds / dept.quotaSeconds) * 100))
    : null;
  return (
    <tr>
      <th scope="row">{dept.name}</th>
      <td>{dept.members}</td>
      <td>
        {minutes(dept.usedSeconds)} นาที
        {pct != null && (
          <span className={`org-meter${pct >= 100 ? " is-full" : pct >= 80 ? " is-high" : ""}`}>
            <span style={{ width: `${pct}%` }} />
          </span>
        )}
      </td>
      <td>{minutes(dept.lastMonthSeconds)} นาที</td>
      <td>
        {editable ? (
          <form
            className="org-inline-form is-compact"
            onSubmit={(e) => {
              e.preventDefault();
              onSave({ name: dept.name, quota });
            }}
          >
            <Input
              aria-label={`โควตาของ ${dept.name}`}
              inputMode="numeric"
              placeholder="ไม่จำกัด"
              value={quota}
              onChange={(e) => setQuota(e.target.value.replace(/\D/g, ""))}
            />
            <Button type="submit" size="sm" variant="outline">
              บันทึก
            </Button>
          </form>
        ) : dept.quotaSeconds == null ? (
          "ไม่จำกัด"
        ) : (
          `${minutes(dept.quotaSeconds)} นาที`
        )}
      </td>
    </tr>
  );
}

function RoomsCard({ orgId, data, admin }: { orgId: string; data: Overview; admin: boolean }) {
  const qc = useQueryClient();
  const assign = useServerFn(assignRoomToOrg);
  const allocate = useServerFn(allocateToRoom);
  const reclaim = useServerFn(reclaimFromRoom);
  const refresh = () => void qc.invalidateQueries({ queryKey: ["org-overview", orgId] });
  const myRooms = useQuery({
    queryKey: ["my-rooms-for-org"],
    queryFn: async () => {
      const { data: rows, error } = await supabase
        .from("rooms")
        .select("id, name, org_id")
        .order("name");
      if (error) throw error;
      return rows ?? [];
    },
  });
  const outside = (myRooms.data ?? []).filter((r) => r.org_id !== orgId);
  const [pick, setPick] = useState("");
  const run = useMutation({
    mutationFn: (job: () => Promise<unknown>) => job(),
    onSuccess: () => {
      refresh();
      void qc.invalidateQueries({ queryKey: ["my-rooms-for-org"] });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const deptName = (id: string | null) =>
    data.departments.find((d) => d.id === id)?.name ?? "ไม่ระบุแผนก";
  return (
    <Card title={admin ? "ห้องขององค์กร" : "ห้องของฉันในองค์กร"}>
      {data.rooms.length === 0 ? (
        <p className="org-muted">ยังไม่มีห้องในองค์กร</p>
      ) : (
        <div className="org-table-scroll">
          <table className="org-table">
            <thead>
              <tr>
                <th scope="col">ห้อง</th>
                <th scope="col">แผนก</th>
                <th scope="col">เวลาคงเหลือ</th>
                {admin && <th scope="col">จัดสรรเวลา (นาที)</th>}
              </tr>
            </thead>
            <tbody>
              {data.rooms.map((room) => (
                <tr key={room.id}>
                  <th scope="row">{room.name}</th>
                  <td>
                    {admin ? (
                      <select
                        aria-label={`แผนกของ ${room.name}`}
                        value={room.departmentId ?? ""}
                        onChange={(e) =>
                          run.mutate(() =>
                            assign({
                              data: {
                                orgId,
                                roomId: room.id,
                                departmentId: e.target.value || null,
                              },
                            }),
                          )
                        }
                      >
                        <option value="">ไม่ระบุแผนก</option>
                        {data.departments
                          .filter((d) => d.id)
                          .map((d) => (
                            <option key={d.id} value={d.id!}>
                              {d.name}
                            </option>
                          ))}
                      </select>
                    ) : (
                      deptName(room.departmentId)
                    )}
                  </td>
                  <td>{formatDuration(room.seconds)}</td>
                  {admin && (
                    <td>
                      <AllocateForm
                        roomName={room.name}
                        busy={run.isPending}
                        onAllocate={(m) =>
                          run.mutate(() =>
                            allocate({
                              data: { orgId, roomId: room.id, minutes: m, validDays: null },
                            }),
                          )
                        }
                        onReclaim={(m) =>
                          run.mutate(() =>
                            reclaim({ data: { orgId, roomId: room.id, minutes: m } }),
                          )
                        }
                      />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {outside.length > 0 && (
        <form
          className="org-inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (pick)
              run.mutate(() =>
                assign({ data: { orgId, roomId: pick, departmentId: data.myDepartmentId } }),
              );
          }}
        >
          <select
            aria-label="ห้องของฉันที่จะเพิ่ม"
            value={pick}
            onChange={(e) => setPick(e.target.value)}
          >
            <option value="">เลือกห้องของฉัน…</option>
            {outside.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
          <Button type="submit" variant="outline" disabled={!pick || run.isPending}>
            <Plus size={16} /> เพิ่มเข้าองค์กร
          </Button>
        </form>
      )}
    </Card>
  );
}

function AllocateForm({
  roomName,
  busy,
  onAllocate,
  onReclaim,
}: {
  roomName: string;
  busy: boolean;
  onAllocate: (minutes: number) => void;
  onReclaim: (minutes: number) => void;
}) {
  const [value, setValue] = useState("");
  const n = Number(value);
  const ok = Number.isInteger(n) && n > 0;
  return (
    <div className="org-inline-form is-compact">
      <Input
        aria-label={`จำนวนนาทีสำหรับ ${roomName}`}
        inputMode="numeric"
        placeholder="60"
        value={value}
        onChange={(e) => setValue(e.target.value.replace(/\D/g, ""))}
      />
      <Button size="sm" disabled={!ok || busy} onClick={() => onAllocate(n)}>
        เติม
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={!ok || busy}
        onClick={() => onReclaim(n)}
        title="ดึงเวลาที่ไม่ได้ใช้คืนองค์กร"
      >
        <Undo2 size={14} /> ดึงคืน
      </Button>
    </div>
  );
}

function CodesCard({ orgId }: { orgId: string }) {
  const generate = useServerFn(generateUsageCodes);
  const qc = useQueryClient();
  const [count, setCount] = useState("5");
  const [mins, setMins] = useState("60");
  const [days, setDays] = useState("7");
  const [codes, setCodes] = useState<string[]>([]);
  const mutation = useMutation({
    mutationFn: () =>
      generate({
        data: { orgId, count: Number(count), minutes: Number(mins), validDays: Number(days) },
      }),
    onSuccess: (r) => {
      if (r) setCodes(r.codes);
      void qc.invalidateQueries({ queryKey: ["org-overview", orgId] });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    mutation.mutate();
  };
  const copyAll = async () => {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      toast.success("คัดลอกโค้ดแล้ว");
    } catch {
      toast.error("คัดลอกไม่สำเร็จ กรุณาเลือกข้อความแล้วคัดลอกเอง");
    }
  };
  return (
    <Card title="สร้างโค้ดใช้งาน" icon={<Ticket size={18} />}>
      <p className="org-muted">
        เวลาของโค้ดหักจากเวลาขององค์กรทันที โค้ดหนึ่งตัวใช้กับห้องเดียว
        และนับวันหมดอายุตั้งแต่วันที่เติม
      </p>
      <form className="org-inline-form" onSubmit={submit}>
        <label>
          จำนวน
          <Input
            inputMode="numeric"
            value={count}
            onChange={(e) => setCount(e.target.value.replace(/\D/g, ""))}
          />
        </label>
        <label>
          นาที/โค้ด
          <Input
            inputMode="numeric"
            value={mins}
            onChange={(e) => setMins(e.target.value.replace(/\D/g, ""))}
          />
        </label>
        <label>
          ใช้ได้ (วัน)
          <Input
            inputMode="numeric"
            value={days}
            onChange={(e) => setDays(e.target.value.replace(/\D/g, ""))}
          />
        </label>
        <Button
          type="submit"
          disabled={mutation.isPending || !Number(count) || !Number(mins) || !Number(days)}
        >
          สร้างโค้ด
        </Button>
      </form>
      {codes.length > 0 && (
        <div className="org-codes">
          <p>เก็บโค้ดเหล่านี้ไว้ตอนนี้ ระบบจะไม่แสดงซ้ำ</p>
          <pre>{codes.join("\n")}</pre>
          <Button variant="outline" size="sm" onClick={() => void copyAll()}>
            <Copy size={14} /> คัดลอกทั้งหมด
          </Button>
        </div>
      )}
    </Card>
  );
}

function MembersCard({
  orgId,
  departments,
}: {
  orgId: string;
  departments: Overview["departments"];
}) {
  const list = useServerFn(listOrgMembers);
  const update = useServerFn(updateOrgMember);
  const invite = useServerFn(createOrgInvite);
  const qc = useQueryClient();
  const members = useQuery({
    queryKey: ["org-members", orgId],
    queryFn: () => list({ data: { orgId } }),
  });
  const [role, setRole] = useState<"member" | "admin">("member");
  const [dept, setDept] = useState("");
  const [link, setLink] = useState("");
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["org-members", orgId] });
    void qc.invalidateQueries({ queryKey: ["org-overview", orgId] });
  };
  const change = useMutation({
    mutationFn: (v: Parameters<typeof update>[0]["data"]) => update({ data: v }),
    onSuccess: refresh,
    onError: (e) => toast.error(errorText(e)),
  });
  const makeLink = useMutation({
    mutationFn: () => invite({ data: { orgId, role, departmentId: dept || null } }),
    onSuccess: async (r) => {
      if (!r) return;
      const url = new URL("/org-join", window.location.origin);
      url.searchParams.set("token", r.token);
      setLink(url.href);
      try {
        await navigator.clipboard.writeText(url.href);
        toast.success("คัดลอกลิงก์เชิญแล้ว (ใช้ได้ 7 วัน)");
      } catch {
        // The link stays on screen to copy by hand.
      }
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const named = departments.filter((d) => d.id);
  return (
    <Card title="สมาชิก" icon={<Link2 size={18} />}>
      <form
        className="org-inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          makeLink.mutate();
        }}
      >
        <select
          aria-label="บทบาทของผู้ถูกเชิญ"
          value={role}
          onChange={(e) => setRole(e.target.value as typeof role)}
        >
          <option value="member">สมาชิก</option>
          <option value="admin">ผู้ดูแล</option>
        </select>
        <select
          aria-label="แผนกของผู้ถูกเชิญ"
          value={dept}
          onChange={(e) => setDept(e.target.value)}
        >
          <option value="">ไม่ระบุแผนก</option>
          {named.map((d) => (
            <option key={d.id} value={d.id!}>
              {d.name}
            </option>
          ))}
        </select>
        <Button type="submit" variant="outline" disabled={makeLink.isPending}>
          สร้างลิงก์เชิญ
        </Button>
      </form>
      {link && (
        <Input readOnly value={link} aria-label="ลิงก์เชิญ" onFocus={(e) => e.target.select()} />
      )}
      {members.data && (
        <div className="org-table-scroll">
          <table className="org-table">
            <thead>
              <tr>
                <th scope="col">สมาชิก</th>
                <th scope="col">บทบาท</th>
                <th scope="col">แผนก</th>
                <th scope="col" />
              </tr>
            </thead>
            <tbody>
              {members.data.map((m) => (
                <tr key={m.userId}>
                  <th scope="row">{m.label}</th>
                  <td>
                    <select
                      aria-label={`บทบาทของ ${m.label}`}
                      value={m.role}
                      onChange={(e) =>
                        change.mutate({
                          orgId,
                          userId: m.userId,
                          role: e.target.value as "owner" | "admin" | "member",
                        })
                      }
                    >
                      <option value="owner">เจ้าของ</option>
                      <option value="admin">ผู้ดูแล</option>
                      <option value="member">สมาชิก</option>
                    </select>
                  </td>
                  <td>
                    <select
                      aria-label={`แผนกของ ${m.label}`}
                      value={m.departmentId ?? ""}
                      onChange={(e) =>
                        change.mutate({
                          orgId,
                          userId: m.userId,
                          departmentId: e.target.value || null,
                        })
                      }
                    >
                      <option value="">ไม่ระบุแผนก</option>
                      {named.map((d) => (
                        <option key={d.id} value={d.id!}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    {m.label !== "คุณ" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => change.mutate({ orgId, userId: m.userId, remove: true })}
                      >
                        นำออก
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function LedgerCard({ data }: { data: Overview }) {
  const roomName = (id: string | null) =>
    data.rooms.find((r) => r.id === id)?.name ?? (id ? "ห้องอื่น" : "องค์กร");
  if (!data.ledger.length) return null;
  return (
    <Card title="รายการล่าสุด">
      <div className="org-table-scroll">
        <table className="org-table">
          <thead>
            <tr>
              <th scope="col">เวลา</th>
              <th scope="col">รายการ</th>
              <th scope="col">ที่</th>
              <th scope="col">นาที</th>
            </tr>
          </thead>
          <tbody>
            {data.ledger.map((row) => (
              <tr key={row.id}>
                <td>
                  {new Date(row.created_at).toLocaleString("th-TH", {
                    dateStyle: "short",
                    timeStyle: "short",
                  })}
                </td>
                <td>{KIND_LABEL[row.kind] ?? row.kind}</td>
                <td>{roomName(row.room_id)}</td>
                <td className={row.delta_seconds < 0 ? "org-neg" : "org-pos"}>
                  {row.delta_seconds > 0 ? "+" : ""}
                  {(row.delta_seconds / 60).toFixed(1)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

export type { Org };
