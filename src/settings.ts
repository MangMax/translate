import { smallModel } from "./core/ocrModels";
import { restrictNetwork } from "./core/network";
import { clearCache } from "./core/cache";
import { Sys } from "app-native";
// Settings: one JSON document in Storage, mirrored into signals at startup.
// Everything that reads settings reads the signals, so changes apply live.
//
// Provider model (v3): every translation supplier — web, key-based and AI
// alike — is one ProviderInstance in a single list whose ARRAY ORDER is the
// priority: enabled channels all query in parallel, the first success in
// list order answers. Channels are equal; order is the only difference.
// The v2 `chain` id list folds into this order on load, and the v1 shape
// (`ai` array, `services` key bag, `parallel` list) migrates behind it —
// nothing the user configured is lost.
import { effect, signal } from "nsh";
import { Storage } from "nsh";
import { bindSettingsBridge } from "./plugins/runtime";
import { schemaOf, type AiWireFormat } from "./providers/catalog";

export interface ProviderInstance {
  id: string;
  /** Catalog kind ("google", "openai", …): decides fields and payload. */
  kind: string;
  /** Display name; the user may rename custom instances. */
  name: string;
  /** Queries in parallel with the other enabled channels. */
  enabled: boolean;
  /** Kind-specific configuration values (keys, endpoints, model…). */
  fields: Record<string, string>;
  /** AI wire protocol; defaults to the kind's own. */
  format?: AiWireFormat;
  systemPrompt?: string;
  promptTemplate?: string;
  temperature?: number;
  /** Selected thinking/reasoning effort level; unset defaults to the model's lowest available level. */
  reasoningEffort?: string;
  stream?: boolean;
  /** Icon override: a data URI or an image URL. Absent: auto-fetched. */
  icon?: string;
}

export interface Settings {
  ownLanguage: string;
  foreignLanguage: string;
  providers: ProviderInstance[];
  hotkeys: {
    selection: string;
    input: string;
    screenshot: string;
    extract: string;
  };
  launchAtLogin: boolean;
  incremental: boolean;
  autoCheckUpdate: boolean;
  skippedUpdateVersion: string;
  mode: "parallel" | "priority" | "demand";
  timeoutSeconds: number;
  showTiming: boolean;
  privateMode: boolean;
  localOnly: boolean;
  onlineIcons: boolean;
  compact: boolean;
  fontSize: number;
  collapsed: string[];
  customAction: string;
  glossary: string;
  historyEnabled: boolean;
  historyDays: number;
  localVoice: boolean;
  visionId: string;
  speechId: string;
  phoneticId: string;
  ocrLanguage: string;
  ocrBackend: "windows"|"tiny"|"small";
  ocrLineBreaks: boolean;
  theme: "system" | "light" | "dark";
  /** Translation panel width in points; the user resizes the framed window
   *  and the shell restores the width on the next summon. Height stays
   *  content-driven. */
  panelWidth: number;
}

function webInstance(kind: string, enabled: boolean): ProviderInstance {
  return { id: kind, kind, name: "", enabled, fields: {} };
}

const DEFAULT_PROVIDERS: ProviderInstance[] = [
  webInstance("google", true),
  webInstance("mymemory", true),
  webInstance("deepl", false),
  webInstance("baidu", false),
  webInstance("libre", false),
  {
    id: "ai-openai",
    kind: "openai",
    name: "OpenAI 兼容",
    enabled: false,
    fields: { endpoint: "https://api.openai.com/v1", apiKey: "", model: "gpt-4o-mini" },
    format: "openai",
    systemPrompt: "",
    promptTemplate: "",
    temperature: 0.3,
    stream: true,
  },
];

