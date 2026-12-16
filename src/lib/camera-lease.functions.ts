import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isSourceId, type SourceId } from "./sources";
import { signCameraLease } from "./camera-lease";

export const getCameraLease = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      roomId: z.string().uuid(),
      deck: z.custom<SourceId>(isSourceId),
      challenge: z.string().uuid(),
      delay: z.union([z.literal(0), z.literal(1), z.literal(3), z.literal(5)]),
    }),
  )
  .handler(async ({ data, context }) => {
    const secret = process.env["CAMERA_RELAY_SECRET"];
    if (!secret || secret.length < 32) throw new Error("ยังไม่ได้ตั้งค่าเซิร์ฟเวอร์กล้อง");
    const { data: rows, error } = await context.supabase.rpc("get_room_access", {
      _room_id: data.roomId,
    });
    const room = rows?.[0];
    if (error || !room?.is_open || !room.is_owner || !room.signaling_key)
      throw new Error("ไม่สามารถเปิดกล้องในห้องนี้ได้");
    return signCameraLease(
      secret,
      data.challenge,
      data.roomId,
      room.signaling_key,
      data.deck,
      data.delay,
      Date.now(),
    );
  });
