import { channelFetch } from "../core/network";
// Free web translation channels: Google, MyMemory.
// These need no registration; they use the same endpoints as the web pages,
// so they can break or throttle — the engine falls back down the chain.
import { normalizeTag } from "../languages";
import { TranslateError, type Provider, type TranslateRequest, type TranslateResult, readJson } from "./types";

function mapTag(table: Record<string, string>, tag: string): string {
  return table[tag] ?? tag;
}

const GOOGLE_TAGS: Record<string, string> = { "zh-Hans": "zh-CN", "zh-Hant": "zh-TW" };

/** Google Translate's public endpoint (the web page's own). */
export const googleProvider: Provider = {
  id: "google",
  name: "Google 翻译",
  hint: "免费网页接口，无需密钥",
  ready: () => true,
  async translate(request: TranslateRequest): Promise<TranslateResult> {
    // dt=t carries the translation segments; dt=rm appends the romanization
    // rows (the target text's reading — pinyin for Chinese output — and,
    // for non-latin source text, the source's reading too).
    const params = new URLSearchParams({
      client: "gtx",
      sl: mapTag(GOOGLE_TAGS, request.from === "auto" ? "auto" : request.from),
      tl: mapTag(GOOGLE_TAGS, request.to),
      q: request.text,
    });
    params.append("dt", "t");
    params.append("dt", "rm");
    const response = await channelFetch(`https://translate.googleapis.com/translate_a/single?${params}`, {
      signal: request.signal,
    });
    const data = await readJson("google", response);
    if (!Array.isArray(data) || !Array.isArray(data[0])) {
      throw new TranslateError("google", "意外的响应格式");
    }
    const segments = data[0] as any[];
    // With dt=rm the LAST segment is the romanization row: no translated
    // text, its reading at index 2, the source's reading at index 3.
    const last = segments[segments.length - 1];
    const hasRomanization = Array.isArray(last) && last[0] == null && typeof last[2] === "string";
    const romanization = hasRomanization && typeof last[2] === "string" ? last[2] : undefined;
    const sourceRomanization = hasRomanization && typeof last[3] === "string" ? last[3] : undefined;
    const body = hasRomanization ? segments.slice(0, -1) : segments;
    const text = body
      .map((part) => (Array.isArray(part) ? String(part[0] ?? "") : ""))
      .join("");
    if (!text) throw new TranslateError("google", "空译文");
    // Segment pairs align per element: the target sentence with its source
    // sentence — the provider's own segmentation, exact for multi-sentence
    // input. Pairs only count when both sides carry text.
    const sentences = body
      .map((part) => ({
        target: Array.isArray(part) ? String(part[0] ?? "").trim() : "",
        source: Array.isArray(part) && typeof part[1] === "string" ? part[1].trim() : "",
      }))
      .filter((pair) => pair.target && pair.source);
    const detected = typeof data[2] === "string" ? normalizeTag(data[2]) : undefined;
    return {
      text,
      detected,
      romanization: romanization?.trim() || undefined,
      sourceRomanization: sourceRomanization?.trim() || undefined,
      sentences: sentences.length > 1 ? sentences : undefined,
    };
  },
};

// ---- MyMemory: free community API, 5000 chars/day anonymous. ----
const MYMEMORY_TAGS: Record<string, string> = { "zh-Hans": "zh-CN", "zh-Hant": "zh-TW" };

export const mymemoryProvider: Provider = {
  id: "mymemory",
  name: "MyMemory",
  hint: "免费社区翻译，每日 5000 字符",
  ready: () => true,
  async translate(request: TranslateRequest): Promise<TranslateResult> {
    // MyMemory cannot auto-detect; callers pass the script guess or "en".
    const source = request.from === "auto" ? "en" : request.from;
    const pair = `${mapTag(MYMEMORY_TAGS, source)}|${mapTag(MYMEMORY_TAGS, request.to)}`;
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(request.text)}&langpair=${encodeURIComponent(pair)}`;
    const response = await channelFetch(url, { signal: request.signal });
    const data = await readJson("mymemory", response);
    const text = data?.responseData?.translatedText;
    if (typeof text !== "string" || !text) {
      throw new TranslateError("mymemory", String(data?.responseDetails ?? "空译文").slice(0, 120));
    }
    if (/MYMEMORY WARNING|QUERY LENGTH LIMIT|INVALID LANGUAGE/i.test(text)) {
      throw new TranslateError("mymemory", text.slice(0, 120));
    }
    return { text };
  },
};
