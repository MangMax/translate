import { loadHistory, flushHistory } from "./src/core/history";
import { cancelAppDownload, checkAppUpdate, updaterState } from "./src/core/updater";
// 翻译 — entry. Declares the app's windows, the tray icon and the global
// shortcuts; all windows render from this one engine and share its signals.
import { effect, mount, setColorScheme, untracked } from "nsh";
import { Application, GlobalShortcut, Tray, Window } from "nsh/desktop";
import { finishCapture, screenshotTranslate, selectionTranslate, showInputWindow } from "./src/flows";
import { scheduleMemoryTrim, suppressZombieShells } from "./src/native";
import { scanPlugins } from "./src/plugins/runtime";
import { flushSettings, settingsAvailable, loadSettings, settings, settingsLoaded } from "./src/settings";
import { capture, capturingHotkey, hotkeyErrors, settingsFocusUpdate, settingsOpen, transOpen, transPlacement } from "./src/state";
import { CaptureContent } from "./src/ui/CaptureContent";
import { DropdownWindowHost } from "./src/ui/DropdownWindow";
import { SettingsContent } from "./src/ui/SettingsContent";
import { TranslateWindowContent } from "./src/ui/TranslateWindow";
import { TRAY_ICON_URI } from "./src/trayIcon";

/** Registers the configured global hotkeys, re-registering on edits. */
function useGlobalShortcuts(): void {
  let previous = "";
  let revision = 0;
  effect(() => {
    if (!settingsLoaded()) return;
    // While the capture dialog listens for a combo, the global hotkeys
    // must not fire — Ctrl+Alt+A in the dialog is input, not a command.
    // Reading the signal re-runs the effect when capture opens/closes.
    if (capturingHotkey()) {
      previous = "";
      revision++;
      GlobalShortcut.unregisterAll();
      return;
    }
    const hotkeys = settings().hotkeys;
    const signature = JSON.stringify(hotkeys);
    if (signature === previous) return;
    previous = signature;
    const ticket = ++revision;
    GlobalShortcut.unregisterAll();
    const failures: Record<string, string> = {};
    hotkeyErrors.set({});
    const register = (keystroke: string, action: () => void, label: string) => {
      if (!keystroke.trim()) return;
      void GlobalShortcut.register(keystroke, action)
        .then((ok) => {
          if (ticket !== revision) return;
          if (!ok) {
            console.warn(`global shortcut unavailable: ${keystroke} (${label})`);
            failures[label] = keystroke;
            hotkeyErrors.set({ ...failures });
          }
        })
        .catch((error) => {
          if (ticket !== revision) return;
          console.warn(`invalid shortcut ${keystroke}`, error);
          failures[label] = keystroke;
          hotkeyErrors.set({ ...failures });
        });
    };
    register(hotkeys.selection, () => void selectionTranslate(), "划词翻译");
    register(hotkeys.input, () => showInputWindow(), "输入翻译");
    register(hotkeys.extract, () => void screenshotTranslate(true), "截图取词");
    register(hotkeys.screenshot, () => void screenshotTranslate(), "截图翻译");
  });
}

function useTray(): void {
  effect(() => {
    const update = updaterState();
    const updateLabel =
      update.status === "available" && update.update
        ? `发现新版本 v${update.update.version}`
        : update.status === "ready" || update.status === "staged-on-quit"
          ? "更新已就绪（重启生效）"
          : "检查更新";
    Tray.set({
      icon: TRAY_ICON_URI,
      tooltip: "翻译",
      onClick: () => showInputWindow(),
      menu: [
        { label: "输入翻译", onSelect: () => showInputWindow() },
        { label: "划词翻译", onSelect: () => void selectionTranslate() },
        { label: "截图取词并复制", onSelect: () => void screenshotTranslate(true) },
        { label: "截图翻译", onSelect: () => void screenshotTranslate() },
        { type: "separator" },
        { label: "设置", onSelect: () => settingsOpen.set(true) },
        {
          label: updateLabel,
          onSelect: () => {
            settingsOpen.set(true);
            settingsFocusUpdate.set(settingsFocusUpdate() + 1);
            if (update.status === "idle" || update.status === "up-to-date" || update.status === "error" || update.status === "unsupported") {
              void checkAppUpdate({ quiet: false });
            }
          },
        },
        { type: "separator" },
        { label: "退出", onSelect: () => Application.quit() },
      ],
    });
  });
}

