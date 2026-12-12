// The channel catalog: every translation supplier the app ships, as a
// declarative schema. Traditional web/keyed channels and AI channels are
// the same shape here — one list, one expander UI, one compare mechanism;
// what differs is only which fields the configuration form shows and how
// the runtime payload is built. This is the plugin contract: a channel
// package (nshpkg-style) contributes entries of exactly this shape.
export type ChannelType = "web" | "keyed" | "ai";
export type AiWireFormat = "openai" | "anthropic" | "google";

export interface ChannelField {
  key: string;
  label: string;
  placeholder?: string;
  masked?: boolean;
  /** Pre-filled when an instance is created. */
  default?: string;
}

export interface ChannelSchema {
  /** Stable kind id shared by every instance of the channel ("openai"). */
  kind: string;
  /** Display name of the kind ("OpenAI 兼容"). Instances may rename. */
  kindName: string;
  /** One-line description shown under the name. */
  hint: string;
  type: ChannelType;
  /** The supplier's site: the icon auto-fetch derives its favicon. */
  website?: string;
  /** Configuration fields the expander renders, in order. */
  fields: ChannelField[];
  /** AI-only: which wire protocols the channel can speak. */
  aiFormats?: AiWireFormat[];
  /** Whether the user may delete instances of this channel. */
  deletable: boolean;
  /** True when the channel works with no configuration at all. */
  worksKeyless: boolean;
}

// ---------- Plugin recipes ----------

/** The declarative HTTP recipe a plugin manifest carries. The sandbox has
 * no network: the app's own TypeScript performs the request this recipe
 * describes, and the hooks only transform data. magpie's lesson — the
 * manifest is the contract, hooks are the escape hatch. */
export interface PluginRecipe {
  /** HTTP method; GET when absent. */
  method?: "GET" | "POST" | "PUT" | "DELETE";
  /** URL template. Interpolated: {text} raw, {text:uri} percent-encoded,
   * {from} {to} language tags, {field.<key>} instance configuration. */
  url: string;
  /** Header templates. */
  headers?: Record<string, string>;
  /** Query parameters, appended to the URL (values encoded by the host —
   * write them raw). */
  query?: Record<string, string>;
  /** Body template: an object interpolated recursively and sent as JSON,
   * or a string template sent verbatim. */
  bodyTemplate?: unknown;
  /** Dot path into the response JSON for the translated text ("data.result").
   * The response hook overrides this when present. */
  extract?: string;
  /** Dot path for the detected source language tag. */
  extractDetected?: string;
}

/** The catalog schema plus what only a plugin carries: the recipe, the
 * hook names it exports, and where its file lives. The sandbox re-reads
 * the file per call — a fresh VM per call needs the source anyway, and
 * editing the file picks up without a restart of anything. */
export interface PluginSchema extends ChannelSchema {
  recipe: PluginRecipe;
  hooks: string[];
  /** Absolute path of the installed .ygtplugin.js file. */
  pluginPath: string;
}

