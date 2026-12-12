import { channelFetch } from "../core/network";
// The plugin runtime: user-installed translation channels, magpie-style.
//
// A plugin is one `.ygtplugin.js` ES module in the app's plugins directory.
// Its `manifest` declares everything declaratively — name, icon site,
// configuration fields, and the HTTP recipe — and two optional hooks
// (`transformRequest` / `transformResponse`) reshape what the recipe
// cannot express. The hooks run inside the embedded QuickJS sandbox of the
// native extension: synchronous, memory- and time-boxed, no network, no
// filesystem. The network itself never leaves the app's own TypeScript —
// this module performs the fetch the recipe describes — which is what
// keeps the sandbox contract simple: plain JSON in, plain JSON out.
//
// Failure philosophy, straight from magpie: a plugin that throws degrades
// to a channel that reports an error for one translation; it can never
// take the app, the other channels, or the settings page down with it.
import { Sys } from "app-native";
import os from "os";
import process from "process";
import { signal } from "nsh";
import { TranslateError, type Provider, type TranslateRequest, type TranslateResult } from "../providers/types";
import { CHANNEL_CATALOG, pluginSchemaOf, registerPluginSchema, unregisterPluginSchema, type ChannelField, type PluginRecipe, type PluginSchema } from "../providers/catalog";
import type { ProviderInstance } from "../settings";

// ---------- Settings bridge ----------

// settings.ts cannot be imported here: it already pulls the catalog, and a
// cycle back would wedge module initialization — and a DYNAMIC import of a
// relative path is rejected outright in release builds, where the runtime
// loads only modules bundled at build time. The app wires the two pieces
// it owns at startup instead.
export interface SettingsBridge {
  getProviders(): ProviderInstance[];
  saveProviders(providers: ProviderInstance[]): void;
}

let settingsBridge: SettingsBridge | null = null;

export function bindSettingsBridge(bridge: SettingsBridge): void {
  settingsBridge = bridge;
}

// ---------- Paths ----------

/** The plugins directory: `plugins` inside the app's own data directory —
 * the host-chosen home of its storage document, so plugin files travel
 * with the rest of the app's state. */
export async function pluginsDir(): Promise<string> {
  if (process.dataDir) return `${process.dataDir}/plugins`;
  // A host without a data directory (never the packaged app): derive the
  // platform's conventional location from the home directory. NSH names
  // platforms as Rust does — "windows", not Node's "win32".
  const home = os.homedir();
  const platform = os.platform();
  if (platform === "windows") {
    return `${home}/AppData/Roaming/com.yiguang.app/plugins`;
  }
  if (platform === "macos") {
    return `${home}/Library/Application Support/com.yiguang.app/plugins`;
  }
  return `${home}/.config/com.yiguang.app/plugins`;
}

const PLUGIN_SUFFIX = ".ygtplugin.js";

// Plugin file IO goes through the native bridge, not TSX fs: the fs
// module is capability-gated in ways a packaged standalone app provably
// still suffers (an empty readdir over a directory with files in it),
// while native code answers to no grant. The files are the app's own
// data either way.
async function readTextFile(path: string): Promise<string> {
  return Sys.readFile(path);
}

async function writeTextFile(path: string, content: string): Promise<void> {
  await Sys.writeFile(path, content);
}

// ---------- Scan state ----------

export interface PluginScanEntry {
  file: string;
  ok: boolean;
  kindName?: string;
  error?: string;
}

/** What the last scan found — the settings page renders failures here so
 * a broken plugin is never silent. */
export const pluginScan = signal<{ done: boolean; entries: PluginScanEntry[] }>({ done: false, entries: [] });