/** Tray-resident lifecycle: closing or hiding every window must not exit the app. */
function useLifecycle(): void {
  let startup: boolean | undefined;
  let scheme = "";
  let startupUpdateScheduled = false;
  effect(() => {
    const theme=settings().theme;
    if (theme!==scheme) { scheme=theme; setColorScheme(theme); }
  });
  effect(() => {
    if (settings().localOnly) cancelAppDownload();
  });
  effect(() => {
    if (!settingsLoaded() || startupUpdateScheduled) return;
    startupUpdateScheduled = true;
    setTimeout(() => void checkAppUpdate({ quiet: true }), 6000);
  });
  effect(() => {
    Application.setQuitMode("explicit");
    return Application.on("quit", async () => { await Promise.all([flushSettings(),flushHistory()]); });
  });
  effect(() => {
    if (!settingsLoaded()) return;
    if (!settingsAvailable() || startup === settings().launchAtLogin) return;
    startup = settings().launchAtLogin;
    void Application.setLaunchAtLogin(startup).catch(() => {
      // Off a packaged install (nsh run) the platform cannot; ignore.
    });
  });
}

/** Imperative show/focus guard for the settings shell. The declarative
 * `open` prop races the framework's own shell creation — measured: in the
 * packaged build the shell is born hidden and stays hidden forever, while
 * the same flip works in the dev host (timing differences decide who wins).
 * The dropdown host documented this years ago in dev time: show() before
 * the shell finishes opening is silently dropped. So once the signal asks
 * for open, retry the show until the shell reports visible. */
function SettingsOpenGuard() {
  effect(() => {
    if (!settingsOpen()) return;
    // untracked: state() is reactive window state and focus flips would
    // re-run this effect forever, re-firing win.focus() — measured, the
    // settings window and the dropdown shell ping-ponged the foreground
    // every ~150ms until the shell's blur latch dismissed it. The guard's
    // only reactive input is settingsOpen().
    return untracked(() => {
      let cancelled = false;
      const timers: Array<ReturnType<typeof setTimeout>> = [];
      const ensure = (attempt: number) => {
        if (cancelled || !settingsOpen() || attempt > 12) return;
        const win = Window.get("settings");
        if (win) {
          const state = win.state();
          // A minimized shell is not hidden — it is in the taskbar corner
          // at (-32000,-32000), and show() does not bring it back: measured,
          // after Win+D or a stray minimize the settings gear opened nothing
          // at all because this loop kept calling show() on a minimized
          // shell. restore() is the request that undoes a minimize.
          if (state && state.minimized) win.restore();
          if (state && state.visible) {
            win.focus();
            return;
          }
          win.show();
        }
        timers.push(setTimeout(() => ensure(attempt + 1), 80));
      };
      ensure(0);
      return () => {
        cancelled = true;
        for (const timer of timers) clearTimeout(timer);
      };
    });
  });
  return null;
}

/** Suppresses the implicit main shell. `mount()` on a root that declares
 * `<Window>` scenes still materializes a legacy HWND titled with the app's
 * name — which the framework is documented NOT to open, yet measured on
 * this machine it intermittently shows at process launch as a big blank
 * white window on the desktop (user-reported, twice). The framework's own
 * registry cannot reach it at all: `Window.get("main")` is null and
 * `windows()` lists only the declared shells (measured), so no reactive
 * guard can ever see it. The suppression therefore runs in Win32 land:
 * the panel's title is briefly marked so the native scan can tell the
 * real shell from the zombie, then every other 翻译-titled NshWindow is
 * hidden and parked off-screen at 1x1. Parking is permanent for the
 * shell's lifetime, so even if whatever made it show fires again later,
 * nothing visible ever appears. The whole dance takes ~50ms at startup
 * while the panel is hidden, so the title flicker is invisible. */
function suppressZombieShell(): void {
  const MARK = "翻译panel";
  let attempts = 0;
  const run = () => {
    attempts += 1;
    const panel = Window.get("translate");
    if (!panel) {
      // The panel shell materializes with the app — but if timing ever
      // changes, retry briefly rather than never suppressing at all.
      if (attempts < 10) setTimeout(run, 200);
      return;
    }
    panel.set({ title: MARK });
    void suppressZombieShells(MARK).then((result) => {
      panel.set({ title: "翻译" });
      console.warn("zombie shell diag: suppress", JSON.stringify(result));
    });
  };
  setTimeout(run, 120);
  // Second pass much later: covers a slow first panel materialization and
  // is cheap insurance — the scan is idempotent because parked shells no
  // longer match (they are 1x1 at the minimized corner, still titled 翻译
  // but already hidden; re-parking them is a no-op visually).
  setTimeout(run, 4000);
}

