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

export interface InteractiveCaptureResult {
  png?: string;
  width?: number;
  height?: number;
  cancelled?: boolean;
  error?: string;
}

export async function captureInteractive(): Promise<InteractiveCaptureResult> {
  try {
    const parsed = JSON.parse(await Sys.captureInteractive());
    if (parsed.cancelled) return { cancelled: true };
    if (typeof parsed.png === "string") {
      return { png: parsed.png, width: parsed.width, height: parsed.height };
    }
    return { error: "截屏未返回有效图像" };
  } catch (error) {
    return { error: String(error) };
  }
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
/** Native code captures the source window before any async clipboard work. */
export async function readSelection(): Promise<string> {
  try {
    const result = JSON.parse(await Sys.readSelection());
    return typeof result.text === "string" ? result.text.trim() : "";
  } catch (error) {
    console.warn("read_selection failed",error);
    return "";
  }
}
