// Application self-update controller backed by NSH's built-in `nsh/updater`.
// Signature verification (Ed25519), SHA-256 checks, zstd delta patches,
// resumable downloads and atomic Windows replacement are all handled by NSH;
// this module provides reactive state, Chinese status text and privacy guards.
import { openUrl, signal } from "nsh";
import {
  checkForUpdate,
  downloadUpdate,
  installAndRestart,
  installOnQuit,
  shellInfo,
  type AppUpdate,
  type DownloadUpdateOptions,
  type ShellInfo,
  type UpdateCheckOptions,
  type UpdateProgress,
} from "nsh/updater";
import { patchSettings, settings } from "../settings";

export const APP_VERSION = "1.3.0";
export const RELEASES_URL = "https://github.com/MangMax/translate/releases";

export type UpdaterStatus =
  | "idle"
  | "checking"
  | "up-to-date"
  | "available"
  | "downloading"
  | "ready"
  | "staged-on-quit"
  | "installing"
  | "error"
  | "unsupported";

export interface UpdaterState {
  status: UpdaterStatus;
  update: AppUpdate | null;
  received: number;
  total: number | null;
  error: string;
}

export interface UpdaterApi {
  checkForUpdate: (options?: UpdateCheckOptions | null) => Promise<AppUpdate | null>;
  downloadUpdate: (
    onProgress?: ((progress: UpdateProgress) => void) | null,
    options?: DownloadUpdateOptions | null,
  ) => Promise<void>;
  installAndRestart: () => Promise<void>;
  installOnQuit: () => Promise<void>;
  shellInfo: () => ShellInfo;
  openUrl: (url: string) => Promise<{ opened: boolean }>;
}

const DEFAULT_API: UpdaterApi = {
  checkForUpdate,
  downloadUpdate,
  installAndRestart,
  installOnQuit,
  shellInfo,
  openUrl,
};

let api: UpdaterApi = DEFAULT_API;
let downloadController: AbortController | null = null;
let inFlightCheck: Promise<AppUpdate | null> | null = null;

const INITIAL_STATE: UpdaterState = {
  status: "idle",
  update: null,
  received: 0,
  total: null,
  error: "",
};

export const updaterState = signal<UpdaterState>(INITIAL_STATE);

/** Test-only hook to inject a fake NSH updater backend. */
export function setUpdaterApiForTest(next: UpdaterApi | null): void {
  downloadController?.abort();
  downloadController = null;
  inFlightCheck = null;
  api = next ?? DEFAULT_API;
  updaterState.set(INITIAL_STATE);
}

/** Reads NSH shell info defensively so dev/headless environments never throw. */
export function readShellInfo(): ShellInfo | null {
  try {
    return api.shellInfo();
  } catch {
    return null;
  }
}

/** Display version: packaged shell version when available, else bundled constant. */
export function currentAppVersion(): string {
  return readShellInfo()?.version || APP_VERSION;
}

/** Whether the running process is a packaged build capable of self-updating. */
export function updaterSupported(): boolean {
  return Boolean(readShellInfo()?.version);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

function formatError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  const text = raw.trim();
  if (!text) return "检查或下载更新失败，请稍后重试。";
  if (/signature|manifest/i.test(text)) return `更新清单校验失败：${text}`;
  if (/network|connect|timeout|dns|tls|http|404|403|502|503/i.test(text)) {
    return `无法连接 GitHub Releases：${text}`;
  }
  return text;
}

/** Checks GitHub Releases for a newer signed version.
 * Quiet checks are silent on error/up-to-date/skipped versions and are skipped
 * entirely when pure-local mode, private mode or auto-check is off. */
