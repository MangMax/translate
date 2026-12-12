import { channelFetch } from "../core/network";
// Free web translation channels: Bing, Google, MyMemory, Tencent Transmart.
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

// ---- Bing: needs the web page's token, cached for its short lifetime. ----
interface BingToken {
  token: string;
  key: string;
  ig: string;
  iid: string;
  expires: number;
}
let bingToken: BingToken | null = null;

async function fetchBingToken(signal?: AbortSignal): Promise<BingToken> {
  const response = await channelFetch("https://www.bing.com/translator", { signal });
  if (!response.ok) throw new TranslateError("bing", `HTTP ${response.status}`);
  const html = await response.text();
  const params = html.match(/params_AbusePreventionHelper\s*=\s*\[(\d+),"([^"]+)"/);
  const ig = html.match(/IG:"([^"]+)"/);
  const iid = html.match(/data-iid="([^"]+)"/);
  if (!params || !ig) {
    throw new TranslateError("bing", "无法解析页面令牌");
  }
  return {
    key: params[1],
    token: params[2],
    ig: ig[1],
    iid: iid ? iid[1] : "translator.5028",
    expires: Date.now() + 8 * 60 * 1000,
  };
}

async function bingCredentials(signal?: AbortSignal): Promise<BingToken> {
  if (bingToken && bingToken.expires > Date.now()) return bingToken;
  bingToken = await fetchBingToken(signal);
  return bingToken;
}

const BING_TAGS: Record<string, string> = { "zh-Hans": "zh-Hans", "zh-Hant": "zh-Hant" };

export const bingProvider: Provider = {
  id: "bing",
  name: "微软必应翻译",
  hint: "网页接口（部分地区已失效，仅备用）",
  ready: () => true,
  async translate(request: TranslateRequest): Promise<TranslateResult> {
    const credentials = await bingCredentials(request.signal);
    const from = request.from === "auto" ? "" : mapTag(BING_TAGS, request.from);
    const url = `https://www.bing.com/ttranslatev3?isVertical=1&&IG=${credentials.ig}&IID=${credentials.iid}`;
    const body = new URLSearchParams({
      fromLang: from || "auto-detect",
      to: mapTag(BING_TAGS, request.to),
      text: request.text,
      token: credentials.token,
      key: credentials.key,
    });
    const response = await channelFetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: request.signal,
    });
    if (!response.ok) {
      bingToken = null;
      throw new TranslateError("bing", `HTTP ${response.status}`);
    }
    const data = await readJson("bing", response);
    if (!Array.isArray(data) || !data[0] || !data[0].translations) {
      if (data && (data as any).statusCode) {
        bingToken = null;
        throw new TranslateError("bing", `令牌失效或拒绝（${(data as any).statusCode}）`);
      }
      throw new TranslateError("bing", "意外的响应格式");
    }
    const text = String(data[0].translations[0]?.text ?? "");
    if (!text) throw new TranslateError("bing", "空译文");
    const detected = data[0].detectedLanguage?.language
      ? normalizeTag(String(data[0].detectedLanguage.language))
      : undefined;
    return { text, detected };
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

// ---- Tencent Transmart: free interactive translation, zh/en focus. ----
const TRANSMART_TAGS: Record<string, string> = { "zh-Hans": "zh", "zh-Hant": "zh-TW", en: "en" };
let transmartUuid = "";

function transmartClientKey(): string {
  if (!transmartUuid) {
    transmartUuid = "xxxxxxxx-xxxx-4xxx".replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));
  }
  return `browser-chrome-120.0.0.0-Windows NT 10.0-${transmartUuid}`;
}

export const transmartProvider: Provider = {
  id: "transmart",
  name: "腾讯交互翻译",
  hint: "免费，中英翻译质量高",
  ready: () => true,
  async translate(request: TranslateRequest): Promise<TranslateResult> {
    const sourceTag = request.from === "auto" ? "auto" : mapTag(TRANSMART_TAGS, request.from);
    const targetTag = mapTag(TRANSMART_TAGS, request.to);
    const headers = { "Content-Type": "application/json" };
    const key = transmartClientKey();
    try {
      await channelFetch("https://transmart.qq.com/api/v1/session", {
        method: "POST",
        headers,
        body: JSON.stringify({ header: { fn: "login", client_key: key } }),
        signal: request.signal,
      });
    } catch {
      // Session setup is best-effort; the translate call decides.
    }
    const segments = request.text.split(/\n+/).filter((part) => part.trim().length > 0);
    const response = await channelFetch("https://transmart.qq.com/api/v1/translate", {
      method: "POST",
      headers,
      body: JSON.stringify({
        header: { fn: "auto_translation", client_key: key },
        type: "plain",
        model_category: "normal",
        source: { lang: sourceTag === "auto" ? "auto" : sourceTag, text_list: segments.length > 0 ? segments : [request.text] },
        target: { lang: targetTag },
      }),
      signal: request.signal,
    });
    const data = await readJson("transmart", response);
    const parts = data?.auto_translation;
    if (!Array.isArray(parts) || parts.length === 0) {
      throw new TranslateError("transmart", "意外的响应格式");
    }
    return { text: parts.join("\n") };
  },
};
