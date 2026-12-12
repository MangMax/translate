// Bridge to the Rust extension (app-native) and the clipboard choreography of
// selection translation: snapshot the clipboard, send Ctrl+C, wait for the
// change, restore what was there. Degrades gracefully where the platform
// does not support a piece.
import { Clipboard } from "nsh";
import { Sys } from "app-native";
export interface MonitorShot {
  /** The fixed-path BMP the capture wrote in %TEMP% — the pixels never
   * cross the FFI; the overlay shows this file and the crop reads it. Its
   * path never changes so the engine's image cache replaces one decoded
   * entry per capture instead of accumulating one per shot. */
  file: string;
  width: number;
  height: number;
  x: number;
  y: number;
  scale: number;
  monitors: number;
}
export async function cursorPosition(): Promise<{ x: number; y: number } | null> {
  try {
    const parsed = JSON.parse(await Sys.cursorPosition());
    if (typeof parsed.x === "number") return { x: parsed.x, y: parsed.y };
  } catch {
    // Unsupported platform or a system refusal: the caller centers instead.
  }
  return null;
}
/**
 * Forces the translation window into the foreground using the Win32 dance
 * PowerToys performs (AttachThreadInput + BringWindowToTop + SetForegroundWindow).
 * Necessary because a freshly created shell takes longer to appear than the
 * hotkey's foreground rights last — this call manufactures its own rights.
 * Fire-and-forget: failure is invisible, success is just focus arriving.
 */
export function forceForeground(title = "翻译"): void {
  Sys.forceForeground(title).catch(() => {});
}
/** Pending working-set trim, cancellable: any window re-showing before
 * the delay elapses means the app is in active use, and trimming then
 * would just force the pages the very next frame touches back in. */
let trimTimer: ReturnType<typeof setTimeout> | null = null;

/** Cancels a scheduled trim: called wherever a shell is summoned back. */
export function cancelMemoryTrim(): void {
  if (trimTimer) {
    clearTimeout(trimTimer);
    trimTimer = null;
  }
}

/** Schedules the working-set trim a few seconds after a shell hides.
 * The delay is the trade measured against activation latency: trimming
 * mid-interaction faults the next frame's pages back in one by one, but
 * a few seconds after the user walked away nothing is drawing, and the
 * pages only come back when (and if) the shell is summoned again. Any
 * summon in the window cancels the trim outright. */
export function scheduleMemoryTrim(delayMs = 4000): void {
  cancelMemoryTrim();
  trimTimer = setTimeout(() => {
    trimTimer = null;
    Sys.trimMemory().catch(() => {
      // Platform without the call, or a dying host: trimming is best-effort.
    });
  }, delayMs);
}

export async function captureScreen(index = -1): Promise<MonitorShot | null> {
  try {
    const parsed = JSON.parse(await Sys.screenshot(index));
    if (typeof parsed.file === "string") return parsed as MonitorShot;
  } catch (error) {
    console.warn("capture failed", error);
  }
  return null;
}

/** Applies or clears the capture exclusion on this process's windows.
 * The affinity is deliberately scoped to the capture moment itself:
 * apply just before the screen is read, clear immediately after the
 * bitmap exists. A permanent exclusion made the app invisible to every
 * screenshot tool on the machine — the system snipping tool included —
 * which was the original feature turned into a defect. Awaitable so the
 * caller can sequence it strictly around the capture; a platform without
 * the call just keeps the hide-first choreography as the only defense. */
export async function excludeFromCapture(apply: boolean): Promise<void> {
  try {
    const raw = await Sys.excludeFromCapture(apply);
    console.warn("capture diag: exclude", raw);
  } catch {
    // Platform without the call: the hide-first choreography still applies.
  }
}

/** Parks the implicit main shell (see suppressZombieShells in the Rust
 * extension): hides it and moves it to the minimized-window corner at
 * 1x1. `mark` is the temporary title the caller gave the real panel so
 * the scan can tell the shells apart. Returns the scan's outcome. */
export async function suppressZombieShells(mark: string): Promise<{ markedSeen: number; suppressed: number } | null> {
  try {
    const parsed = JSON.parse(await Sys.suppressZombieShells(mark));
    if (typeof parsed.suppressed === "number") {
      return { markedSeen: parsed.markedSeen ?? 0, suppressed: parsed.suppressed };
    }
  } catch {
    // Platform without the call.
  }
  return null;
}

