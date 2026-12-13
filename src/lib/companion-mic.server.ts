import { z } from "zod";
import {
  afterFailure,
  deriveRoomPin,
  isLocked,
  normalizePin,
  sameSecret,
  signGuestGrant,
} from "./room-pin";

const BODY_SCHEMA = z.object({
  roomId: z.string().uuid(),
  pin: z.string().min(1).max(20),
  deviceName: z.string().trim().min(1).max(80).optional(),
  channelIndex: z.number().int().min(0).max(31).optional(),
});

const ICE_SERVERS = [{ urls: "stun:stun.l.google.com:19302" }];

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get("origin") ?? "*";
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type, x-companion-version",
    "access-control-max-age": "86400",
    "content-type": "application/json; charset=utf-8",
    vary: "origin",
  };
}

function json(request: Request, status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders(request) });
}

function readEnv(env: Record<string, unknown> | undefined, key: string): string {
  const fromWorker = env?.[key];
  if (typeof fromWorker === "string" && fromWorker) return fromWorker;
  if (typeof process !== "undefined" && process.env?.[key]) return process.env[key]!;
  return "";
}

function pinSecret(env?: Record<string, unknown>): string | null {
  return (
    readEnv(env, "ROOM_PIN_SECRET") ||
    readEnv(env, "SUPABASE_SERVICE_ROLE_KEY") ||
    null
  );
}

/**
 * Lovable-safe HTTP endpoint for the standalone Rust/Tauri audio companion app.
 * Reuses the exact room PIN + rate-limit rules from room-guest.functions.ts and returns
 * the Supabase Realtime signaling channel details needed to join `useMicListener` as a remote mic.
 */
export async function handleCompanionMicSession(
  request: Request,
  workerEnv?: unknown,
): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(request) });
  }
  if (request.method !== "POST") {
    return json(request, 405, { ok: false, code: "METHOD_NOT_ALLOWED", error: "Use POST" });
  }

  let parsedBody: z.infer<typeof BODY_SCHEMA>;
  try {
    const raw = await request.json();
    const res = BODY_SCHEMA.safeParse(raw);
    if (!res.success) {
      return json(request, 400, {
        ok: false,
        code: "INVALID_REQUEST",
        error: "กรุณาระบุ roomId (UUID) และ pin ให้ถูกต้อง",
      });
    }
    parsedBody = res.data;
  } catch {
    return json(request, 400, {
      ok: false,
      code: "INVALID_JSON",
      error: "รูปแบบข้อมูล JSON ไม่ถูกต้อง",
    });
  }

  const env =
    workerEnv && typeof workerEnv === "object" ? (workerEnv as Record<string, unknown>) : undefined;
  const secretKey = pinSecret(env);
  const supabaseUrl =
    (import.meta.env?.["VITE_SUPABASE_URL"] as string | undefined) ||
    readEnv(env, "VITE_SUPABASE_URL") ||
    readEnv(env, "SUPABASE_URL");
  const supabaseAnonKey =
    (import.meta.env?.["VITE_SUPABASE_PUBLISHABLE_KEY"] as string | undefined) ||
    readEnv(env, "VITE_SUPABASE_PUBLISHABLE_KEY") ||
    readEnv(env, "SUPABASE_PUBLISHABLE_KEY") ||
    readEnv(env, "SUPABASE_ANON_KEY");
  if (!secretKey || !supabaseUrl || !supabaseAnonKey) {
    console.error("companion mic-session missing env", {
      hasSecret: !!secretKey,
      hasUrl: !!supabaseUrl,
      hasKey: !!supabaseAnonKey,
    });
    return json(request, 500, {
      ok: false,
      code: "SERVER_MISCONFIGURED",
      error: "เซิร์ฟเวอร์ยังไม่ได้ตั้งค่าการเชื่อมต่อห้อง",
    });
  }

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: room, error: roomErr } = await supabaseAdmin
    .from("rooms")
    .select("id, name, is_open, require_login, signaling_key")
    .eq("id", parsedBody.roomId)
    .maybeSingle();

  if (roomErr) {
    console.error("companion mic-session room read", roomErr);
    return json(request, 500, { ok: false, code: "INTERNAL_ERROR", error: "ตรวจข้อมูลห้องไม่สำเร็จ" });
  }
  if (!room) {
    return json(request, 404, { ok: false, code: "ROOM_NOT_FOUND", error: "ไม่พบห้องนี้" });
  }
  if (!room.is_open) {
    return json(request, 403, {
      ok: false,
      code: "ROOM_CLOSED",
      error: "ห้องนี้ปิดอยู่ กรุณารอเจ้าของห้องเปิดห้อง",
    });
  }
  if (room.require_login) {
    return json(request, 403, {
      ok: false,
      code: "LOGIN_REQUIRED",
      error: "ห้องนี้ปิดการเข้าด้วย PIN กรุณาเปิดอนุญาต PIN ในห้องควบคุมก่อน",
    });
  }

  const now = Date.now();
  const { data: secretRow } = await supabaseAdmin
    .from("room_secrets")
    .select("failed_attempts, locked_until")
    .eq("room_id", room.id)
    .maybeSingle();

  if (isLocked(secretRow?.locked_until, now)) {
    return json(request, 429, {
      ok: false,
      code: "PIN_LOCKED",
      error: "ใส่ PIN ผิดหลายครั้ง กรุณารอ 5 นาทีแล้วลองใหม่",
      lockedUntil: secretRow?.locked_until ?? null,
    });
  }

  const expectedPin = await deriveRoomPin(secretKey, room.id, room.signaling_key);
  if (!sameSecret(normalizePin(parsedBody.pin), expectedPin)) {
    const next = afterFailure(secretRow?.failed_attempts ?? 0, now);
    await supabaseAdmin.from("room_secrets").upsert({ room_id: room.id, ...next });
    if (next.locked_until) {
      await supabaseAdmin
        .from("audit_log")
        .insert({ room_id: room.id, action: "room.pin_locked", detail: { source: "companion" } });
    }
    return json(request, next.locked_until ? 429 : 401, {
      ok: false,
      code: next.locked_until ? "PIN_LOCKED" : "WRONG_PIN",
      error: next.locked_until
        ? "ใส่ PIN ผิดหลายครั้ง กรุณารอ 5 นาทีแล้วลองใหม่"
        : "PIN ไม่ถูกต้อง",
    });
  }

  if (secretRow?.failed_attempts) {
    await supabaseAdmin
      .from("room_secrets")
      .update({ failed_attempts: 0, locked_until: null })
      .eq("room_id", room.id);
  }

  const grant = await signGuestGrant(secretKey, room.id, room.signaling_key, now);
  const wsBase = supabaseUrl.replace(/^http/, "ws").replace(/\/+$/, "");
  const channelTopic = `room-mic-${room.signaling_key}`;

  return json(request, 200, {
    ok: true,
    roomId: room.id,
    roomName: room.name,
    grant,
    signalingKey: room.signaling_key,
    channel: channelTopic,
    phoenixTopic: `realtime:${channelTopic}`,
    supabaseUrl,
    supabaseAnonKey,
    realtimeWsUrl: `${wsBase}/realtime/v1/websocket?apikey=${encodeURIComponent(supabaseAnonKey)}&vsn=1.0.0`,
    iceServers: ICE_SERVERS,
    audioSpec: {
      codec: "opus",
      sampleRate: 48000,
      channels: 1,
      frameDurationMs: 20,
    },
    heartbeatMs: 25000,
    announceMs: 4000,
    staleTimeoutMs: 15000,
  });
}