function manifestToSchema(kind: string, manifest: any, hooks: string[], pluginPath: string): PluginSchema {
  const fields: ChannelField[] = Array.isArray(manifest.fields)
    ? manifest.fields
        .filter((field: any) => field && typeof field.key === "string" && typeof field.label === "string")
        .map((field: any) => ({
          key: field.key,
          label: field.label,
          placeholder: typeof field.placeholder === "string" ? field.placeholder : undefined,
          masked: field.masked === true,
          default: typeof field.default === "string" ? field.default : undefined,
        }))
    : [];
  const type = manifest.type === "keyed" ? "keyed" : "web";
  return {
    kind,
    kindName: typeof manifest.kindName === "string" ? manifest.kindName : kind,
    hint: typeof manifest.hint === "string" ? manifest.hint : "插件渠道",
    type,
    website: typeof manifest.website === "string" ? manifest.website : undefined,
    fields,
    deletable: false,
    worksKeyless: manifest.worksKeyless !== false,
    recipe: manifest.recipe as PluginRecipe,
    hooks,
    pluginPath,
  };
}

// ---------- Scan / install / uninstall ----------

export async function inspectPlugin(source: string) {
  const result = JSON.parse(await Sys.validatePlugin(source));
  if (!result.ok) return result;
  if (CHANNEL_CATALOG.some(item => item.kind === result.kind)) throw new Error("插件标识与内置渠道重名");
  if (typeof result.manifest?.recipe?.url !== "string") throw new Error("插件未声明请求地址");
  return result;
}

async function scanOne(path: string, fileName: string, content?: string, readError?: string): Promise<PluginScanEntry> {
  try {
    if (readError) return { file: fileName, ok: false, error: readError };
    const source = content ?? (await readTextFile(path));
    const verdict = await inspectPlugin(source);
    if (!verdict.ok) return { file: fileName, ok: false, error: verdict.error ?? "校验失败" };
    const schema = manifestToSchema(verdict.kind, verdict.manifest, verdict.hooks ?? [], path);
    registerPluginSchema(schema);
    ensureInstance(schema);
    return { file: fileName, ok: true, kindName: schema.kindName };
  } catch (error) {
    return { file: fileName, ok: false, error: String(error).slice(0, 200) };
  }
}

/** Installed plugins own exactly one instance each — `plugin-<kind>` —
 * created on scan/install, removed on uninstall. Singletons, like the
 * built-in web channels: two copies of one recipe answer the same query. */
function ensureInstance(schema: PluginSchema): void {
  if (!settingsBridge) return;
  const id = `plugin-${schema.kind}`;
  if (settingsBridge.getProviders().some((item) => item.id === id)) return;
  const fields: Record<string, string> = {};
  for (const field of schema.fields) {
    if (field.default) fields[field.key] = field.default;
  }
  const item: ProviderInstance = {
    id,
    kind: schema.kind,
    name: "",
    enabled: false,
    fields,
  };
  settingsBridge.saveProviders([...settingsBridge.getProviders(), item]);
}

/** Scans the plugins directory at startup: registers every valid plugin's
 * schema so the provider factory and the settings rows see it. */
export async function scanPlugins(): Promise<void> {
  const entries: PluginScanEntry[] = [];
  let report: Record<string, unknown> = { started: new Date().toISOString() };
  try {
    const dir = await pluginsDir();
    report.dir = dir;
    const listing = JSON.parse(await Sys.listPlugins(dir));
    report.listError = listing.error;
    const files = (listing.files ?? []) as Array<{ name: string; path: string; content?: string; error?: string }>;
    report.names = files.map((file) => file.name);
    for (const file of files) {
      entries.push(await scanOne(file.path, file.name, file.content, file.error));
    }
  } catch (error) {
    report.scanError = String(error).slice(0, 300);
    console.warn("plugin scan failed", error);
  }
  report.entries = entries;
  pluginScan.set({ done: true, entries });
  // The report file doubles as the scan's heartbeat: its existence proves
  // the scan ran, its contents what the scan saw. Written through the
  // native bridge because TSX fs is capability-gated for embedded apps
  // and a diagnostic must not depend on the permission it diagnoses.
  try {
    const dir = String(report.dir ?? (await pluginsDir()));
    await Sys.writeFile(`${dir}/scan-report.json`, JSON.stringify(report, null, 1));
  } catch {
    // Diagnostics are best-effort.
  }
}

export interface InstallResult {
  ok: boolean;
  kindName?: string;
  error?: string;
}

/** Installs a plugin from source text: validates in the sandbox first and
 * only then writes the file — a plugin that cannot compile never reaches
 * disk. An existing plugin of the same kind is replaced (an update). */
