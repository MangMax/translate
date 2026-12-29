import type { ProviderInstance } from "../settings";
import { inferCapabilities, type ModelInfo } from "./ai";
import { schemaOf } from "./catalog";
import { isLoopback } from "../core/network";

export type Purpose = "vision" | "speech" | "phonetic";
const parsed = new WeakMap<ProviderInstance, ModelInfo[]>();
export function catalogFor(item: ProviderInstance) {
  const cached = parsed.get(item);
  if (cached) return cached;
  let list: ModelInfo[] = [];
  try {
    const data = JSON.parse(item.fields.modelCatalog || "[]");
    if (Array.isArray(data)) list = data.filter(m => m?.id && Array.isArray(m.inputModalities) && Array.isArray(m.outputModalities));
  } catch { /* recover from a stale optional catalog */ }
  const current = item.fields.model?.trim();
  if (current && !list.some(m => m.id === current)) list.push(inferCapabilities(current));
  parsed.set(item,list);
  return list;
}
export function supports(info: ModelInfo, use: Purpose, format?: string) {
  const input = info.inputModalities, output = info.outputModalities;
  if (!input.includes("text")) return false;
  if (use === "speech") return !info.unreportedOutput && output.includes("audio") && (format === "openai" || format === "google");
  return output.includes("text") && (use !== "vision" || input.includes("image"));
}
export function textModel(item: ProviderInstance) {
  const info = catalogFor(item).find(m => m.id === item.fields.model?.trim());
  return Boolean(info && supports(info, "phonetic"));
}
export function taskModels(providers: ProviderInstance[], use: Purpose, local: boolean) {
  return providers.flatMap(item => {
    if (!item.enabled || !item.fields.endpoint || schemaOf(item.kind)?.type !== "ai" ||
        (local && !isLoopback(item.fields.endpoint))) return [];
    return catalogFor(item).filter(info => supports(info, use, item.format)).map(info => ({
      value: JSON.stringify([item.id,info.id]),
      label: (item.name || item.kind) + " · " + info.id,
      info, item
    }));
  });
}
export function resolveTask(providers: ProviderInstance[], use: Purpose, ref: string, local: boolean) {
  const selected = taskModels(providers, use, local).find(x => x.value === ref ||
    (ref === x.item.id && x.info.id === x.item.fields.model));
  if (!selected) throw new Error("模型不可用，请重新拉取模型列表并检查能力与本地模式");
  const { item, info } = selected;
  return { ...item, fields: { ...item.fields, model: info.id }, stream:false,
    systemPrompt:"", promptTemplate:"", temperature:0, reasoningEffort: undefined };
}