export async function cropShot(file: string, x: number, y: number, width: number, height: number): Promise<string | null> {
  try {
    const parsed = JSON.parse(await Sys.cropFile(file, Math.round(x), Math.round(y), Math.round(width), Math.round(height)));
    if (typeof parsed.png === "string") return parsed.png as string;
  } catch (error) {
    console.warn("crop failed", error);
  }
  return null;
}
export interface OcrResult {
  text: string;
  lines: string[];
  linesText: string;
}
export async function ocrPng(png: string, lang: string): Promise<OcrResult | null> {
  try {
    const parsed = JSON.parse(await Sys.ocr(png, lang));
    if (typeof parsed.text === "string") return parsed as OcrResult;
  } catch (error) {
    console.warn("ocr failed", error);
  }
  return null;
}
export async function ocrLanguages(): Promise<string[]> {
  try {
    const parsed = JSON.parse(await Sys.ocrLanguages());
    if (Array.isArray(parsed)) return parsed as string[];
  } catch {
    // No OCR on this platform.
  }
  return [];
}
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
export function mayRestore(found: string, current: string, version: number, latest: number) {
  return version > 0 && Boolean(found) && current === found && version === latest;
}

/**
 * Selection reading, three lanes in order of increasing violence. Lane one
 * is UI Automation: the text comes straight out of the focused control, no
 * clipboard, no keystrokes — and crucially it reads the selection BEFORE
 * the hotkey's Alt release can destroy it. Measured on Windows 11 Notepad:
 * an Alt+ hotkey release drops the focus onto the menu bar and the editor
 * empties its selection within ~120ms, so any strategy that copies after
 * the fact finds nothing there. Lane two is WM_COPY into the focused
 * control, which no menu mode can intercept because it never touches the
 * keyboard. Lane three is the classic injected ctrl+c for everything else
 * (terminals, legacy editors) — the window must not exist yet when it
 * fires, or the chord lands in our own input box.
 * `picked` resolves once the new text is read, or with "" if nothing came. */
export async function beginSelectionCopy(): Promise<{ picked: Promise<string> }> {
  let before = "";
  let hadText = false;
  const initialVersion = Sys.clipboardVersion();
  try {
    hadText = await Clipboard.hasText();
    if (hadText) before = await Clipboard.readText();
  } catch {
    // Reading may fail while another app holds the clipboard; go on.
  }
  // Lane 1 + 2 in one native round trip: UIA first, WM_COPY side effects
  // second. The UIA answer is immediate; the WM_COPY one lands on the
  // clipboard within a message-pump turn.
  let uiaText = "";
  let sourcePid = 0;
  let wmCopySent = false;
  let terminalLike = false;
  try {
    const raw = await Sys.readSelection();
    const parsed = JSON.parse(raw);
    if (typeof parsed.text === "string" && parsed.text.trim()) {
      uiaText = parsed.text.trim();
    }
    sourcePid = parsed.pid || 0;
    wmCopySent = parsed.via === "wmcopy";
    terminalLike = parsed.terminal === true;
  } catch (error) {
    console.warn("read_selection failed", error);
  }
  if (uiaText) {
    return { picked: Promise.resolve(uiaText) };
  }
  if (!sourcePid || !initialVersion || (!wmCopySent && terminalLike)) return { picked: Promise.resolve("") };
  if (!wmCopySent) {
    try {
      if (!Sys.copyOwner(sourcePid, true)) return { picked: Promise.resolve("") };
      await Sys.sendCopy();
    } catch (error) {
      console.warn("send_copy failed", error);
      return { picked: Promise.resolve("") };
    }
  }
  const picked = (async () => {
    let found = "";
    let version = 0;
    // Escalation, measured necessary: WM_COPY is fire-and-forget into a
    // control that may silently ignore it (Chromium's render widget does),
    // and honoring the earlier "ctrl+c is harmful after WM_COPY" rule made
    // Electron apps — t3code included — permanently unreadable. So when
    // the clipboard stays unchanged past the WM_COPY settling window, the
    // injected chord gets its turn: harmful nowhere except terminals, and
    // those are excluded by class name. In menu-mode apps the menu eats
    // the chord, but the WM_COPY lane already covered those; losing
    // nothing is exactly what this escalation avoids.
    let escalated = !wmCopySent || terminalLike;
    for (let i = 0; i < 12; i++) {
      await sleep(30);
      if (!escalated && i >= 4) {
        escalated = true;
        try {
          if (!Sys.copyOwner(sourcePid, true)) return "";
          await Sys.sendCopy();
        } catch {
          // Best effort: the poll below reports whatever landed.
        }
      }
      try {
        version = Sys.clipboardVersion();
        if (!version || version === initialVersion || !Sys.copyOwner(sourcePid, false)) continue;
        const now = await Clipboard.readText();
        if (now && version === Sys.clipboardVersion()) {
          found = now;
          break;
        }
      } catch {
        // Clipboard busy; poll again.
      }
    }
    // Restore the user's clipboard after a short delay, so racy writes of the
    // foreground app's own copy machinery land before the restore.
    if (hadText && before && found && found !== before) {
      void (async () => {
        await sleep(250);
        try {
          const now = await Clipboard.readText();
          if (mayRestore(found, now, version, Sys.clipboardVersion())) Sys.restoreText(version, before);
        } catch {
          // Best effort: losing the restore is a nuisance, not a failure.
        }
      })();
    }
    return found.trim();
  })();
  return { picked };
}

