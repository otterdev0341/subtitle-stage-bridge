import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { HOLD_IMG_KEY, HOLD_KEY, TEMPLATE_KEY, loadTemplates, type StageTemplate } from "@/lib/stage-layout";
import { kvPrimaryAspectKey, kvStorageKey, type KvItem } from "@/lib/kv-library";

export type RoomState = {
  holdTexts?: unknown;
  holdImages?: unknown;
  quickSlots?: unknown;
  program?: unknown;
  kvItems?: unknown;
  primaryKvAspect?: string | null | undefined;
  transition?: unknown;
  transitionMs?: number | undefined;
};
export type TranslationSettings = { source: string; target: string; glossary: string };
export const DEFAULT_TRANSLATION: TranslationSettings = { source: "th", target: "en", glossary: "" };

const slotsKey = (roomId: string) => `relay-slots-${roomId}`;
const programKey = (roomId: string) => `relay-program-${roomId}`;
export const transitionKey = (roomId: string) => `relay-transition-${roomId}`;
const MIGRATED = "relay-templates-migrated";

function safeSetLocal(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore storage quota errors so cloud sync never aborts */
  }
}

/**
 * Mirrors the signed-in owner's saved room + templates into the browser storage
 * keys the Control Room already reads, then saves changes back (debounced + immediate for KV).
 * Also refreshes KV changes from other devices on the same account.
 */
