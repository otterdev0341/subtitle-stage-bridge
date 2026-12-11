import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Clock, Coins } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatDuration } from "@/lib/time-wallet";
import type { RoomWallet } from "@/lib/time-wallet.functions";
import { RoomWalletPanel } from "./RoomWalletPanel";

const LOW_SECONDS = 10 * 60;

/**
 * Top bar item: the room's remaining translation minutes, and a credit button that opens the
 * top-up window (usage code, or the organization page for Enterprise time).
 */
export function WalletBadge({
  wallet,
  error,
  onRedeem,
}: {
  wallet: RoomWallet | null;
  error: string;
  onRedeem: (code: string) => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const seconds = wallet?.seconds ?? 0;
  const state = !wallet ? "loading" : seconds <= 0 ? "empty" : seconds < LOW_SECONDS ? "low" : "ok";
  return (
    <>
      <span className={`wallet-badge is-${state}`} role="status" aria-label="เวลาแปลคงเหลือ">
        <Clock size={14} aria-hidden />
        {wallet
          ? seconds < 0
            ? `ผ่อนผัน ${formatDuration(-seconds)}`
            : `เหลือ ${formatDuration(seconds)}`
          : "…"}
      </span>
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="wallet-credit"
        aria-label="เติมเวลา"
        title="เติมเวลา"
        onClick={() => setOpen(true)}
      >
        <Coins size={16} />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>เติมเวลาแปลของห้องนี้</DialogTitle>
            <DialogDescription>
              ใส่โค้ดใช้งานที่ได้จาก co-working space หรือผู้ดูแลองค์กร เวลาจะเพิ่มให้ห้องนี้ทันที
            </DialogDescription>
          </DialogHeader>
          <RoomWalletPanel wallet={wallet} error={error} onRedeem={onRedeem} />
          <p className="wallet-org-note">
            เป็นองค์กรที่ซื้อแพ็กชั่วโมงไว้?{" "}
            <Link to="/org" search={{}} onClick={() => setOpen(false)}>
              จัดสรรเวลาให้ห้องจากหน้าองค์กร
            </Link>
          </p>
        </DialogContent>
      </Dialog>
    </>
  );
}
