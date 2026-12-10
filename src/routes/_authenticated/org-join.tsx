import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { acceptOrgInvite } from "@/lib/org.functions";

export const Route = createFileRoute("/_authenticated/org-join")({
  validateSearch: (search: Record<string, unknown>): { token: string } => ({
    token: typeof search["token"] === "string" ? search["token"] : "",
  }),
  head: () => ({
    meta: [{ title: "เข้าร่วมองค์กร — Live Relay" }, { name: "robots", content: "noindex" }],
  }),
  component: AcceptInvite,
});

function AcceptInvite() {
  const { token } = Route.useSearch();
  const accept = useServerFn(acceptOrgInvite);
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    accept({ data: { token } }).then(
      (r) => r && void navigate({ to: "/org", search: { org: r.orgId }, replace: true }),
      (e: unknown) =>
        setError(e instanceof Error && e.message ? e.message : "เข้าร่วมองค์กรไม่สำเร็จ"),
    );
  }, [accept, navigate, token]);
  return (
    <main className="room-unavailable">
      {error ? (
        <>
          <h1>เข้าร่วมองค์กรไม่สำเร็จ</h1>
          <p>{error}</p>
          <Button asChild variant="outline">
            <Link to="/rooms">ห้องของฉัน</Link>
          </Button>
        </>
      ) : (
        <>
          <LoaderCircle className="relay-spin" />
          <p>กำลังเข้าร่วมองค์กร…</p>
        </>
      )}
    </main>
  );
}