export function useRoomSync(roomId: string) {
  const [ready, setReady] = useState(false);
  const [owned, setOwned] = useState(false);
  const [roomName, setRoomName] = useState("");
  const [translation, setTranslation] = useState<TranslationSettings>(DEFAULT_TRANSLATION);
  const [remoteKvItems, setRemoteKvItems] = useState<KvItem[] | null>(null);
  const [remotePrimaryKvAspect, setRemotePrimaryKvAspect] = useState<string | null>(null);
  const [kvSyncVersion, setKvSyncVersion] = useState(0);
  const userRef = useRef<string | null>(null);
  const latestStateRef = useRef<RoomState>({});
  const lastLocalKvWriteAt = useRef(0);
  const timer = useRef<number | undefined>(undefined);

  const applyRemoteState = useCallback(
    (state: RoomState, isInitial: boolean) => {
      latestStateRef.current = { ...latestStateRef.current, ...state };
      if (state.holdTexts) safeSetLocal(HOLD_KEY, JSON.stringify(state.holdTexts));
      if (state.holdImages) safeSetLocal(HOLD_IMG_KEY, JSON.stringify(state.holdImages));
      if (state.quickSlots) safeSetLocal(slotsKey(roomId), JSON.stringify(state.quickSlots));
      if (Array.isArray(state.kvItems) && state.kvItems.length > 0) {
        const items = state.kvItems as KvItem[];
        safeSetLocal(kvStorageKey(roomId), JSON.stringify(items));
        setRemoteKvItems(items);
        if (!isInitial) setKvSyncVersion((v) => v + 1);
      }
      if (typeof state.primaryKvAspect === "string" || state.primaryKvAspect === null) {
        if (state.primaryKvAspect) safeSetLocal(kvPrimaryAspectKey(roomId), state.primaryKvAspect);
        else {
          try {
            localStorage.removeItem(kvPrimaryAspectKey(roomId));
          } catch {
            /* ignore */
          }
        }
        setRemotePrimaryKvAspect(state.primaryKvAspect ?? null);
      }
      if (state.transition || state.transitionMs) {
        safeSetLocal(
          transitionKey(roomId),
          JSON.stringify({ transition: state.transition, transitionMs: state.transitionMs }),
        );
      }
      if (isInitial && state.program && !sessionStorage.getItem(programKey(roomId))) {
        try {
          sessionStorage.setItem(programKey(roomId), JSON.stringify(state.program));
        } catch {
          /* ignore */
        }
      }
    },
    [roomId],
  );

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const { data: auth } = await supabase.auth.getUser();
        const uid = auth.user?.id ?? null;
        userRef.current = uid;
        if (!uid) return;
        let { data: room } = await supabase.from("rooms").select("*").eq("id", roomId).maybeSingle();
        if (!room) {
          // Claim a room link that nobody owns yet (fails silently if someone else owns it).
          const { data: created } = await supabase
            .from("rooms")
            .insert({ id: roomId, owner_id: uid, name: `ห้อง ${roomId.slice(0, 8)}` })
            .select("*")
            .maybeSingle();
          room = created;
        }
        if (room && alive) {
          setOwned(true);
          setRoomName(room.name);
          applyRemoteState((room.state ?? {}) as RoomState, true);
          setTranslation({ ...DEFAULT_TRANSLATION, ...((room.translation ?? {}) as Partial<TranslationSettings>) });
        }
        // Templates: upload local-only ones once, then use the account copy.
        const local = loadTemplates(localStorage);
        if (!localStorage.getItem(MIGRATED) && local.length) {
          await supabase.from("stage_templates").upsert(
            local.map((t) => ({ id: t.id, owner_id: uid, name: t.name, layout: t.layout as unknown as NonNullable<Json> })),
          );
        }
        safeSetLocal(MIGRATED, "1");
        const { data: tpl } = await supabase.from("stage_templates").select("id, name, layout").order("created_at");
        if (tpl) safeSetLocal(TEMPLATE_KEY, JSON.stringify(tpl));
      } catch {
        /* offline: keep local copies */
      } finally {
        if (alive) setReady(true);
      }
    })();
    return () => {
      alive = false;
      window.clearTimeout(timer.current);
    };
  }, [roomId, applyRemoteState]);

  // Pull fresh KV state from another device when this tab regains focus or receives a DB update.
  useEffect(() => {
    if (!owned) return;
    let alive = true;
    const pullLatest = async () => {
      if (Date.now() - lastLocalKvWriteAt.current < 2500) return;
      try {
        const { data: room } = await supabase.from("rooms").select("state").eq("id", roomId).maybeSingle();
        if (alive && room?.state) {
          applyRemoteState(room.state as RoomState, false);
        }
      } catch {
        /* ignore transient fetch errors */
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") void pullLatest();
    };
    window.addEventListener("focus", pullLatest);
    document.addEventListener("visibilitychange", onVisibility);

    const channel = supabase
      .channel(`room-sync-${roomId}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "rooms", filter: `id=eq.${roomId}` },
        (payload) => {
          if (!alive || Date.now() - lastLocalKvWriteAt.current < 2500) return;
          const nextState = (payload.new as { state?: RoomState } | null)?.state;
          if (nextState) applyRemoteState(nextState, false);
        },
      )
      .subscribe();

    return () => {
      alive = false;
      window.removeEventListener("focus", pullLatest);
      document.removeEventListener("visibilitychange", onVisibility);
      void supabase.removeChannel(channel);
    };
  }, [owned, roomId, applyRemoteState]);

  const saveState = useCallback(
    (state: RoomState) => {
      if (!owned) return;
      const merged: RoomState = {
        ...latestStateRef.current,
        ...state,
        // Never overwrite non-empty cloud KV items with an empty array during initialization.
        ...(Array.isArray(state.kvItems) && state.kvItems.length === 0 && Array.isArray(latestStateRef.current.kvItems) && latestStateRef.current.kvItems.length > 0
          ? { kvItems: latestStateRef.current.kvItems }
          : {}),
      };
      latestStateRef.current = merged;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        void supabase
          .from("rooms")
          .update({ state: latestStateRef.current as NonNullable<Json>, updated_at: new Date().toISOString() })
          .eq("id", roomId);
      }, 1200);
    },
    [owned, roomId],
  );

  /** Immediately persists KV library & Primary resolution flag to the account so other devices see it right away. */
  const saveKvNow = useCallback(
    async (kvItems: KvItem[], primaryKvAspect?: string | null) => {
      if (!owned) return false;
      lastLocalKvWriteAt.current = Date.now();
      const merged: RoomState = {
        ...latestStateRef.current,
        kvItems,
        ...(primaryKvAspect !== undefined ? { primaryKvAspect } : {}),
      };
      latestStateRef.current = merged;
      window.clearTimeout(timer.current);
      const { error } = await supabase
        .from("rooms")
        .update({ state: merged as NonNullable<Json>, updated_at: new Date().toISOString() })
        .eq("id", roomId);
      if (error) {
        console.error("Failed to sync KV library to account:", error.message);
        return false;
      }
      return true;
    },
    [owned, roomId],
  );

  const saveTranslation = useCallback(
    (next: TranslationSettings) => {
      setTranslation(next);
      if (owned) void supabase.from("rooms").update({ translation: next as unknown as NonNullable<Json> }).eq("id", roomId);
    },
    [owned, roomId],
  );
  const syncTemplates = useCallback(async (list: StageTemplate[]) => {
    const uid = userRef.current;
    if (!uid) return;
    const ids = list.map((t) => t.id);
    if (ids.length)
      await supabase.from("stage_templates").upsert(
        list.map((t) => ({ id: t.id, owner_id: uid, name: t.name, layout: t.layout as unknown as NonNullable<Json> })),
      );
    const q = supabase.from("stage_templates").delete().eq("owner_id", uid);
    await (ids.length ? q.not("id", "in", `(${ids.join(",")})`) : q);
  }, []);

  return {
    ready,
    owned,
    roomName,
    translation,
    remoteKvItems,
    remotePrimaryKvAspect,
    kvSyncVersion,
    saveState,
    saveKvNow,
    saveTranslation,
    syncTemplates,
  };
}
