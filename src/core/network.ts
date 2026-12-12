// Enforce policy at the outgoing request, including plugin URL rewrites.
let localOnly=false;
const requests = new Set<AbortController>();

export function isLoopback(value:string) {
  try {
    const url=new URL(value);
    return ["http:","https:"].includes(url.protocol) && !url.username && !url.password &&
      ["127.0.0.1","[::1]","localhost"].includes(url.hostname.toLowerCase());
  } catch { return false; }
}
export function restrictNetwork(local:boolean) {
  localOnly=local;
  if (local) for (const ctrl of requests) ctrl.abort();
}
export async function channelFetch(url:string, init:RequestInit={}) {
  if (localOnly && !isLoopback(url)) throw new Error("纯本地模式只允许本机服务");
  const ctrl=new AbortController();
  const stop=()=>ctrl.abort();
  if (init.signal?.aborted) stop();
  init.signal?.addEventListener("abort",stop);
  requests.add(ctrl);
  try {
    return await fetch(url,{...init,signal:ctrl.signal,redirect:localOnly?"error":init.redirect??"follow"});
  } catch (error) {
    if (ctrl.signal.aborted) throw new Error("请求已停止");
    throw error;
  } finally {
    requests.delete(ctrl);
    // Keep parent cancellation connected during response body streaming.
  }
}
