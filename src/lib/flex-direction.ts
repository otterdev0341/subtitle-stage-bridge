/**
 * Flex: decide translation direction per clause, not per session, so a speaker
 * can switch between the two languages without anyone pressing a button
 * (realtime translation playbook §7).
 */
export type Pair = { source: string; target: string };

const SCRIPTS: Array<[RegExp, string[]]> = [
  [/[฀-๿]/g, ["th"]],
  [/[຀-໿]/g, ["lo"]],
  [/[က-႟]/g, ["my"]],
  [/[ក-៿]/g, ["km"]],
  [/[가-힯ᄀ-ᇿ]/g, ["ko"]],
  [/[぀-ヿ]/g, ["ja"]],
  [/[㐀-鿿]/g, ["zh", "ja"]],
];
const LATIN_LANGS = new Set(["en", "vi", "id", "ms", "fr", "de", "es"]);
/** Below this many letters a clause ("OK", "ครับ") never flips the direction. */
export const MIN_FLEX_LETTERS = 4;

/** Languages the text's dominant script could be, or [] when it is unclear. */
export function scriptCandidates(text: string): string[] {
  const letters = (text.match(/\p{L}/gu) ?? []).length;
  if (!letters) return [];
  let best: string[] = [];
  let bestCount = 0;
  for (const [re, langs] of SCRIPTS) {
    const count = (text.match(re) ?? []).length;
    if (count > bestCount) {
      best = langs;
      bestCount = count;
    }
  }
  const latin = (text.match(/[A-Za-zÀ-ɏḀ-ỿ]/g) ?? []).length;
  if (latin > bestCount) return [...LATIN_LANGS];
  return bestCount / letters >= 0.5 ? best : [];
}

export function resolveDirection(text: string, pair: Pair, previous: Pair | null): Pair {
  const fallback = previous ?? pair;
  const letters = (text.match(/\p{L}/gu) ?? []).length;
  if (letters < MIN_FLEX_LETTERS) return fallback;
  const langs = scriptCandidates(text);
  const isSource = langs.includes(pair.source);
  const isTarget = langs.includes(pair.target);
  // Both languages share the script (e.g. English and Vietnamese): keep the current direction.
  if (isSource === isTarget) return fallback;
  return isSource ? pair : { source: pair.target, target: pair.source };
}
