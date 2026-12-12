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
  /** Joins the comparison view in the translation panel. */
  compare: boolean;
  /** Kind-specific configuration values (keys, endpoints, model…). */
  fields: Record<string, string>;
  /** AI wire protocol; defaults to the kind's own. */
  format?: AiWireFormat;
  systemPrompt?: string;
  promptTemplate?: string;
  temperature?: number;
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
  };
  launchAtLogin: boolean;
  closeToTray: boolean;
  incremental: boolean;
  ocrLanguage: string;
  ocrLineBreaks: boolean;
  theme: "system" | "light" | "dark";
  /** Translation panel width in points; the user resizes the framed window
   *  and the shell restores the width on the next summon. Height stays
   *  content-driven. */
  panelWidth: number;
}

function webInstance(kind: string, enabled: boolean, compare: boolean): ProviderInstance {
  return { id: kind, kind, name: "", enabled, compare, fields: {} };
}

const DEFAULT_PROVIDERS: ProviderInstance[] = [
  webInstance("google", true, true),
  webInstance("bing", false, false),
  webInstance("mymemory", true, true),
  webInstance("transmart", true, false),
  webInstance("deepl", false, false),
  webInstance("baidu", false, false),
  webInstance("libre", false, false),
  {
    id: "ai-openai",
    kind: "openai",
    name: "OpenAI 兼容",
    enabled: false,
    compare: false,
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
  },
  launchAtLogin: false,
  closeToTray: true,
  incremental: true,
  ocrLanguage: "auto",
  ocrLineBreaks: true,
  theme: "system",
  panelWidth: 560,
};

export const settings = signal<Settings>(DEFAULT_SETTINGS, { equals: false });
export const settingsLoaded = signal(false);

const KEY = "settings";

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
  stream?: boolean;
  enabled?: boolean;
}

function migrateLegacy(parsed: any): ProviderInstance[] | null {
  const hasLegacy = Array.isArray(parsed.ai) || parsed.services;
  if (!hasLegacy) return null;
  const parallel: string[] = Array.isArray(parsed.parallel) ? parsed.parallel : ["google", "mymemory"];
  const chain: string[] = Array.isArray(parsed.chain) ? parsed.chain : ["google", "mymemory", "transmart"];
  const services = parsed.services ?? {};
  const out: ProviderInstance[] = [];
  const push = (kind: string, fields: Record<string, string>) => {
    out.push({
      id: kind,
      kind,
      name: "",
      enabled: chain.includes(kind),
      compare: parallel.includes(kind),
      fields,
    });
  };
  push("google", {});
  push("bing", {});
  push("mymemory", {});
  push("transmart", {});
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
      compare: parallel.includes(legacy.id),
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
  return list.map((item) => ({
    ...item,
    fields: item.fields ?? {},
    temperature: typeof item.temperature === "number" ? item.temperature : item.kind === "openai" || item.kind === "anthropic" || item.kind === "gemini" ? 0.3 : undefined,
  }));
}

export async function loadSettings(): Promise<void> {
  try {
    const raw = await Storage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as any;
      const migrated = migrateLegacy(parsed);
      let providers = migrated ?? (Array.isArray(parsed.providers) ? normalizeProviders(parsed.providers) : DEFAULT_PROVIDERS);
      // v2 → v3: the chain id list folds into the array order — chain
      // members first in chain order, everything else after in place.
      if (Array.isArray(parsed.chain)) {
        const chainOrder: string[] = parsed.chain;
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
        providers,
        hotkeys: { ...DEFAULT_SETTINGS.hotkeys, ...(parsed.hotkeys ?? {}) },
      };
      delete (merged as any).ai;
      delete (merged as any).services;
      delete (merged as any).parallel;
      delete (merged as any).chain;
      settings.set(merged);
    }
  } catch (error) {
    console.warn("settings load failed", error);
  }
  settingsLoaded.set(true);
}

export function saveSettings(next: Settings): void {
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
  const next = settings().providers.map((item) => (item.id === id ? { ...item, fields: { ...item.fields, [key]: value } } : item));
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
    compare: false,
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

export function setProviderCompare(id: string, compare: boolean): void {
  const providers = settings().providers.map((item) => (item.id === id ? { ...item, compare } : item));
  saveSettings({ ...settings(), providers });
}

// Persist every change once startup finished loading.
effect(() => {
  if (!settingsLoaded()) return;
  const value = JSON.stringify(settings());
  void Storage.setItem(KEY, value).catch((error) => console.warn("settings save failed", error));
});

// The plugin runtime's view of the provider list. It cannot import this
// module (the import cycle back through the catalog wedges module init,
// and release builds reject dynamic imports of anything not bundled), so
// the two pieces it needs are wired here where both already live.
bindSettingsBridge({
  getProviders: () => settings().providers,
  saveProviders: (providers) => saveSettings({ ...settings(), providers }),
});
