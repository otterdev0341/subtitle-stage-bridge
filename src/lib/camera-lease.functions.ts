import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isSourceId, type SourceId } from "./sources";
import { sameSecret } from "./room-pin";
import { cameraPinProof, signCameraLease, type CameraAdmission } from "./camera-lease";

export const getCameraLease = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      roomId: z.string().uuid(),
      deck: z.custom<SourceId>(isSourceId),
      challenge: z.string().uuid(),
      attempt: z
        .object({ nonce: z.string().uuid(), proof: z.string().regex(/^[0-9a-f]{64}$/) })
        .optional(),
      delay: z.union([z.literal(0), z.literal(1), z.literal(3), z.literal(5)]),
    }),
  )
  .handler(async ({ data, context }) => {
    const secret = process.env["CAMERA_RELAY_SECRET"];
    if (!secret || secret.length < 32) throw new Error("ยังไม่ได้ตั้งค่าเซิร์ฟเวอร์กล้อง");
    const { data: room, error } = await context.supabase
      .from("rooms")
      .select("id, is_open, require_login, signaling_key")
      .eq("id", data.roomId)
      .eq("owner_id", context.userId)
      .maybeSingle();
    if (error || !room?.is_open || !room.signaling_key) throw new Error("ไม่สามารถเปิดกล้องในห้องนี้ได้");
    if (room.require_login) return { error: "PIN_DISABLED" } as const;
    let admission: CameraAdmission | undefined;
    if (data.attempt) {
      const { nonce, proof } = data.attempt;
      const { checkRoomPin } = await import("./room-pin-check.server");
      const result = await checkRoomPin(
        room,
        async (expected) =>
          sameSecret(proof, await cameraPinProof(secret, data.challenge, nonce, expected)),
        Date.now(),
      );
      admission = { nonce, result };
    }
    return signCameraLease(
      secret,
      data.challenge,
      data.roomId,
      room.signaling_key,
      data.deck,
      data.delay,
      Date.now(),
      admission,
    );
  });
