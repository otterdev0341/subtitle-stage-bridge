import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  beatLiveSession,
  endLiveSession,
  getRoomWallet,
  redeemUsageCode,
  startLiveSession,
  type RoomWallet,
} from "@/lib/time-wallet.functions";

export const HEARTBEAT_MS = 30_000;
const message = (e: unknown) =>
  (e instanceof Error && e.message) || "ทำรายการไม่สำเร็จ กรุณาลองใหม่";

/** The room's remaining translation time, refreshed on demand and by the live meter. */
export function useRoomWallet(roomId: string) {
  const read = useServerFn(getRoomWallet);
  const redeemFn = useServerFn(redeemUsageCode);
  const [wallet, setWallet] = useState<RoomWallet | null>(null);
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    try {
      const next = await read({ data: { roomId } });
      if (next) setWallet(next);
      setError("");
    } catch (e) {
      setError(message(e));
    }
  }, [read, roomId]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const redeem = useCallback(
    async (code: string) => {
      const next = await redeemFn({ data: { roomId, code } });
      if (next) setWallet(next);
      setError("");
      return next;
    },
    [redeemFn, roomId],
  );
  return { wallet, error, refresh, redeem, setWallet };
}

export type LiveMeter = {
  /** Opens a metered session; throws a user-facing message when the room has no time. */
  begin: () => Promise<void>;
  end: () => void;
  /** The open session, sent with every model call so the server can check it. */
  sessionId: () => string | undefined;
};

/**
 * Meters live translation for a room: one session per Go live, a heartbeat that bills
 * the elapsed time, and a stop callback when the server says the grace time is used up.
 * Without a room id it does nothing, so the translation dock still works in isolation.
 */
export function useLiveMeter(
  roomId: string | undefined,
  onExhausted: () => void,
  onWallet?: (wallet: RoomWallet) => void,
): LiveMeter {
  const startFn = useServerFn(startLiveSession);
  const beatFn = useServerFn(beatLiveSession);
  const endFn = useServerFn(endLiveSession);
  const session = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const callbacks = useRef({ onExhausted, onWallet });
  callbacks.current = { onExhausted, onWallet };

  const clear = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  };

  const end = useCallback(() => {
    clear();
    const id = session.current;
    session.current = null;
    if (!id) return;
    endFn({ data: { sessionId: id } }).then(
      (r) => r && callbacks.current.onWallet?.(r.wallet),
      () => undefined,
    );
  }, [endFn]);

  const begin = useCallback(async () => {
    if (!roomId) return;
    end();
    let started: Awaited<ReturnType<typeof startFn>>;
    try {
      started = await startFn({ data: { roomId } });
    } catch (e) {
      throw new Error(message(e));
    }
    if (!started) return;
    const id = started.sessionId;
    session.current = id;
    callbacks.current.onWallet?.(started.wallet);
    timer.current = setInterval(() => {
      beatFn({ data: { sessionId: id } }).then(
        (r) => {
          if (!r || session.current !== id) return;
          callbacks.current.onWallet?.(r.wallet);
          if (r.stop) {
            clear();
            session.current = null;
            callbacks.current.onExhausted();
          }
        },
        // A missed beat is billed by the next one, up to the server's cap.
        () => undefined,
      );
    }, HEARTBEAT_MS);
  }, [roomId, startFn, beatFn, end]);

  useEffect(() => end, [end]);
  // Stable identity: the dock's stop/start callbacks depend on it.
  return useMemo(
    () => ({ begin, end, sessionId: () => session.current ?? undefined }),
    [begin, end],
  );
}
