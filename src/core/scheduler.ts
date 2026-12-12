import { chunkText } from "./chunks";
import type { Provider, TranslateRequest, TranslateResult } from "../providers/types";

export async function requestOnce(provider: Provider, req: TranslateRequest, timeout: number) {
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const abort = () => ctrl.abort();
  if (req.signal?.aborted) throw new Error("已停止");
  req.signal?.addEventListener("abort", abort);
  try {
    const interrupted = new Promise<never>((_, reject) => {
      ctrl.signal.addEventListener("abort", () => reject(new Error(req.signal?.aborted ? "已停止" : "请求超时")));
      timer = setTimeout(abort, timeout);
    });
    const result = await Promise.race([interrupted, provider.translate({ ...req, signal: ctrl.signal,
      onDelta: t => { if (!ctrl.signal.aborted) req.onDelta?.(t); }
    })]);
    if (!result.text?.trim()) throw new Error("空译文");
    return result;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    req.signal?.removeEventListener("abort", abort);
  }
}

export async function query(provider: Provider, req: TranslateRequest, timeout: number) {
  const parts: TranslateResult[] = [];
  for (const text of chunkText(req.text, provider.id === "mymemory" ? 160 : 3800)) {
    if (req.signal?.aborted) throw new Error("已停止");
    const before = parts.map(p => p.text);
    let started = false;
    const next = () => requestOnce(provider, { ...req, text, onDelta(t) {
      started = true;
      req.onDelta?.([...before,t].join("\n"));
    }}, timeout);
    try { parts.push(await next()); }
    catch (error) {
      // Retry only transient errors on unmetered built-ins, before any output.
      if (started || !["google","transmart","bing"].includes(provider.id) ||
          !/HTTP 50[234]|network|网络/i.test(String(error))) throw error;
      await new Promise(r => setTimeout(r, 300));
      parts.push(await next());
    }
  }
  return {
    text: parts.map(p => p.text).join("\n").trim(),
    detected: parts.find(p => p.detected)?.detected,
    sentences: parts.flatMap(p => p.sentences ?? []),
    romanization: parts.map(p => p.romanization).filter(Boolean).join(" "),
    sourceRomanization: parts.map(p => p.sourceRomanization).filter(Boolean).join(" "),
  };
}
