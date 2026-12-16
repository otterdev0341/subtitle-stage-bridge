import { SOURCES, isSourceId, type SourceId } from "./sources";
export type RoomLinkView =
  "director" | "present" | "mic" | SourceId | "stage" | "presenter" | "captions";

export function roomPath(roomId: string, view: RoomLinkView): string {
  if (isSourceId(view) && view.startsWith("source-"))
    return `/room/${encodeURIComponent(roomId)}?view=source&slot=${SOURCES.find((s) => s.id === view)!.letter}`;
  return `/room/${encodeURIComponent(roomId)}?view=${view}`;
}

export function roomInviteUrl(origin: string, roomId: string, view: RoomLinkView): string {
  const base = new URL(origin);
  if (base.protocol !== "https:" && base.protocol !== "http:") {
    throw new Error("Room invitations require a web origin");
  }
  return new URL(roomPath(roomId, view), base.origin).href;
}
/** Shareable link: signed-in users are sent on to the room, guests enter the room PIN when the owner allows it. */
export function joinPath(roomId: string, view: RoomLinkView): string {
  return roomPath(roomId, view).replace(/^\/room\//, "/join/");
}

export function joinInviteUrl(origin: string, roomId: string, view: RoomLinkView): string {
  return roomInviteUrl(origin, roomId, view).replace("/room/", "/join/");
}

/** Endpoint URL for the standalone Rust/Tauri Live Relay audio companion app. */
export function companionMicEndpoint(origin: string): string {
  const base = new URL(origin);
  if (base.protocol !== "https:" && base.protocol !== "http:") {
    throw new Error("Companion endpoint requires a web origin");
  }
  return new URL("/api/companion/mic-session", base.origin).href;
}

export function parseRoomView(search: Record<string, unknown>): RoomLinkView {
  if (search["view"] === "source")
    return SOURCES.find((s) => s.letter === search["slot"])?.id ?? "presentation";
  const value = search["view"];
  return isSourceId(value) ||
    value === "stage" ||
    value === "presenter" ||
    value === "present" ||
    value === "mic" ||
    value === "captions"
    ? value
    : "director";
}

export function mobileCameraUrl(origin: string, roomId: string, deck: SourceId, ticket: string) {
  const url = new URL(joinInviteUrl(origin, roomId, deck));
  url.searchParams.set("camera", ticket);
  return url.href;
}
