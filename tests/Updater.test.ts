import { describe, expect, test } from "nsh/test";
import {
  applyUpdateNow,
  applyUpdateOnQuit,
  cancelAppDownload,
  checkAppUpdate,
  downloadAppUpdate,
  setUpdaterApiForTest,
  skipAvailableUpdate,
  updaterState,
  type UpdaterApi,
} from "../src/core/updater";
import { DEFAULT_SETTINGS, settings } from "../src/settings";

function makeApi(overrides: Partial<UpdaterApi> = {}): UpdaterApi {
  return {
    checkForUpdate: async () => null,
    downloadUpdate: async () => {},
    installAndRestart: async () => {},
    installOnQuit: async () => {},
    shellInfo: () => ({ version: "1.3.0", build: 6, nshVersion: "0.11.1", packages: false }),
    openUrl: async () => ({ opened: true }),
    ...overrides,
  };
}

describe("NSH app updater", () => {
  test("quiet check stays silent under localOnly, privateMode, or autoCheckUpdate=false", async () => {
    let calls = 0;
    setUpdaterApiForTest(
      makeApi({
        checkForUpdate: async () => {
          calls += 1;
          return { version: "1.3.1", notes: "修复", url: "https://github.com/MangMax/translate/releases", canInstall: true, shell: false };
        },
      }),
    );

    settings.set({ ...DEFAULT_SETTINGS, localOnly: true, privateMode: false, autoCheckUpdate: true });
    expect(await checkAppUpdate({ quiet: true })).toBe(null);

    settings.set({ ...DEFAULT_SETTINGS, localOnly: false, privateMode: true, autoCheckUpdate: true });
    expect(await checkAppUpdate({ quiet: true })).toBe(null);

    settings.set({ ...DEFAULT_SETTINGS, localOnly: false, privateMode: false, autoCheckUpdate: false });
    expect(await checkAppUpdate({ quiet: true })).toBe(null);

    expect(calls).toBe(0);
    setUpdaterApiForTest(null);
  });

  test("manual check reports offline restriction under localOnly", async () => {
    let calls = 0;
    setUpdaterApiForTest(makeApi({ checkForUpdate: async () => { calls += 1; return null; } }));
    settings.set({ ...DEFAULT_SETTINGS, localOnly: true });

    expect(await checkAppUpdate({ quiet: false })).toBe(null);
    expect(calls).toBe(0);
    expect(updaterState().status).toBe("error");
    expect(updaterState().error).toContain("纯本地模式");

    setUpdaterApiForTest(null);
    settings.set({ ...DEFAULT_SETTINGS });
  });

  test("check, skip, download progress, cancel, and install on quit", async () => {
    let installedOnQuit = false;
    let restarted = false;
    const sample = {
      version: "1.3.1",
      notes: "新增应用内更新",
      url: "https://github.com/MangMax/translate/releases/tag/v1.3.1",
      canInstall: true,
      shell: false,
    };

    setUpdaterApiForTest(
      makeApi({
        checkForUpdate: async () => sample,
        downloadUpdate: async (onProgress, opts) => {
          onProgress?.({ received: 1_000_000, total: 2_000_000 });
          if (opts?.signal?.aborted) {
            const err = new Error("aborted");
            err.name = "AbortError";
            throw err;
          }
          onProgress?.({ received: 2_000_000, total: 2_000_000 });
        },
        installOnQuit: async () => {
          installedOnQuit = true;
        },
        installAndRestart: async () => {
          restarted = true;
        },
      }),
    );

    settings.set({ ...DEFAULT_SETTINGS, skippedUpdateVersion: "" });
    const found = await checkAppUpdate({ quiet: false });
    expect(found?.version).toBe("1.3.1");
    expect(updaterState().status).toBe("available");

    // Skipping hides the version from quiet startup checks.
    skipAvailableUpdate();
    expect(settings().skippedUpdateVersion).toBe("1.3.1");
    expect(await checkAppUpdate({ quiet: true })).toBe(null);
    expect(updaterState().status).toBe("idle");

    // Manual check still surfaces a skipped version.
    expect((await checkAppUpdate({ quiet: false }))?.version).toBe("1.3.1");
    expect(await downloadAppUpdate()).toBe(true);
    expect(updaterState().status).toBe("ready");

    expect(await applyUpdateOnQuit()).toBe(true);
    expect(installedOnQuit).toBe(true);
    expect(updaterState().status).toBe("staged-on-quit");

    expect(await applyUpdateNow()).toBe(true);
    expect(restarted).toBe(true);

    // AbortController cancels an in-flight download cleanly back to available.
    setUpdaterApiForTest(
      makeApi({
        checkForUpdate: async () => sample,
        downloadUpdate: (_onProgress, opts) =>
          new Promise((_resolve, reject) => {
            opts?.signal?.addEventListener("abort", () => {
              const err = new Error("cancelled");
              err.name = "AbortError";
              reject(err);
            });
          }),
      }),
    );
    await checkAppUpdate({ quiet: false });
    const pending = downloadAppUpdate();
    cancelAppDownload();
    expect(await pending).toBe(false);
    expect(updaterState().status).toBe("available");

    setUpdaterApiForTest(null);
    settings.set({ ...DEFAULT_SETTINGS });
  });
});