export async function installPluginSource(source: string): Promise<InstallResult> {
  try {
    const verdict = await inspectPlugin(source);
    if (!verdict.ok) return { ok: false, error: verdict.error ?? "校验失败" };
    const dir = await pluginsDir();
    const path = `${dir}/${verdict.kind}${PLUGIN_SUFFIX}`;
    await writeTextFile(path, source);
    const schema = manifestToSchema(verdict.kind, verdict.manifest, verdict.hooks ?? [], path);
    registerPluginSchema(schema);
    ensureInstance(schema);
    return { ok: true, kindName: schema.kindName };
  } catch (error) {
    return { ok: false, error: String(error).slice(0, 200) };
  }
}

/** Uninstalls a plugin: file gone, schema unregistered, its instance
 * removed from the priority list. */
export async function uninstallPlugin(kind: string): Promise<void> {
  const schema = pluginSchemaOf(kind);
  unregisterPluginSchema(kind);
  if (schema) {
    try {
      await Sys.deleteFile(schema.pluginPath);
    } catch {
      // Already gone — unregistration still happened.
    }
  }
  settingsBridge?.saveProviders(settingsBridge.getProviders().filter((item) => item.kind !== kind));
}

// ---------- Recipe execution ----------

function interpolate(template: string, request: TranslateRequest, fields: Record<string, string>): string {
  return template.replace(/\{([^{}]+)\}/g, (match, token: string) => {
    if (token === "text") return request.text;
    if (token === "text:uri") return encodeURIComponent(request.text);
    if (token === "from") return request.from;
    if (token === "to") return request.to;
    if (token.startsWith("field.")) return fields[token.slice(6)] ?? "";
    return match;
  });
}

function interpolateDeep(value: unknown, request: TranslateRequest, fields: Record<string, string>): unknown {
  if (typeof value === "string") return interpolate(value, request, fields);
  if (Array.isArray(value)) return value.map((item) => interpolateDeep(item, request, fields));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = interpolateDeep(item, request, fields);
    }
    return out;
  }
  return value;
}

/** Walks a dot path ("data.result.items.0") into a decoded JSON body. */
function dig(body: unknown, path: string): unknown {
  let current = body;
  for (const key of path.split(".")) {
    if (current == null) return undefined;
    if (Array.isArray(current) && /^\d+$/.test(key)) {
      current = current[parseInt(key, 10)];
    } else if (typeof current === "object") {
      current = (current as Record<string, unknown>)[key];
    } else {
      return undefined;
    }
  }
  return current;
}

interface HookOutcome {
  ok: boolean;
  missing?: boolean;
  result?: unknown;
  error?: string;
}

async function callHook(source: string, hook: string, input: unknown): Promise<HookOutcome> {
  try {
    return JSON.parse(await Sys.callPluginHook(source, hook, JSON.stringify(input)));
  } catch (error) {
    return { ok: false, error: String(error).slice(0, 160) };
  }
}

/** Builds the Provider runtime for one installed plugin instance. The
 * sandbox hooks see plain JSON only; the wire work — URL, headers, body,
 * fetch — happens here where failures can carry the channel's name. */