export const DEFAULT_SETTINGS: Settings = {
  ownLanguage: "zh-Hans",
  foreignLanguage: "en",
  providers: DEFAULT_PROVIDERS,
  hotkeys: {
    selection: "ctrl+alt+c",
    input: "ctrl+alt+a",
    screenshot: "ctrl+alt+s",
    extract: "",
  },
  launchAtLogin: false,
  incremental: true,
  autoCheckUpdate: true,
  skippedUpdateVersion: "",
  mode: "parallel",
  timeoutSeconds: 30,
  showTiming: false,
  privateMode: false,
  localOnly: false,
  onlineIcons: true,
  compact: false,
  fontSize: 14,
  collapsed: [],
  customAction: "",
  glossary: "",
  historyEnabled: false,
  historyDays: 30,
  localVoice: true,
  visionId: "",
  speechId: "",
  phoneticId: "auto",
  ocrLanguage: "auto",
  ocrBackend: "tiny",
  ocrLineBreaks: true,
  theme: "system",
  panelWidth: 560,
};

export const settings = signal<Settings>(DEFAULT_SETTINGS, { equals: false });
export const settingsLoaded = signal(false);

const KEY = "settings";
export const storageWarning = signal("");
let writable = false;
let persisted = "";
let pending: Settings | null = null;
let writing: Promise<void> | undefined;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

// Keep the index and secret payload in one atomic storage record. All
// provider fields (including arbitrary plugin field names) are protected.
export async function encodeSettings(value: Settings): Promise<string> {
  const fields = value.providers.map(({ id, kind, fields }) => ({ id, kind, fields }));
  const sealed = fields.some(row => Object.values(row.fields).some(Boolean))
    ? await Sys.protect(JSON.stringify(fields), false) : undefined;
  return JSON.stringify({ ...value, providers: value.providers.map(item => ({ ...item, fields: {} })), sealed });
}

export async function flushSettings(): Promise<void> {
  if (saveTimer) clearTimeout(saveTimer);
  if (writing) return writing;
  writing = (async () => {
    while (pending && writable) {
      const next = pending;
      pending = null;
      try {
        const raw = await encodeSettings(next);
        await Storage.setItem(KEY, raw);
        persisted = JSON.stringify(next);
        storageWarning.set("");
      } catch {
        storageWarning.set("设置保存失败，已保留原配置。请检查存储和 Windows 凭据。");
        pending ??= next;
        break;
      }
    }
  })();
  try { await writing; } finally { writing = undefined; }
}


// ---------- v1 → v2 migration ----------

interface LegacyAi {
  id: string;
  name: string;
  endpoint: string;
  apiKey: string;
  model: string;
  systemPrompt?: string;
  promptTemplate?: string;
  temperature?: number;
  /** Selected thinking/reasoning effort level; unset defaults to the model's lowest available level. */
  reasoningEffort?: string;
  stream?: boolean;
  enabled?: boolean;
}

function migrateLegacy(parsed: any): ProviderInstance[] | null {
  const hasLegacy = Array.isArray(parsed.ai) || parsed.services;
  if (!hasLegacy) return null;
  const chain: string[] = Array.isArray(parsed.chain) ? parsed.chain : ["google", "mymemory"];
  const services = parsed.services ?? {};
  const out: ProviderInstance[] = [];
  const push = (kind: string, fields: Record<string, string>) => {
    out.push({
      id: kind,
      kind,
      name: "",
      enabled: chain.includes(kind),
      fields,
    });
  };
  push("google", {});
  push("mymemory", {});
  push("deepl", { apiKey: services.deeplKey ?? "" });
  push("baidu", { appId: services.baiduAppId ?? "", secret: services.baiduSecret ?? "" });
  push("libre", { endpoint: services.libreEndpoint ?? "https://libretranslate.com", apiKey: services.libreKey ?? "" });
  for (const legacy of (parsed.ai ?? []) as LegacyAi[]) {
    // Every v1 AI entry spoke the OpenAI wire format by construction — even
    // the Gemini one used its OpenAI-compatible endpoint.
    out.push({
      id: legacy.id,
      kind: "openai",
      name: legacy.name || "AI 翻译",
      enabled: legacy.enabled === true,
      fields: { endpoint: legacy.endpoint ?? "", apiKey: legacy.apiKey ?? "", model: legacy.model ?? "" },
      format: "openai",
      systemPrompt: legacy.systemPrompt ?? "",
      promptTemplate: legacy.promptTemplate ?? "",
      temperature: typeof legacy.temperature === "number" ? legacy.temperature : 0.3,
      stream: legacy.stream !== false,
    });
  }
  return out;
}