function App() {
  useLifecycle();
  useGlobalShortcuts();
  useTray();
  suppressZombieShell();
  return (
    <>
      <SettingsOpenGuard />
      <Window
        id="translate"
        // The one translation window: a small ordinary Windows window with
        // the system's frame — the DWM rounding, the system shadow and Mica
        // all ride on that frame, the exact construction Windows 11 Settings
        // and PowerToys use, and the look this window had when its material
        // was praised. The frameless-flyout construction was abandoned: no
        // frameless arrangement reproduces the depth of the real frame, and
        // the user picked the real frame's material over the imitation.
        kind="normal"
        title="翻译"
        taskbar={false}
        level="floating"
        // Mica, the window material — what Windows 11 Settings runs behind
        // its content. With the frame back, the system composes it correctly
        // edge to edge, title strip included.
        backdrop="window"
        // The title strip is ours (icon, title, settings gear, pin) but the
        // system's caption buttons still overlay its right end — the same
        // hidden-titlebar arrangement PowerToys Settings ships.
        titleBar={{ style: "hidden", height: 36 }}
        open={transOpen()}
        onOpenChange={({ open }) => transOpen.set(open)}
        // The caption close must HIDE, not destroy: a destroyed shell takes
        // longer to be born than the next hotkey's foreground rights last,
        // and unfocused windows are the failure this architecture exists to
        // kill. The content listens to closePress and hides instead.
        closeOnPress={false}
        // No platform blur-close and no Escape-close: the content hides the
        // shell on blur instead, because a destroyed shell cannot focus in
        // time on the next summon (foreground rights expire first — the
        // unfocused-window bug this architecture exists to kill).
        closeOnEscape={false}
        defaultSize={{ width: settings().panelWidth, height: 480 }}
        minSize={{ width: 360, height: 300 }}
        // First-open geometry lands where the summon asked, so the window
        // never flashes at the center before jumping under the cursor.
        // Every later summon is placed imperatively by the content's
        // placement effect.
        defaultPosition={(() => {
          const placement = transPlacement();
          if (placement && placement.mode === "cursor") {
            return { x: placement.x + 16, y: placement.y + 16 };
          }
          return "center" as const;
        })()}
      >
        <TranslateWindowContent />
      </Window>
      <Window
        id="settings"
        title="翻译 · 设置"
        open={settingsOpen()}
        onOpenChange={({ open }) => {
          settingsOpen.set(open);
          if (!open) scheduleMemoryTrim();
        }}
        closeOnEscape
        // Windows 11 Settings / PowerToys settings both run Mica — the
        // window material — behind their content. Without it the pane is
        // a flat near-black that misses the tinted depth of the real thing.
        backdrop="window"
        defaultPosition="center"
        // PowerToys' settings window opens wide enough for the expanded
        // 320px NavigationView pane: its ExpandedModeThresholdWidth is
        // 1007, so the default clears it and the pane adapts live.
        defaultSize={{ width: 1100, height: 700 }}
        minSize={{ width: 640, height: 480 }}
        titleBar={{ style: "hidden", height: 48 }}
      >
        <SettingsContent />
      </Window>
      <Window
        id="capture"
        // Same platform workaround as the popup window above: kind "popup"
        // never composites its transparent frameless surface on Windows.
        kind="normal"
        // A distinct title matters beyond cosmetics: the foreground-forcing
        // native call finds the translation window by exact title match, and
        // two shells named identically make that pick a coin flip.
        title="翻译 · 截图"
        transparent
        frame="none"
        resizable={false}
        taskbar={false}
        level="aboveDock"
        open={capture() !== null}
        onOpenChange={({ open }) => {
          if (!open && capture()) void finishCapture(null);
        }}
        closeOnEscape
        display={capture()?.displayId}
        defaultMode="fullScreen"
        defaultSize={capture() ? { width: capture()!.width, height: capture()!.height } : { width: 800, height: 600 }}
        defaultPosition={capture() ? { x: capture()!.originX, y: capture()!.originY } : "center"}
      >
        <CaptureContent />
      </Window>
      {/* The ComboBox popup surface: its own transparent frameless shell,
          per the XAML Popup with ShouldConstrainToRootBounds = false —
          the dropdown is never clipped by the owning window's edges.
          WinUISelect triggers open it through the dropdownRequest signal. */}
      <DropdownWindowHost />
    </>
  );
}

// Plugins scan after settings load: scan ensures one instance per plugin,
// and doing that against the default settings only to have the user's
// document overwrite it a tick later would lose the instance until the
// next launch.
void loadSettings().then(() => settingsAvailable() ? Promise.all([scanPlugins(),loadHistory()]) : undefined);

mount(() => <App />);



