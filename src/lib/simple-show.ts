/**
 * Simple (single-computer) presentation mode: the presenter's laptop captures
 * its own main screen and microphone, and shows slides + live captions in a
 * second window placed on the projector. No Preview/Program, no TAKE: every
 * control applies immediately.
 */
export type SimpleLayout = "bottom" | "top" | "side" | "none";

export const SIMPLE_LAYOUTS: ReadonlyArray<{ id: SimpleLayout; label: string; key: string }> = [
  { id: "bottom", label: "ซับล่าง", key: "1" },
  { id: "top", label: "ซับบน", key: "2" },
  { id: "side", label: "ซับข้าง", key: "3" },
  { id: "none", label: "ไม่มีซับ", key: "4" },
];

export type SimpleShow = { layout: SimpleLayout; held: boolean; captionsOn: boolean };
export const DEFAULT_SIMPLE_SHOW: SimpleShow = { layout: "bottom", held: false, captionsOn: true };

export type SimpleAction =
  { type: "layout"; layout: SimpleLayout } | { type: "toggle-hold" } | { type: "toggle-captions" };

export function reduceSimpleShow(state: SimpleShow, action: SimpleAction): SimpleShow {
  switch (action.type) {
    case "layout":
      return { ...state, layout: action.layout };
    case "toggle-hold":
      return { ...state, held: !state.held };
    case "toggle-captions":
      return { ...state, captionsOn: !state.captionsOn };
  }
}

/** Keys 1–4 pick a layout, B holds the screen, C shows/hides captions. */
export function simpleActionForKey(code: string): SimpleAction | null {
  const digit = /^(?:Digit|Numpad)([1-4])$/.exec(code)?.[1];
  if (digit) return { type: "layout", layout: SIMPLE_LAYOUTS[Number(digit) - 1]!.id };
  if (code === "KeyB") return { type: "toggle-hold" };
  if (code === "KeyC") return { type: "toggle-captions" };
  return null;
}

export function captionsShown(show: SimpleShow): boolean {
  return show.captionsOn && show.layout !== "none" && !show.held;
}

const storageKey = (roomId: string) => `relay-simple-show-${roomId}`;

export function loadSimpleShow(
  roomId: string,
  storage: Pick<Storage, "getItem"> = localStorage,
): SimpleShow {
  try {
    const saved = JSON.parse(
      storage.getItem(storageKey(roomId)) ?? "null",
    ) as Partial<SimpleShow> | null;
    const layout = SIMPLE_LAYOUTS.some((l) => l.id === saved?.layout)
      ? saved!.layout!
      : DEFAULT_SIMPLE_SHOW.layout;
    // A reload never resumes on a held screen: the presenter expects slides back.
    return { layout, held: false, captionsOn: saved?.captionsOn !== false };
  } catch {
    return DEFAULT_SIMPLE_SHOW;
  }
}

export function saveSimpleShow(
  roomId: string,
  show: SimpleShow,
  storage: Pick<Storage, "setItem"> = localStorage,
) {
  try {
    storage.setItem(
      storageKey(roomId),
      JSON.stringify({ layout: show.layout, captionsOn: show.captionsOn }),
    );
  } catch {
    // Storage full or blocked: the setting simply isn't remembered.
  }
}

export type ScreenLike = {
  isPrimary: boolean;
  availLeft: number;
  availTop: number;
  availWidth: number;
  availHeight: number;
};

/** The projector is the first screen that is not the laptop's primary display. */
export function pickProjectorScreen<T extends ScreenLike>(screens: readonly T[]): T | null {
  return screens.find((s) => !s.isPrimary) ?? null;
}

export function projectorWindowFeatures(screen: ScreenLike | null): string {
  if (!screen) return "popup,width=1280,height=720";
  return [
    "popup",
    `left=${Math.round(screen.availLeft)}`,
    `top=${Math.round(screen.availTop)}`,
    `width=${Math.round(screen.availWidth)}`,
    `height=${Math.round(screen.availHeight)}`,
  ].join(",");
}