function normalizeProviders(list: ProviderInstance[]): ProviderInstance[] {
  return list
    .filter((item) => item.kind !== "bing" && item.kind !== "transmart")
    .map((item) => ({
      ...item,
      fields: item.fields ?? {},
      temperature: typeof item.temperature === "number" ? item.temperature : item.kind === "openai" || item.kind === "anthropic" || item.kind === "gemini" ? 0.3 : undefined,
    }));
}

export async function decodeSettings(raw: string): Promise<Settings> {
  const parsed = JSON.parse(raw) as any;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("配置格式错误");
  if (parsed.sealed !== undefined) {
    const rows = JSON.parse(await Sys.protect(parsed.sealed, true));
    if (!Array.isArray(rows) || rows.length !== parsed.providers.length) throw new Error("凭据数量不匹配");
    parsed.providers.forEach((item: ProviderInstance, i: number) => {
      const row = rows[i];
      if (!row || row.id !== item.id || row.kind !== item.kind || !row.fields || typeof row.fields !== "object") {
        throw new Error("渠道与凭据不匹配");
      }
      item.fields = row.fields;
    });
    delete parsed.sealed;
  }
  if ("providers" in parsed && (!Array.isArray(parsed.providers) || parsed.providers.some((p: ProviderInstance) => !p?.id || !p.kind))) throw new Error("渠道数据损坏");
  if (parsed.providers && new Set(parsed.providers.map((p: ProviderInstance) => p.id)).size !== parsed.providers.length) throw new Error("渠道标识重复");
  const migrated = migrateLegacy(parsed);
  let providers = migrated ?? (Array.isArray(parsed.providers) ? normalizeProviders(parsed.providers) : DEFAULT_PROVIDERS);
  // v2 → v3: the chain id list folds into the array order — chain
  // members first in chain order, everything else after in place.
  if (Array.isArray(parsed.chain)) {
    const chainOrder = [...new Set<string>(parsed.chain)];
    const inChain = chainOrder
      .map((id) => providers.find((item) => item.id === id))
      .filter((item): item is ProviderInstance => Boolean(item));
    const rest = providers.filter((item) => !chainOrder.includes(item.id));
    // A chain order newer than the array only wins when nothing was
    // reordered since: fold once, then forget the chain ever existed.
    providers = [...inChain, ...rest];
  }
  const merged: Settings = {
    ...DEFAULT_SETTINGS,
    ...parsed,
    ocrBackend: parsed.ocrBackend ?? (parsed.ocrLanguage && parsed.ocrLanguage!=="auto" ? "windows" : DEFAULT_SETTINGS.ocrBackend),
    providers,
    hotkeys: { ...DEFAULT_SETTINGS.hotkeys, ...(parsed.hotkeys ?? {}) },
  };
  delete (merged as any).ai;
  delete (merged as any).services;
  delete (merged as any).parallel;
  delete (merged as any).chain;
  delete (merged as any).closeToTray;
  for (const item of providers) delete (item as any).compare;
  return merged;
}

export async function loadSettings(): Promise<void> {
  try {
    const raw = await Storage.getItem(KEY);
    if (raw !== null && raw !== undefined) {
      const merged = await decodeSettings(raw);
      const old = JSON.parse(raw);
      if (!old.sealed && (old.services || old.ai || old.providers?.some((p: ProviderInstance) => Object.values(p.fields ?? {}).some(Boolean)))) {
        // Back up legacy data only after successful validation, before the first migration write.
        if (!(await Storage.getItem("settings.legacyBackup"))) {
          await Storage.setItem("settings.legacyBackup", await Sys.protect(raw, false));
        }
      }
      if (merged.ocrBackend === "small" && !(await smallModel.inspect())) {
        merged.ocrBackend = "tiny";
        smallModel.error.set("未找到完整的 Small 模型，已改用 Tiny");
      }
      restrictNetwork(merged.localOnly);
      settings.set(merged);
    }
    writable = true;
    if (!raw || JSON.parse(raw).sealed) persisted = JSON.stringify(settings());
  } catch {
    writable = false;
    storageWarning.set("配置读取失败，已暂停保存和翻译以保护原数据。请检查配置后重新启动。");
  }
  settingsLoaded.set(true);
}