export function createPluginProvider(schema: PluginSchema, instance: ProviderInstance): Provider {
  const ready = () => {
    if (!instance.enabled) return false;
    // A keyed plugin needs every declared field filled; keyless recipes
    // are always ready. Empty field declarations mean nothing to check.
    if (!schema.worksKeyless) {
      return schema.fields.every((field) => (instance.fields[field.key] ?? "").trim().length > 0);
    }
    return true;
  };
  return {
    id: instance.id,
    name: schema.kindName,
    hint: schema.hint,
    instance,
    ready,
    async translate(request: TranslateRequest): Promise<TranslateResult> {
      const recipe = schema.recipe;
      const fields = instance.fields ?? {};
      // The recipe builds the request baseline; transformRequest may then
      // override any piece of it — the hook input documents exactly what
      // the wire will carry unless the hook objects.
      let method = (recipe.method ?? "GET").toUpperCase();
      const query = { ...(recipe.query ?? {}) };
      const headers: Record<string, string> = {};
      for (const [key, template] of Object.entries(recipe.headers ?? {})) {
        headers[key] = interpolate(template, request, fields);
      }
      let url = interpolate(recipe.url, request, fields);
      const queryPairs = Object.entries(query).map(([key, template]) => [key, interpolate(template, request, fields)] as const);
      if (queryPairs.length > 0) {
        const search = queryPairs.map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join("&");
        url += (url.includes("?") ? "&" : "?") + search;
      }
      let bodyText: string | undefined;
      if (recipe.bodyTemplate != null && method !== "GET") {
        const materialized = interpolateDeep(recipe.bodyTemplate, request, fields);
        bodyText = typeof materialized === "string" ? materialized : JSON.stringify(materialized);
        if (!Object.keys(headers).some((key) => key.toLowerCase() === "content-type") && typeof recipe.bodyTemplate !== "string") {
          headers["Content-Type"] = "application/json";
        }
      }
      let source: string;
      try {
        source = await readTextFile(schema.pluginPath);
      } catch {
        throw new TranslateError(instance.id, "插件文件丢失——请重新安装");
      }
      const requestHook = await callHook(source, "transformRequest", { method, url, headers, body: bodyText ?? null, text: request.text, from: request.from, to: request.to });
      if (requestHook.ok && requestHook.result && typeof requestHook.result === "object") {
        const override = requestHook.result as Record<string, unknown>;
        if (typeof override.method === "string") method = override.method.toUpperCase();
        if (typeof override.url === "string") url = override.url;
        if (override.headers && typeof override.headers === "object") {
          for (const [key, value] of Object.entries(override.headers as Record<string, unknown>)) {
            headers[key] = String(value);
          }
        }
        if (typeof override.body === "string") bodyText = override.body;
      }
      let response: Response;
      try {
        response = await channelFetch(url, {
          method,
          headers,
          body: method === "GET" ? undefined : bodyText,
          signal: request.signal,
        });
      } catch (error) {
        throw new TranslateError(instance.id, `网络请求失败: ${String(error).slice(0, 120)}`);
      }
      if (!response.ok) {
        const snippet = await response.text().catch(() => "");
        throw new TranslateError(instance.id, `HTTP ${response.status}: ${snippet.slice(0, 160)}`);
      }
      const raw = await response.text();
      let body: unknown = null;
      try {
        body = JSON.parse(raw);
      } catch {
        body = raw;
      }
      // transformResponse wins over the declarative extraction when the
      // plugin ships it — a hook result of a plain string is the text, an
      // object carries text plus extras. A hook that throws degrades to
      // the recipe extraction rather than failing the translation.
      const responseHook = await callHook(source, "transformResponse", { status: response.status, body, raw: typeof body === "string" ? body : undefined, text: request.text, from: request.from, to: request.to });
      if (responseHook.ok && !responseHook.missing && responseHook.result != null) {
        const result = responseHook.result;
        if (typeof result === "string" && result.trim()) {
          return { text: result.trim() };
        }
        if (result && typeof result === "object") {
          const out = result as Record<string, unknown>;
          if (typeof out.error === "string" && out.error) {
            throw new TranslateError(instance.id, out.error.slice(0, 160));
          }
          if (typeof out.text === "string" && out.text.trim()) {
            return {
              text: out.text.trim(),
              detected: typeof out.detected === "string" ? out.detected : undefined,
            };
          }
        }
        // A present-but-useless hook result falls through to extraction.
      }
      if (!recipe.extract) {
        throw new TranslateError(instance.id, responseHook.ok === false ? `插件钩子失败: ${responseHook.error ?? "未知错误"}` : "插件未提供提取路径，也没有可用的 transformResponse 钩子");
      }
      const extracted = dig(body, recipe.extract);
      if (typeof extracted !== "string" || !extracted.trim()) {
        throw new TranslateError(instance.id, `提取路径 ${recipe.extract} 未命中文本`);
      }
      const detectedPath = recipe.extractDetected ? dig(body, recipe.extractDetected) : undefined;
      return {
        text: extracted.trim(),
        detected: typeof detectedPath === "string" ? detectedPath : undefined,
      };
    },
  };
}
