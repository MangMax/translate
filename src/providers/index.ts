// The provider registry: every channel the app knows, keyed by instance id.
// Web and keyed channels are the catalog's singletons; AI channels are
// built from the user's instances. Both kinds are the same Provider shape —
// one list feeds the chain, the comparison and the settings page.
import { settings, type ProviderInstance } from "../settings";
import { createAiProvider } from "./ai";
import { pluginSchemaOf, schemaOf } from "./catalog";
import { baiduProvider, deeplProvider, libreProvider } from "./keyed";
import type { Provider } from "./types";
import { bingProvider, googleProvider, mymemoryProvider, transmartProvider } from "./web";
import { createPluginProvider } from "../plugins/runtime";

const builtinsByKind: Record<string, Provider> = {
  google: googleProvider,
  bing: bingProvider,
  mymemory: mymemoryProvider,
  transmart: transmartProvider,
  libre: libreProvider,
  deepl: deeplProvider,
  baidu: baiduProvider,
};

function instanceProvider(instance: ProviderInstance): Provider | undefined {
  const schema = schemaOf(instance.kind);
  if (!schema) return undefined;
  if (schema.type === "ai") return createAiProvider(instance);
  const plugin = pluginSchemaOf(instance.kind);
  if (plugin) {
    return {
      ...createPluginProvider(plugin, instance),
      // Display fields the user edits (name, icon) live on the instance —
      // the runtime carries it so the panel and settings read them.
      id: instance.id,
      instance,
    };
  }
  const builtin = builtinsByKind[instance.kind];
  if (!builtin) return undefined;
  return {
    ...builtin,
    id: instance.id,
    instance,
    // Web channels work keyless; keyed ones defer to their own ready(),
    // except that a disabled instance is never ready regardless.
    ready: () => instance.enabled && builtin.ready(),
  };
}

/** Every provider instance as a runtime, in settings order. Reading
 * `settings()` makes this reactive — callers in reactive regions must be
 * deliberate about it. */
export function allProviders(): Provider[] {
  return settings()
    .providers.map((instance) => instanceProvider(instance))
    .filter((provider): provider is Provider => Boolean(provider));
}

export function providerById(id: string): Provider | undefined {
  return allProviders().find((provider) => provider.id === id);
}

/** Providers usable right now (enabled, configured where keys are needed). */
export function readyProviders(): Provider[] {
  return allProviders().filter((provider) => provider.ready());
}

/** The priority order: enabled, ready instances in array order. Every one
 * queries in parallel; the first success in this order answers. */
export function orderedProviders(): Provider[] {
  return allProviders().filter((provider) => provider.instance?.enabled === true && provider.ready());
}

/** Legacy static list used by the settings page before the unification;
 * kept for tests that enumerate the catalog's keyless channels. */
export function chainProviders(): Provider[] {
  return orderedProviders();
}

/** Legacy alias: the comparison set is the priority order itself. */
export function compareProviders(): Provider[] {
  return orderedProviders();
}

/** Legacy static list used by the settings page before the unification;
 * kept for tests that enumerate the catalog's keyless channels. */
export function builtinProviders(): Provider[] {
  return Object.values(builtinsByKind);
}
