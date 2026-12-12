import { latinLanguage } from "./core/detection";
// Language catalog shared by the UI and the providers. `tag` is the BCP-47-ish
// code the app stores; providers map it to their own spelling in providers/.
export interface Language {
  tag: string;
  zh: string;
  en: string;
}
export const LANGUAGES: Language[] = [
  { tag: "zh-Hans", zh: "简体中文", en: "Chinese (Simplified)" },
  { tag: "zh-Hant", zh: "繁体中文", en: "Chinese (Traditional)" },
  { tag: "en", zh: "英语", en: "English" },
  { tag: "ja", zh: "日语", en: "Japanese" },
  { tag: "ko", zh: "韩语", en: "Korean" },
  { tag: "fr", zh: "法语", en: "French" },
  { tag: "de", zh: "德语", en: "German" },
  { tag: "es", zh: "西班牙语", en: "Spanish" },
  { tag: "pt", zh: "葡萄牙语", en: "Portuguese" },
  { tag: "ru", zh: "俄语", en: "Russian" },
  { tag: "it", zh: "意大利语", en: "Italian" },
  { tag: "ar", zh: "阿拉伯语", en: "Arabic" },
  { tag: "hi", zh: "印地语", en: "Hindi" },
  { tag: "th", zh: "泰语", en: "Thai" },
  { tag: "vi", zh: "越南语", en: "Vietnamese" },
  { tag: "id", zh: "印尼语", en: "Indonesian" },
  { tag: "ms", zh: "马来语", en: "Malay" },
  { tag: "tr", zh: "土耳其语", en: "Turkish" },
  { tag: "nl", zh: "荷兰语", en: "Dutch" },
  { tag: "pl", zh: "波兰语", en: "Polish" },
  { tag: "sv", zh: "瑞典语", en: "Swedish" },
  { tag: "uk", zh: "乌克兰语", en: "Ukrainian" },
];
const byTag = new Map(LANGUAGES.map((language) => [language.tag, language]));
export function languageName(tag: string): string {
  const language = byTag.get(tag);
  if (language) return language.zh;
  if (tag === "auto") return "自动检测";
  return tag;
}
/** Normalizes a provider's language spelling back to a catalog tag. */
export function normalizeTag(tag: string): string {
  const t = tag.toLowerCase().replace(/_/g, "-");
  if (t === "auto") return "auto";
  if (t === "zh" || t === "zh-cn" || t === "zh-hans" || t === "zh-chs" || t === "chi-sim") return "zh-Hans";
  if (t === "zh-tw" || t === "zh-hk" || t === "zh-hant" || t === "zh-cht" || t === "chi-tra") return "zh-Hant";
  for (const language of LANGUAGES) {
    if (language.tag.toLowerCase() === t) return language.tag;
  }
  const base = t.split("-")[0];
  for (const language of LANGUAGES) {
    if (language.tag.toLowerCase().split("-")[0] === base && base !== "zh") return language.tag;
  }
  return t;
}
/**
 * Fast local language guess from the script the text is written in.
 * Latin-script languages can't be told apart this way, so `null` asks the
 * provider's own detection; CJK and other scripts are certain.
 */
export function detectScript(text: string): string | null {
  const sample = text.slice(0, 2000);
  let han = 0;
  let kana = 0;
  let hangul = 0;
  let cyrillic = 0;
  let arabic = 0;
  let devanagari = 0;
  let thai = 0;
  let latin = 0;
  for (const ch of sample) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x4e00 && code <= 0x9fff) han++;
    else if ((code >= 0x3040 && code <= 0x30ff) || (code >= 0xff65 && code <= 0xff9f)) kana++;
    else if ((code >= 0xac00 && code <= 0xd7af) || (code >= 0x1100 && code <= 0x11ff)) hangul++;
    else if (code >= 0x0400 && code <= 0x04ff) cyrillic++;
    else if (code >= 0x0600 && code <= 0x06ff) arabic++;
    else if (code >= 0x0900 && code <= 0x097f) devanagari++;
    else if (code >= 0x0e00 && code <= 0x0e7f) thai++;
    else if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a) || (code >= 0xc0 && code <= 0x24f)) latin++;
  }
  if (latin > (han + kana + hangul) * 3 && latin > cyrillic && (han + kana + hangul)) return latinLanguage(sample) ?? "en";
  if (kana > 0 && kana >= hangul) return "ja";
  if (hangul > 0 && hangul >= han) return "ko";
  if (han > 0) return /[體譯這個來國學說應聲書網頁檔軟廣為開關點選臺灣後還裡們語簡測試長時間鍵設複製電腦與萬數據愛歡樂圖標訊區門風車話請無線東實際]/.test(sample) ? "zh-Hant" : "zh-Hans";
  if (hangul > 0) return "ko";
  if (kana > 0) return "ja";
  if (cyrillic > latin) return /[іїєґ]/i.test(sample) ? "uk" : "ru";
  if (arabic > 0) return "ar";
  if (devanagari > 0) return "hi";
  if (thai > 0) return "th";
  return null;
}
/**
 * Picks the target language the way selection translators do (cida's rule):
 * text in your own language translates into the foreign language, everything
 * else translates into your own.
 */
export function resolveTarget(sourceTag: string, own: string, foreign: string): string {
  const source = normalizeTag(sourceTag);
  const ownNorm = normalizeTag(own);
  if (source === ownNorm) return normalizeTag(foreign);
  if (source.startsWith("zh") && ownNorm.startsWith("zh")) return normalizeTag(foreign);
  return ownNorm;
}
