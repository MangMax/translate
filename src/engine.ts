import { signal, type Signal } from "nsh";
import { detectScript, normalizeTag, resolveTarget } from "./languages";
import { latinLanguage } from "./core/detection";
import { acquire, cooling } from "./core/cache";
import { query } from "./core/scheduler";
import { orderedProviders } from "./providers";
import type { TranslateResult } from "./providers/types";
import { schemaOf } from "./providers/catalog";
import { settings } from "./settings";

export type TranslateStatus = "idle" | "loading" | "streaming" | "done" | "error" | "cancelled";
export interface ChannelEntry extends TranslateResult {
  id: string;
  name: string;
  status: TranslateStatus;
  error?: string;
  elapsed?: number;
  cached?: boolean;
}
export interface TranslationHandle {
  source: Signal<string>;
  target: Signal<string>;
  status: Signal<TranslateStatus>;
  error: Signal<string | null>;
  entries: Signal<ChannelEntry[]>;
  start(id: string): void;
  cancel(id?: string): void;
}
export interface TranslateOptions {
  text: string;
  from?: string;
  to?: string;
  providerId?: string;
  action?: string;
  onComplete?: (row:ChannelEntry,from:string,to:string)=>void;
}

export function translate(options: TranslateOptions, available = orderedProviders()): TranslationHandle {
  const prefs = settings();
  const text = options.text.trim();
  const explicit = options.from && options.from !== "auto";
  const source = signal(explicit ? normalizeTag(options.from!) : detectScript(text) ?? latinLanguage(text.slice(0,2000)) ?? "auto");
  const target = signal(options.to ? normalizeTag(options.to) : resolveTarget(source() === "auto" ? "en" : source(), prefs.ownLanguage, prefs.foreignLanguage));
  const enhanced = options.action && options.action !== "translate";
  const channels = available.filter(p=>(!options.providerId || options.providerId===p.id) &&
    (!enhanced || (p.instance && schemaOf(p.instance.kind)?.type==="ai")));
  let saved=false;
  const status = signal<TranslateStatus>("idle");
  const error = signal<string | null>(null);
  const entries = signal<ChannelEntry[]>([]);
  const running = new Map<string, () => void>();
  let disposed = false;
  let resolved = Boolean(explicit);
  let rows: ChannelEntry[] = [];
  const update = (index: number, next: Partial<ChannelEntry>) => {
    rows[index] = { ...rows[index], ...next };
    entries.set([...rows]);
    const has = (state: TranslateStatus) => rows.some(r => r.status === state);
    status.set(has("streaming") ? "streaming" : has("loading") ? "loading" : has("done") ? "done" : has("error") ? "error" : "idle");
  };
  function stop(id?: string) {
    if (!id) disposed = true;
    for (const [key, cancel] of running) if (!id || key === id) {
      cancel();
      running.delete(key);
      update(rows.findIndex(r => r.id === key), {status:"cancelled", text:""});
    }
  }
  function begin() {
    if (!text || disposed) return;
    if (!enhanced && source() === target()) {
      rows = [{ id: "original", name: "原文（源语言与目标相同）", text, status:"done" }];
      update(0,{});
      return;
    }
    if (!channels.length) {
      status.set("error");
      error.set(enhanced ? "请在翻译渠道中启用 AI 模型" : "没有可用的翻译渠道，请检查渠道设置和本地模式");
      return;
    }
    rows = channels.map(p => ({id:p.id, name:p.name, text:"", status:"idle"}));
    entries.set([...rows]);
    if (prefs.mode === "parallel") channels.forEach((_,i) => void start(i));
    else void start(0);
  }
  async function start(index: number, manual = false) {
    const p = channels[index];
    if (disposed || !p || running.has(p.id) || rows[index]?.id !== p.id) return;
    const from = source(), to = target(), when = Date.now();
    const identity = p.instance && { ...p.instance, fields: {...p.instance.fields, modelCatalog:undefined}, icon: undefined, name: undefined };
    const key = JSON.stringify([p.id, identity, text, from, to, options.action,
      options.action === "custom" ? prefs.customAction : undefined,
      p.instance && schemaOf(p.instance.kind)?.type === "ai" ? prefs.glossary : undefined,
      prefs.localOnly, prefs.privateMode]);
    const fallback = () => {
      if (!manual && prefs.mode === "priority" && rows[index+1]?.status === "idle" && !rows.some(r => r.status === "done")) void start(index+1);
    };
    if (!manual && cooling(p.id)) {
      update(index,{status:"error",error:"连续请求失败，暂缓 30 秒，可手动重试"});
      fallback();
      return;
    }
    rows[index] = { id:p.id, name:p.name, text:"", status:"loading" };
    update(index,{});
    let active = true;
    const job = acquire(key,p.id,manual,prefs.privateMode,
      partial => { if (active) update(index,{text:partial,status:"streaming"}); },
      (signal,onDelta) => query(p,{text,from,to,signal,onDelta,action:options.action,customAction:prefs.customAction,glossary:prefs.glossary},prefs.timeoutSeconds*1000));
    running.set(p.id, () => { active = false; job.release(); });
    try {
      const value = await job.result;
      if (!active) return;
      if (value.detected && value.detected !== "auto" && !resolved) {
        resolved = true;
        source.set(normalizeTag(value.detected));
        const proper = resolveTarget(source(), prefs.ownLanguage, prefs.foreignLanguage);
        if (!options.to && proper !== to) {
          for (const cancel of running.values()) cancel();
          running.clear();
          target.set(proper);
          begin();
          return;
        }
      }
      update(index,{...value, status:"done",elapsed:Date.now()-when,cached:job.cached});
    } catch (e) {
      if (!active) return;
      update(index,{status:"error",text:"",error:(e instanceof Error ? e.message : String(e)).slice(0,160), elapsed:Date.now()-when});
      fallback();
    } finally {
      if (active) running.delete(p.id);
      const winner = rows.find(row=> row.status==="done");
      if (active && !saved && !disposed && !running.size && winner) {
        saved=true;
        options.onComplete?.(winner,source(),target());
      }
    }
  }
  begin();
  return {source,target,status,error,entries,cancel:stop,start:id => void start(channels.findIndex(p => p.id === id),true)};
}
