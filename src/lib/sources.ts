/**
 * Stage decks. Ids and slot letters stay stable because they live in saved layouts
 * and in sender links (`?slot=A`); people only ever see "Deck N".
 */
export const SOURCES = [
  { id: "presentation", letter: "A", deck: 1, name: "Deck 1", color: "#4bafff" },
  { id: "translation", letter: "B", deck: 2, name: "Deck 2", color: "#e6e84b" },
  { id: "source-c", letter: "C", deck: 3, name: "Deck 3", color: "#c598ff" },
  { id: "source-d", letter: "D", deck: 4, name: "Deck 4", color: "#ffac65" },
  { id: "source-e", letter: "E", deck: 5, name: "Deck 5", color: "#74dfbf" },
  { id: "source-f", letter: "F", deck: 6, name: "Deck 6", color: "#ff7fa8" },
  { id: "source-g", letter: "G", deck: 7, name: "Deck 7", color: "#9ad35c" },
] as const;
export type SourceId = (typeof SOURCES)[number]["id"];
export const isSourceId = (id: unknown): id is SourceId =>
  SOURCES.some((source) => source.id === id);
export const sourceInfo = (id: SourceId) => SOURCES.find((source) => source.id === id)!;
/** "Deck 3", for buttons and badges. */
export const deckLabel = (id: SourceId) => `Deck ${sourceInfo(id).deck}`;
/** "Deck 3 · กล้องเวที" when the deck has its own name, otherwise just "Deck 3". */
export const sourceTitle = (id: SourceId, name?: string) => {
  const label = deckLabel(id);
  const custom = name?.trim();
  return custom && custom !== label && !/^(Source [A-G]|Presentation|Translation)$/.test(custom)
    ? `${label} · ${custom}`
    : label;
};
export const emptyStreams = (): Record<SourceId, MediaStream | null> =>
  Object.fromEntries(SOURCES.map((s) => [s.id, null])) as Record<SourceId, MediaStream | null>;