export async function checkAppUpdate(options?: { quiet?: boolean }): Promise<AppUpdate | null> {
  const quiet = Boolean(options?.quiet);
  const current = updaterState();
  if (current.status === "downloading" || current.status === "installing") {
    return current.update;
  }
  if (inFlightCheck) return inFlightCheck;

  const cfg = settings();
  if (quiet) {
    if (cfg.localOnly || cfg.privateMode || !cfg.autoCheckUpdate) return null;
    if (!updaterSupported()) return null;
  } else {
    if (cfg.localOnly) {
      updaterState.set({
        status: "error",
        update: null,
        received: 0,
        total: null,
        error: "纯本地模式下已禁用联网检查更新，可关闭纯本地模式后再试。",
      });
      return null;
    }
    if (!updaterSupported()) {
      updaterState.set({
        status: "unsupported",
        update: null,
        received: 0,
        total: null,
        error: "",
      });
      return null;
    }
  }

  if (!quiet) {
    updaterState.set({
      status: "checking",
      update: current.update,
      received: 0,
      total: null,
      error: "",
    });
  }

  const run = (async () => {
    try {
      const found = await api.checkForUpdate({ locale: "zh-CN" });
      if (!found) {
        if (!quiet) {
          updaterState.set({
            status: "up-to-date",
            update: null,
            received: 0,
            total: null,
            error: "",
          });
        }
        return null;
      }
      if (quiet && settings().skippedUpdateVersion === found.version) {
        return null;
      }
      // If the user already downloaded or staged this exact version, preserve that state.
      const prev = updaterState();
      if (
        prev.update?.version === found.version &&
        (prev.status === "ready" || prev.status === "staged-on-quit")
      ) {
        return found;
      }
      updaterState.set({
        status: "available",
        update: found,
        received: 0,
        total: null,
        error: "",
      });
      return found;
    } catch (err) {
      if (!quiet) {
        updaterState.set({
          status: "error",
          update: null,
          received: 0,
          total: null,
          error: formatError(err),
        });
      }
      return null;
    } finally {
      inFlightCheck = null;
    }
  })();

  inFlightCheck = run;
  return run;
}

/** Downloads the available update with live progress and AbortController cancel. */
export async function downloadAppUpdate(): Promise<boolean> {
  const current = updaterState();
  if (!current.update) return false;
  if (current.status === "downloading" || current.status === "installing") return false;
  if (!current.update.canInstall) {
    await openReleasesPage();
    return false;
  }
  if (settings().localOnly) {
    updaterState.set({
      ...current,
      status: "error",
      error: "纯本地模式下无法下载更新。",
    });
    return false;
  }

  const update = current.update;
  const controller = new AbortController();
  downloadController = controller;
  updaterState.set({
    status: "downloading",
    update,
    received: 0,
    total: null,
    error: "",
  });

  try {
    await api.downloadUpdate(
      (progress) => {
        if (controller.signal.aborted) return;
        updaterState.set({
          status: "downloading",
          update,
          received: progress.received,
          total: progress.total ?? null,
          error: "",
        });
      },
      { signal: controller.signal },
    );
    updaterState.set({
      status: "ready",
      update,
      received: updaterState().received,
      total: updaterState().total,
      error: "",
    });
    return true;
  } catch (err) {
    const aborted =
      controller.signal.aborted ||
      (err instanceof Error && (err.name === "AbortError" || (err as any).code === "ABORT_ERR"));
    if (aborted) {
      updaterState.set({
        status: "available",
        update,
        received: 0,
        total: null,
        error: "",
      });
      return false;
    }
    updaterState.set({
      status: "error",
      update,
      received: 0,
      total: null,
      error: formatError(err),
    });
    return false;
  } finally {
    if (downloadController === controller) downloadController = null;
  }
}

export function cancelAppDownload(): void {
  downloadController?.abort();
}

export async function applyUpdateNow(): Promise<boolean> {
  const current = updaterState();
  if (!current.update || (current.status !== "ready" && current.status !== "staged-on-quit")) {
    return false;
  }
  updaterState.set({ ...current, status: "installing", error: "" });
  try {
    await api.installAndRestart();
    return true;
  } catch (err) {
    updaterState.set({
      ...current,
      status: "error",
      error: formatError(err),
    });
    return false;
  }
}

export async function applyUpdateOnQuit(): Promise<boolean> {
  const current = updaterState();
  if (!current.update || current.status !== "ready") return false;
  updaterState.set({ ...current, status: "installing", error: "" });
  try {
    await api.installOnQuit();
    updaterState.set({ ...current, status: "staged-on-quit", error: "" });
    return true;
  } catch (err) {
    updaterState.set({
      ...current,
      status: "error",
      error: formatError(err),
    });
    return false;
  }
}

export function skipAvailableUpdate(): void {
  const found = updaterState().update;
  if (!found) return;
  patchSettings({ skippedUpdateVersion: found.version });
  updaterState.set(INITIAL_STATE);
}

export async function openReleasesPage(): Promise<void> {
  const target = updaterState().update?.url || RELEASES_URL;
  try {
    await api.openUrl(target);
  } catch {
    // Ignore when no browser handler is available.
  }
}
