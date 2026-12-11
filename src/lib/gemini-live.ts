export const GEMINI_LIVE_MODEL = "gemini-2.5-flash-native-audio-preview-09-2025";
/** Streaming speech recognition: text only, interim hypotheses while the speaker talks. */
export const GEMINI_TRANSCRIBE_MODEL = "gemini-3.5-transcribe-live";
/** Transcription sessions are limited to 10 minutes; hand over to a fresh one before that. */
export const TRANSCRIBE_SESSION_MS = 9 * 60_000;

const BCP47: Record<string, string> = {
  th: "th-TH",
  en: "en-US",
  zh: "zh-CN",
  ja: "ja-JP",
  ko: "ko-KR",
  vi: "vi-VN",
  id: "id-ID",
  ms: "ms-MY",
  lo: "lo-LA",
  my: "my-MM",
  km: "km-KH",
  fr: "fr-FR",
  de: "de-DE",
  es: "es-ES",
};

/**
 * Setup for the live transcription model. Both languages of the pair bias recognition so a
 * speaker can switch between them; glossary source terms become custom vocabulary.
 */
export function transcribeSetup(model: string, source: string, target: string, glossary: string) {
  const vocabulary = [...new Set(parseGlossary(glossary).flatMap(([a, b]) => [a, b]))].slice(
    0,
    100,
  );
  return {
    model: `models/${model}`,
    generationConfig: { responseModalities: ["TEXT"] },
    inputAudioTranscription: {
      languageCodes: [...new Set([source, target].map((c) => BCP47[c] ?? c))],
      ...(vocabulary.length ? { customVocabulary: vocabulary } : {}),
    },
  };
}
export const GEMINI_LIVE_WS =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained";

/** `flag` is shown in pickers only; prompts use the plain label. */
export const LANGUAGES: Array<{ code: string; label: string; flag: string }> = [
  { code: "th", label: "ไทย", flag: "🇹🇭" },
  { code: "en", label: "English", flag: "🇬🇧" },
  { code: "zh", label: "中文", flag: "🇨🇳" },
  { code: "ja", label: "日本語", flag: "🇯🇵" },
  { code: "ko", label: "한국어", flag: "🇰🇷" },
  { code: "vi", label: "Tiếng Việt", flag: "🇻🇳" },
  { code: "id", label: "Bahasa Indonesia", flag: "🇮🇩" },
  { code: "ms", label: "Bahasa Melayu", flag: "🇲🇾" },
  { code: "lo", label: "ລາວ", flag: "🇱🇦" },
  { code: "my", label: "မြန်မာ", flag: "🇲🇲" },
  { code: "km", label: "ខ្មែរ", flag: "🇰🇭" },
  { code: "fr", label: "Français", flag: "🇫🇷" },
  { code: "de", label: "Deutsch", flag: "🇩🇪" },
  { code: "es", label: "Español", flag: "🇪🇸" },
];
export const languageLabel = (code: string) =>
  LANGUAGES.find((l) => l.code === code)?.label ?? code;

/** "term = translation" lines → clean pairs (blank / malformed lines skipped). */
export function parseGlossary(text: string): Array<[string, string]> {
  return text
    .split("\n")
    .map((line) => line.split("=").map((p) => p.trim()))
    .filter((p): p is [string, string] => p.length === 2 && !!p[0] && !!p[1])
    .slice(0, 200);
}

export function translationPrompt(source: string, target: string, glossary: string): string {
  const pairs = parseGlossary(glossary);
  return [
    `You are a live simultaneous interpreter. The speaker talks in ${languageLabel(source)} (${source}).`,
    `Translate everything you hear into ${languageLabel(target)} (${target}) and speak only the translation.`,
    "Never answer questions, never add comments, never summarize: translate faithfully, sentence by sentence.",
    pairs.length
      ? `Always use this glossary exactly:\n${pairs.map(([a, b]) => `- "${a}" => "${b}"`).join("\n")}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Swap spoken and target languages, keeping everything else (glossary) intact. */
export function swapLanguages<T extends { source: string; target: string }>(settings: T): T {
  return { ...settings, source: settings.target, target: settings.source };
}
