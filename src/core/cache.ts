import type { TranslateResult } from "../providers/types";

type Job = { controller: AbortController; listeners: Set<(text: string) => void>; result: Promise<TranslateResult> };
const completed = new Map<string, TranslateResult>();
const live = new Map<string, Job>();
const failures = new Map<string, { count: number; until: number }>();

export function clearCache() {
  completed.clear();
  failures.clear();
  for (const job of live.values()) job.controller.abort();
  live.clear();
}

export function cooling(id: string) { return (failures.get(id)?.until ?? 0) > Date.now(); }

export function acquire(key: string, id: string, bypass: boolean, privateRun: boolean,
  listen: (text: string) => void, start: (signal: AbortSignal, emit: (text: string) => void) => Promise<TranslateResult>) {
  if (!privateRun && !bypass && completed.has(key)) {
    const hit = completed.get(key)!;
    completed.delete(key);
    completed.set(key, hit);
    return { result: Promise.resolve(hit), cached: true, release() {} };
  }
  if (bypass) completed.delete(key);
  let job = live.get(key);
  if (!job) {
    const controller = new AbortController();
    const listeners = new Set<(text: string) => void>();
    const result = Promise.resolve().then(() => start(controller.signal, t => {
      if (!controller.signal.aborted) for (const notify of listeners) notify(t);
    })).then(value => {
      if (!controller.signal.aborted) {
        failures.delete(id);
        if (!privateRun && key.length + value.text.length < 32000) {
          completed.set(key, value);
          if (completed.size > 128) completed.delete(completed.keys().next().value!);
        }
      }
      return value;
    }, e => {
      if (!controller.signal.aborted) {
        const count = (failures.get(id)?.count ?? 0) + 1;
        failures.set(id, { count, until: count >= 3 ? Date.now() + 30000 : 0 });
      }
      throw e;
    }).finally(() => { if (live.get(key)?.controller === controller) live.delete(key); });
    job = {controller, listeners, result};
    live.set(key, job);
  }
  const shared = job;
  shared.listeners.add(listen);
  return { result: shared.result, cached: false, release() {
    shared.listeners.delete(listen);
    if (!shared.listeners.size && live.get(key) === shared) {
      live.delete(key);
      shared.controller.abort();
    }
  }};
}
