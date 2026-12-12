import { channelFetch } from "../core/network";
// Key-based channels: DeepL free API (500k chars/mo), Baidu open API
// (free tier), and LibreTranslate (free public instances). Keys live in
// settings; a provider with no key reports ready() === false.
import { md5 } from "../md5";
import { normalizeTag } from "../languages";
import { settings, type ProviderInstance } from "../settings";
import { TranslateError, type Provider, type TranslateRequest, type TranslateResult, readJson } from "./types";

/** The live instance of a keyed channel, falling back to empty fields. */
function instanceOf(kind: string): ProviderInstance {
  return settings().providers.find((item) => item.kind === kind) ?? { id: kind, kind, name: "", enabled: false, fields: {} };
}

const DEEPL_TAGS: Record<string, string> = {
  "zh-Hans": "ZH-HANS",
  "zh-Hant": "ZH-HANT",
  en: "EN",
  pt: "PT-PT",
};

export const deeplProvider: Provider = {
  id: "deepl",
  name: "DeepL",
  hint: "免费 API 每月 50 万字符，需密钥",
  ready: () => (instanceOf("deepl").fields.apiKey ?? "").trim().length > 0,
  async translate(request: TranslateRequest): Promise<TranslateResult> {
    const key = (instanceOf("deepl").fields.apiKey ?? "").trim();
    if (!key) throw new TranslateError("deepl", "未配置密钥");
    const body = new URLSearchParams({
      text: request.text,
      target_lang: DEEPL_TAGS[request.to] ?? request.to.toUpperCase(),
    });
    if (request.from !== "auto") {
      body.set("source_lang", (DEEPL_TAGS[request.from] ?? request.from.toUpperCase()).replace("ZH-HANS", "ZH").replace("ZH-HANT", "ZH"));
    }
    const response = await channelFetch("https://api-free.deepl.com/v2/translate", {
      method: "POST",
      headers: {
        Authorization: `DeepL-Auth-Key ${key}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
      signal: request.signal,
    });
    const data = await readJson("deepl", response);
    const first = data?.translations?.[0];
    if (!first?.text) throw new TranslateError("deepl", "空译文");
    return {
      text: first.text,
      detected: first.detected_source_language ? normalizeTag(String(first.detected_source_language)) : undefined,
    };
  },
};

const BAIDU_TAGS: Record<string, string> = {
  "zh-Hans": "zh",
  "zh-Hant": "cht",
  en: "en",
  ja: "jp",
  ko: "kor",
  fr: "fra",
  de: "de",
  es: "spa",
  pt: "pt",
  ru: "ru",
  it: "it",
  ar: "ara",
  hi: "hi",
  th: "th",
  vi: "vie",
  id: "id",
  ms: "may",
  tr: "tr",
  nl: "nl",
  pl: "pl",
  sv: "swe",
  uk: "ukr",
};

export const baiduProvider: Provider = {
  id: "baidu",
  name: "百度翻译",
  hint: "开放平台免费额度，需 APPID + 密钥",
  ready: () => (instanceOf("baidu").fields.appId ?? "").trim().length > 0 && (instanceOf("baidu").fields.secret ?? "").trim().length > 0,
  async translate(request: TranslateRequest): Promise<TranslateResult> {
    const baiduAppId = instanceOf("baidu").fields.appId ?? "";
    const baiduSecret = instanceOf("baidu").fields.secret ?? "";
    if (!baiduAppId.trim() || !baiduSecret.trim()) throw new TranslateError("baidu", "未配置密钥");
    const salt = String(Date.now());
    const from = request.from === "auto" ? "auto" : (BAIDU_TAGS[request.from] ?? request.from);
    const to = BAIDU_TAGS[request.to] ?? request.to;
    const sign = md5(`${baiduAppId.trim()}${request.text}${salt}${baiduSecret.trim()}`);
    const body = new URLSearchParams({
      q: request.text,
      from,
      to,
      appid: baiduAppId.trim(),
      salt,
      sign,
    });
    const response = await channelFetch("https://fanyi-api.baidu.com/api/trans/vip/translate", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: request.signal,
    });
    const data = await readJson("baidu", response);
    if (data.error_code) {
      throw new TranslateError("baidu", `${data.error_code}: ${data.error_msg ?? "错误"}`);
    }
    const parts = data?.trans_result;
    if (!Array.isArray(parts) || parts.length === 0) throw new TranslateError("baidu", "空译文");
    return {
      text: parts.map((part: any) => String(part.dst ?? "")).join("\n"),
      detected: data.from ? normalizeTag(String(data.from)) : undefined,
    };
  },
};

export const libreProvider: Provider = {
  id: "libre",
  name: "LibreTranslate",
  hint: "开源免费，可用公共实例或自建",
  ready: () => (instanceOf("libre").fields.endpoint ?? "").trim().length > 0,
  async translate(request: TranslateRequest): Promise<TranslateResult> {
    const libreEndpoint = instanceOf("libre").fields.endpoint ?? "";
    const libreKey = instanceOf("libre").fields.apiKey ?? "";
    const endpoint = libreEndpoint.trim().replace(/\/+$/, "");
    if (!endpoint) throw new TranslateError("libre", "未配置地址");
    const map = (tag: string) => (tag === "zh-Hans" ? "zh-Hans" : tag === "zh-Hant" ? "zh-Hant" : tag);
    const payload: Record<string, string> = {
      q: request.text,
      source: request.from === "auto" ? "auto" : map(request.from),
      target: map(request.to),
      format: "text",
    };
    if (libreKey.trim()) payload.api_key = libreKey.trim();
    const response = await channelFetch(`${endpoint}/translate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: request.signal,
    });
    const data = await readJson("libre", response);
    if (typeof data?.translatedText !== "string" || !data.translatedText) {
      throw new TranslateError("libre", String(data?.error ?? "空译文").slice(0, 120));
    }
    const detected = data.detectedLanguage?.language ? normalizeTag(String(data.detectedLanguage.language)) : undefined;
    return { text: data.translatedText, detected };
  },
};
