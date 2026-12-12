import { Sys } from "app-native";
import { signal } from "nsh";

type ModelApi = Pick<typeof Sys, "smallOcrReady" | "installSmallOcr" | "smallOcrProgress" | "cancelSmallOcr">;

// Shared across settings page remounts. Only a user action labelled "下载" may start a transfer.
export function createSmallModel(api: ModelApi) {
  const ready = signal<boolean | null>(null);
  const busy = signal(false);
  const progress = signal<number | null>(null);
  const error = signal("");
  const cancelling = signal(false);
  let revision = 0;
  async function inspect() {
    const ticket = revision;
    const found = await api.smallOcrReady().catch(() => false);
    if (ticket === revision) ready.set(found);
    return found;
  }
  function cancel() {
    error.set("");
    if (!busy() || cancelling()) return;
    cancelling.set(true);
    api.cancelSmallOcr();
  }
  async function select(allowDownload: boolean, localOnly: () => boolean, activate: () => void) {
    if (busy()) return;
    revision++;
    error.set("");
    busy.set(true);
    let timer: ReturnType<typeof setInterval> | undefined;
    try {
      if (!await inspect()) {
        if (cancelling()) return;
        if (localOnly()) {
          error.set("纯本地模式下无法下载 Small");
          return;
        }
        if (!allowDownload) {
          error.set("未找到完整的 Small 模型，请重新下载");
          return;
        }
        progress.set(0);
        timer = setInterval(() => progress.set(api.smallOcrProgress()), 250);
        await api.installSmallOcr();
        if (!await inspect()) throw new Error("Small 校验失败，请重试");
      }
      if (!cancelling()) activate();
    } catch (e) {
      if (!cancelling()) error.set(String(e).replace(/^Error: /, ""));
    } finally {
      if (timer !== undefined) clearInterval(timer);
      revision++;
      busy.set(false);
      progress.set(null);
      cancelling.set(false);
    }
  }
  return { ready, busy, progress, error, cancelling, inspect, select, cancel };
}

export const smallModel = createSmallModel(Sys);