export const CHANNEL_CATALOG: ChannelSchema[] = [
  {
    kind: "google",
    kindName: "Google 翻译",
    hint: "免费网页接口，无需密钥",
    type: "web",
    website: "https://translate.google.com",
    fields: [],
    deletable: false,
    worksKeyless: true,
  },
  {
    kind: "bing",
    kindName: "微软必应翻译",
    hint: "网页接口（部分地区已失效，仅备用）",
    type: "web",
    website: "https://www.bing.com/translator",
    fields: [],
    deletable: false,
    worksKeyless: true,
  },
  {
    kind: "mymemory",
    kindName: "MyMemory",
    hint: "免费接口，每日限额",
    type: "web",
    website: "https://mymemory.translated.net",
    fields: [],
    deletable: false,
    worksKeyless: true,
  },
  {
    kind: "transmart",
    kindName: "腾讯交互翻译",
    hint: "免费网页接口，无需密钥",
    type: "web",
    website: "https://transmart.qq.com",
    fields: [],
    deletable: false,
    worksKeyless: true,
  },
  {
    kind: "deepl",
    kindName: "DeepL",
    hint: "免费 API 每月 50 万字符，需密钥",
    type: "keyed",
    website: "https://www.deepl.com",
    fields: [{ key: "apiKey", label: "Auth Key", placeholder: "api-free.deepl.com 申请", masked: true }],
    deletable: false,
    worksKeyless: false,
  },
  {
    kind: "baidu",
    kindName: "百度翻译",
    hint: "开放平台免费额度，需 APPID + 密钥",
    type: "keyed",
    website: "https://fanyi-api.baidu.com",
    fields: [
      { key: "appId", label: "APPID", placeholder: "fanyi-api.baidu.com 申请" },
      { key: "secret", label: "密钥", masked: true },
    ],
    deletable: false,
    worksKeyless: false,
  },
  {
    kind: "libre",
    kindName: "LibreTranslate",
    hint: "开源免费，可用公共实例或自建",
    type: "keyed",
    website: "https://libretranslate.com",
    fields: [
      { key: "endpoint", label: "实例地址", placeholder: "https://libretranslate.com" },
      { key: "apiKey", label: "API Key", placeholder: "公共实例可留空", masked: true },
    ],
    deletable: false,
    worksKeyless: true,
  },
  {
    kind: "openai",
    kindName: "OpenAI 格式",
    hint: "OpenAI、DeepSeek 等兼容服务",
    type: "ai",
    website: "https://openai.com",
    fields: [
      { key: "endpoint", label: "接口地址", placeholder: "https://api.openai.com/v1" },
      { key: "apiKey", label: "API Key", placeholder: "本地服务可留空", masked: true },
      { key: "model", label: "模型", placeholder: "gpt-4o-mini" },
    ],
    aiFormats: ["openai"],
    deletable: true,
    worksKeyless: false,
  },
  {
    kind: "anthropic",
    kindName: "Anthropic 格式",
    hint: "Claude 及兼容服务",
    type: "ai",
    website: "https://www.anthropic.com",
    fields: [
      { key: "endpoint", label: "接口地址", placeholder: "https://api.anthropic.com" },
      { key: "apiKey", label: "API Key", masked: true },
      { key: "model", label: "模型", placeholder: "claude-haiku-4-5" },
    ],
    aiFormats: ["anthropic"],
    deletable: true,
    worksKeyless: false,
  },
  {
    kind: "gemini",
    kindName: "Google AI 格式",
    hint: "Gemini 及兼容服务",
    type: "ai",
    website: "https://ai.google.dev",
    fields: [
      { key: "endpoint", label: "接口地址", placeholder: "https://generativelanguage.googleapis.com" },
      { key: "apiKey", label: "API Key", masked: true },
      { key: "model", label: "模型", placeholder: "gemini-2.0-flash" },
    ],
    aiFormats: ["google"],
    deletable: true,
    worksKeyless: false,
  },
];

// ---------- Plugin registry ----------

// Installed plugin schemas by kind. The registry lives next to the catalog
// because schemaOf is the one lookup everything performs — settings rows,
// provider construction, icon resolution. A module-level Map with explicit
// register/unregister beats reactivity here: scan completes before the
// first UI paint, and install/uninstall both funnel through functions that
// bump the version signal for the few reactive readers.
const pluginSchemas = new Map<string, PluginSchema>();

export function registerPluginSchema(schema: PluginSchema): void {
  pluginSchemas.set(schema.kind, schema);
}

export function unregisterPluginSchema(kind: string): void {
  pluginSchemas.delete(kind);
}

export function pluginSchemaOf(kind: string): PluginSchema | undefined {
  return pluginSchemas.get(kind);
}

export function allPluginSchemas(): PluginSchema[] {
  return [...pluginSchemas.values()];
}

export function schemaOf(kind: string): ChannelSchema | undefined {
  return CHANNEL_CATALOG.find((schema) => schema.kind === kind) ?? pluginSchemas.get(kind);
}