export function saveSettings(next: Settings): void {
  if (next.localOnly && !settings().localOnly) smallModel.cancel();
  if (next.localOnly !== settings().localOnly || next.privateMode !== settings().privateMode) {
    restrictNetwork(next.localOnly);
    clearCache();
  }
  settings.set(next);
}

export function patchSettings(patch: Partial<Settings>): void {
  saveSettings({ ...settings(), ...patch });
}

// ---------- Provider instance operations ----------

export function patchProvider(id: string, patch: Partial<ProviderInstance>): void {
  const next = settings().providers.map((item) => (item.id === id ? { ...item, ...patch, fields: { ...item.fields, ...(patch.fields ?? {}) } } : item));
  saveSettings({ ...settings(), providers: next });
}

export function patchProviderField(id: string, key: string, value: string): void {
  const next = settings().providers.map((item) => (item.id === id ? { ...item, fields: { ...item.fields, ...(["endpoint", "apiKey"].includes(key) ? { modelCatalog: "" } : {}), [key]: value } } : item));
  saveSettings({ ...settings(), providers: next });
}

export function addProviderInstance(kind: string, name: string, fields: Record<string, string> = {}): ProviderInstance {
  const id = `${kind}-${Date.now().toString(36)}`;
  const schema = schemaOf(kind);
  const item: ProviderInstance = {
    id,
    kind,
    name,
    enabled: false,
    fields,
    format: schema?.aiFormats?.[0],
    temperature: 0.3,
    stream: true,
  };
  saveSettings({ ...settings(), providers: [...settings().providers, item] });
  return item;
}

export function removeProvider(id: string): void {
  saveSettings({
    ...settings(),
    providers: settings().providers.filter((item) => item.id !== id),
  });
}

/** Moves one instance within the providers array — the priority order. */
export function moveProvider(id: string, delta: number): void {
  const providers = [...settings().providers];
  const index = providers.findIndex((item) => item.id === id);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= providers.length) return;
  const [item] = providers.splice(index, 1);
  providers.splice(target, 0, item);
  saveSettings({ ...settings(), providers });
}

/** Moves one instance to an exact array index (drag-and-drop commit). */
export function moveProviderTo(id: string, target: number): void {
  const providers = [...settings().providers];
  const index = providers.findIndex((item) => item.id === id);
  if (index < 0) return;
  const [item] = providers.splice(index, 1);
  const clamped = Math.max(0, Math.min(providers.length, target));
  providers.splice(clamped, 0, item);
  saveSettings({ ...settings(), providers });
}

export function setProviderEnabled(id: string, enabled: boolean): void {
  const providers = settings().providers.map((item) => (item.id === id ? { ...item, enabled } : item));
  saveSettings({ ...settings(), providers });
}

// Persist every change once startup finished loading.
effect(() => {
  if (!settingsLoaded() || !writable) return;
  const next = settings();
  if (!pending && !writing && JSON.stringify(next) === persisted) return;
  pending = next;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void flushSettings(), 180);
});
export function settingsAvailable() { return writable; }

// The plugin runtime's view of the provider list. It cannot import this
// module (the import cycle back through the catalog wedges module init,
// and release builds reject dynamic imports of anything not bundled), so
// the two pieces it needs are wired here where both already live.
bindSettingsBridge({
  getProviders: () => settings().providers,
  saveProviders: (providers) => saveSettings({ ...settings(), providers }),
});
