import { resetSession } from "./core/session";
import { containsCursor, panelTarget } from "./core/placement";
import { copyRecognized, invalidateImage, recognize } from "./core/images";
import { historyOpen } from "./core/history";
import { replacementSource } from "./state";
// Flow logic: what the hotkeys and tray do. Pure state manipulation — no UI
// imports, so nothing here cycles with the components.
import { Sys } from "app-native";
import { Window, displays } from "nsh/desktop";
import { readSelection, captureInteractive, captureScreen, cropShot, cursorPosition, excludeFromCapture, forceForeground, scheduleMemoryTrim } from "./native";
import { settings } from "./settings";
import { capture, NO_SELECTION, transNotice, transOpen, transPlacement, transSeed } from "./state";
import { isMac } from "./ui/platform";

/** Nominal window size for first-open placement math; once the shell exists
 * its real bounds drive the clamping and centering instead. */
const PANEL_WIDTH = 560;
const PANEL_HEIGHT = 400;
let placementSeq = 0;

/** The display under the cursor, in screen points (scale-corrected). */
async function cursorDisplay() {
  const cursor = await cursorPosition();
  const displayList = displays();
  if (!cursor) return { cursor: null, display: displayList.find((item) => item.primary) ?? displayList[0] ?? null };
  // Windows GetCursorPos returns physical pixels (compared via scaleFactor);
  // macOS CGEventGetLocation already returns logical screen points.
  const mac = isMac();
  const display =
    displayList.find((item) =>
      mac
        ? cursor.x >= item.bounds.origin.x &&
          cursor.x < item.bounds.origin.x + item.bounds.size.width &&
          cursor.y >= item.bounds.origin.y &&
          cursor.y < item.bounds.origin.y + item.bounds.size.height
        : containsCursor(item, cursor),
    ) ??
    displayList.find((item) => item.primary) ??
    displayList[0] ??
    null;
  return { cursor, display };
}



/** Summons the one translation window. There is no separate input window:
 * selection, OCR and typing all land in this same surface — pot-desktop
 * and STranslate both settled on this shape after shipping split windows,
 * because two translation interfaces read as two apps. */
export async function summonTranslateWindow(seedText: string, placement: "cursor" | "center"): Promise<void> {
  historyOpen.set(false);
  replacementSource.set("");
  transSeed.set(seedText);
  // The notice is one-shot: a fresh summon means fresh intent, and a stale
  // failure message must never block the input surface behind it. Failure
  // paths therefore set their notice AFTER this call, not before.
  transNotice.set(null);
  // Foreground rights: a global hotkey lets the process steal the focus
  // only while the input event is still being processed — measured on this
  // machine, a few hundred milliseconds. Any await before show()/focus()
  // (the cursor lookup costs one) can let those rights expire, after which
  // no amount of focus() retrying ever gets them back: the window shows
  // unfocused, and for the platform's blur-close that is already a blur.
  // So the shell materializes FIRST, at its previous spot if need be, and
  // only then does the cursor math correct the placement.
  const early = Window.get("translate");
  if (early) {
    early.show();
    early.focus();
    // focus() alone loses the race against expired foreground rights; the
    // native force manufactures its own via AttachThreadInput, the same
    // trick PowerToys Run uses — measured, without it a first summon
    // after app start never gets the keyboard.
    forceForeground();
  }
  // `transOpen` tracks the declarative shell's lifetime, not visibility —
  // the shell is hidden on blur, never closed — so this only ever flips
  // once, but it must flip inside the foreground-rights window: a shell
  // born late can no longer take the focus.
  if (!transOpen()) transOpen.set(true);
  const { cursor, display } = await cursorDisplay();
  if (cursor && display) {
    const scale = isMac() ? 1 : (display.scaleFactor || 1);
    const area = display.visibleBounds;
    placementSeq += 1;
    transPlacement.set({
      mode: placement,
      x: cursor.x / scale,
      y: cursor.y / scale,
      area: { x: area.origin.x, y: area.origin.y, width: area.size.width, height: area.size.height },
      seq: placementSeq,
    });
  } else {
    const fallback = displays().find((item) => item.primary) ?? displays()[0];
    const area = fallback?.visibleBounds;
    placementSeq += 1;
    transPlacement.set({
      mode: "center",
      x: 0,
      y: 0,
      area: area
        ? { x: area.origin.x, y: area.origin.y, width: area.size.width, height: area.size.height }
        : { x: 0, y: 0, width: 1920, height: 1040 },
      seq: placementSeq,
    });
  }
  const spec = transPlacement()!;
  // The shell never dies — blur hides it, it does not close — so this
  // placement pass always finds it and re-summons always focus on the
  // first try: the focus race only ever existed because a fresh shell
  // takes longer to be born than foreground rights last.
  const existing = Window.get("translate");
  if (existing) {
    const state = existing.state();
    const panelWidth = state ? Math.max(200, state.contentBounds.size.width) : PANEL_WIDTH;
    const panelHeight = state ? Math.max(160, state.contentBounds.size.height) : PANEL_HEIGHT;
    const target = panelTarget(spec, panelWidth, panelHeight);
    // The frame's invisible resize border is measured, not assumed — the
    // content's screen corner and the outer frame's corner are read off
    // the live window, so the panel lands exactly where the cursor is.
    const frameX = state ? Math.max(0, state.contentBounds.origin.x - state.bounds.origin.x) : 0;
    const frameY = state ? Math.max(0, state.contentBounds.origin.y - state.bounds.origin.y) : 0;
    existing.setBounds({
      origin: { x: target.x - frameX, y: target.y - frameY },
    });
  }
  // On the very first summon the shell is still being born when the early
  // focus ran, so nothing owned the foreground then. By the time the
  // window exists the hotkey's rights have expired — but the native force
  // manufactures its own via AttachThreadInput, so a delayed retry lands
  // the focus that the immediate attempt could not.
  setTimeout(() => {
    const late = Window.get("translate");
    if (late && transPlacement() === spec && late.state()?.visible && !late.state()?.focused) {
      late.focus();
      forceForeground();
    }
  }, 180);
}

/** Read before materializing the popup so the source keeps its selection. */
let selectionBusy = false;
let intent=0;
export async function selectionTranslate(): Promise<void> {
  if (selectionBusy) return;
  selectionBusy = true;
  resetSession();
  invalidateImage();
  const ticket = ++intent;
  try {
    transNotice.set(null);
    const text = await readSelection();
    if (ticket !== intent) return;
    await summonTranslateWindow("", "cursor");
    if (ticket !== intent) return;
    if (text) {
      replacementSource.set(text);
      transSeed.set(text);
    } else {
      transNotice.set(NO_SELECTION);
    }
  } finally {
    selectionBusy = false;
  }
}

/** Input translation: the same window, centered on the cursor's display. */
export function showInputWindow(): void {
  intent++;
  invalidateImage();
  void summonTranslateWindow("", "center");
}

/** The windows hid for the in-flight capture, restored when its session
 * ends. Module-level because the session outlives the summon's await: the
 * user drags on the overlay long after screenshotTranslate() returned, and
 * bringing the settings window back early would put it physically ON TOP
 * of the fullscreen overlay — the exact "cannot select the current page"
 * the hide exists to prevent. */
const captureHiddenWindows: string[] = [];

/** Brings back whatever the capture hid. Idempotent and safe to call when
 * nothing is hidden — finishCapture fires it for both outcomes (a finished
 * selection and an Escape), and the failure path fires it when the capture
 * never starts. */
export function restoreCaptureHiddenWindows(): void {
  const ids = captureHiddenWindows.splice(0, captureHiddenWindows.length);
  for (const id of ids) {
    const win = Window.get(id);
    if (win) win.show();
  }
  // Focus after the shows so the last-restored does not steal it from the
  // translation panel about to open on a successful capture; the settings
  // window was where the user worked, so it gets the focus back.
  for (const id of ids) {
    if (id !== "settings") continue;
    const win = Window.get(id);
    if (win) win.focus();
  }
}

/** Screenshot translation: capture the monitor under the cursor and open the picker overlay. */
let capturing = false;
export async function screenshotTranslate(copyOnly=false): Promise<void> {
  if (capture()) return;
  if (capturing) {
    if (isMac()) {
      // Cancel any stale interactive screencapture instead of silently dead-locking the OCR button.
      try { Sys.cancelInteractiveCapture(); } catch {}
      await new Promise((resolve) => setTimeout(resolve, 120));
      if (capturing) return;
    } else {
      return;
    }
  }
  intent++;
  invalidateImage();
  if (!copyOnly) resetSession();
  capturing = true;
  try {
    await openCapture(copyOnly);
  } finally {
    capturing = false;
    if (!capture()) {
      Sys.releaseShot();
      restoreCaptureHiddenWindows();
    }
  }
}

async function openCapture(copyOnly:boolean) {
  // Hide the app's own windows before the screen is read: anything of ours
  // that stays visible — the settings page most of all — lands INSIDE the
  // frozen bitmap. There is no second chance at it afterwards: the overlay
  // shows that bitmap fullscreen, so the settings window physically covers
  // the very surface the user must drag on, and the picked region translates
  // our own UI instead of the page they meant. The translate panel hides
  // itself on blur already, but the blur only fires when the capture shell
  // appears — after the pixels were read. xcap reads the compositor's
  // output, which updates a frame or two after hide(): the settle wait is
  // the price of a clean shot.
  const hidden = captureHiddenWindows;
  hidden.length = 0;
  // Belt and suspenders, and the belt comes first: the display affinity
  // excludes our shells from the capture ITSELF (the compositor renders
  // the desktop underneath as if they were not there), so the freeze can
  // no longer contain a half-hidden black rectangle no matter how the
  // settle race below plays out. The exclusion is scoped to this capture
  // moment only — applied here and cleared right after the bitmap exists
  // — because a permanent one made the app invisible to every screenshot
  // tool on the machine, system snipping included (user-reported). It is
  // awaited so the capture can never race ahead of it.
  // On macOS, invoke the system's genuine native interactive screenshot picker
  // (`/usr/sbin/screencapture -i -x`): zero Mission Control Space switch, native
  // crosshair + Spacebar window capture + multi-monitor Retina support + clean Esc cancel.
  if (isMac()) {
    const ticket = intent;
    for (const id of ["translate", "settings"]) {
      const win = Window.get(id);
      if (win && win.state()?.visible && !win.state()?.minimized) {
        win.hide();
        hidden.push(id);
      }
    }
    if (hidden.length > 0) {
      await new Promise((resolve) => setTimeout(resolve, 140));
    }
    const result = await captureInteractive();
    restoreCaptureHiddenWindows();
    if (ticket !== intent || result.cancelled) return;
    if (!result.png) {
      await summonTranslateWindow("", "cursor");
      transNotice.set(result.error || "截屏失败：请在「系统设置 → 隐私与安全性 → 录屏与系统录音」中允许「翻译」");
      return;
    }
    try {
      const text = await recognize(result.png, copyOnly);
      if (ticket !== intent) return;
      if (copyOnly) await copyRecognized(text);
      else await summonTranslateWindow(text, "cursor");
    } catch (error) {
      if (ticket !== intent) return;
      await summonTranslateWindow("", "cursor");
      transNotice.set(String(error));
    }
    return;
  }

  let shot;
  await excludeFromCapture(true);
  try {
  for (const id of ["translate", "settings"]) {
    const win = Window.get(id);
    if (win && win.state()?.visible && !win.state()?.minimized) {
      win.hide();
      hidden.push(id);
    }
  }
  if (hidden.length > 0) {
    // A fixed settle wait is not enough — measured: 160ms after hide() the
    // compositor still had the settings window mid-retract and the capture
    // froze it as a black rectangle ON TOP of the page, which is exactly
    // the "settings in the screenshot, can't select the page" report. Poll
    // the shells' real visibility instead: the capture only runs once every
    // hidden window actually reports gone, with a generous ceiling so a
    // wedged compositor degrades to the old behavior instead of never
    // shooting at all.
    const startedAt = Date.now();
    const deadline = startedAt + 1200;
    let settled = false;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      settled = hidden.every((id) => {
        const win = Window.get(id);
        return !win || !win.state()?.visible;
      });
      if (settled) break;
    }
    // One frame beyond the last visible report: the state flips when the
    // platform processes the hide, and the compositor's output lags that
    // by a frame or two — the 80ms is measured slack, not a guess.
    if (settled) await new Promise((resolve) => setTimeout(resolve, 80));
    console.warn("capture diag: hidden settle", JSON.stringify({ hidden, settled, waitedMs: Date.now() - startedAt }));
  }
  // The capture must finish before the overlay window appears, or the
  // overlay itself would be in the picture.
  shot = await captureScreen(-1);
  // The bitmap is frozen — our windows cannot retroactively enter it —
  // so the exclusion is lifted immediately: from here on the app is a
  // normal capturable citizen again. This runs on BOTH outcomes below
  // (success and the failure early-return), because a shell left excluded
  // is invisible to every capture tool on the machine until it dies.
  } finally { await excludeFromCapture(false); }
  if (!shot) {
    restoreCaptureHiddenWindows();
    await summonTranslateWindow("", "cursor");
    transNotice.set("截屏失败：该平台不支持或被系统拒绝");
    return;
  }
  const scale = shot.scale || 1;
  const ox = shot.x / scale;
  const oy = shot.y / scale;
  const displayList = displays();
  // xcap reports the monitor origin in physical pixels, NSH in points.
  // Match in physical space first (scale-aware), falling back to the
  // scale-divided origin when both report scale 1 — and never silently
  // landing on the primary display of a multi-monitor setup.
  const display = displayList.find((item) => {
    const itemScale = item.scaleFactor || 1;
    const b = item.bounds;
    return Math.abs(b.origin.x * itemScale - shot.x) < 4 && Math.abs(b.origin.y * itemScale - shot.y) < 4;
  }) ?? displayList.find((item) => {
    const b = item.bounds;
    return Math.abs(b.origin.x - ox) < 4 && Math.abs(b.origin.y - oy) < 4;
  }) ?? displayList.find((item) => item.primary) ?? displayList[0];
  const bounds = display?.bounds ?? { origin: { x: ox, y: oy }, size: { width: shot.width / scale, height: shot.height / scale } };
  // Diagnostics for the multi-monitor placement: which monitor the cursor
  // was read on (physical), which display NSH matched it to (points), and
  // where the overlay is therefore commanded. Everything here is a source
  // of truth in a different coordinate space — physical pixels out of
  // xcap, logical points out of NSH — and a scale mismatch shows as the
  // overlay appearing on the wrong monitor.
  console.warn(
    "capture diag:",
    JSON.stringify({
      shot: { x: shot.x, y: shot.y, width: shot.width, height: shot.height, scale: shot.scale, monitors: shot.monitors },
      displays: displayList.map((item) => ({
        id: item.id,
        primary: item.primary,
        scale: item.scaleFactor,
        bounds: item.bounds,
      })),
      matched: display ? { id: display.id, primary: display.primary, bounds: display.bounds } : null,
      overlay: { x: bounds.origin.x, y: bounds.origin.y, width: bounds.size.width, height: bounds.size.height },
    }),
  );
  capture.set({
    shot, copyOnly,
    displayId: display?.id,
    originX: bounds.origin.x,
    originY: bounds.origin.y,
    width: bounds.size.width,
    height: bounds.size.height,
  });
  // The capture shell faces the same first-birth focus race as the panel:
  // its creation outlasts the hotkey's foreground rights, so the retry
  // runs after the shell exists. Focus matters less here — the overlay is
  // mouse-driven — but measured, an unfocused capture surface is fully
  // dead: the mouse injection goes to whatever still holds the foreground,
  // Escape cannot cancel, and the user cannot even drag a rectangle. The
  // retry loop mirrors the settings guard: until the shell reports the
  // focus or the capture ends, keep asking.
  let attempts = 0;
  const enforceFocus = () => {
    if (!capture() || attempts >= 10) return;
    attempts += 1;
    const overlay = Window.get("capture");
    if (overlay) {
      if (overlay.state()?.focused) {
        if (attempts > 1) console.warn("capture focus diag: focused after retries", attempts);
        return;
      }
      if (attempts >= 5) {
        console.warn(
          "capture focus diag: still unfocused",
          JSON.stringify({ attempt: attempts, visible: overlay.state()?.visible ?? null, bounds: overlay.state()?.bounds ?? null }),
        );
      }
      overlay.focus();
      forceForeground("翻译 · 截图");
      setTimeout(enforceFocus, 120);
    }
  };
  setTimeout(enforceFocus, 180);
}

/** The overlay reports the user's rectangle in window points; null cancels. */
export async function finishCapture(rect: { x: number; y: number; width: number; height: number } | null): Promise<void> {
  const ticket=intent;
  const state = capture();
  capture.set(null);
  // The session is over either way — selected or cancelled — and the
  // overlay is gone, so the user's own windows come back now. On a
  // selection the translation panel opens right after; it is a floating
  // window and lands on top regardless of the restore order.
  restoreCaptureHiddenWindows();
  // The fullscreen shot texture just left the signal: the largest single
  // allocation the app ever holds. The delayed trim pages its remains out
  // — and a summon following right after (the OCR result landing in the
  // panel) cancels it if the user is mid-flow.
  scheduleMemoryTrim();
  if (!state) return;
  if (!rect || rect.width < 4 || rect.height < 4) { Sys.releaseShot(); return; }
  capturing = true;
  // Derive the conversion from what the user actually saw: the overlay
  // stretches the shot across the window (objectFit fill), so image pixels
  // per window point may differ per axis when the platform clamps the
  // window height for the taskbar.
  const scaleX = state.shot.width / state.width;
  const scaleY = state.shot.height / state.height;
  const png = await cropShot(state.shot.file, rect.x * scaleX, rect.y * scaleY, rect.width * scaleX, rect.height * scaleY).finally(() => { Sys.releaseShot(); capturing = false; });
  if (ticket !== intent) return;
  if (!png) {
    await summonTranslateWindow("", "cursor");
    transNotice.set("裁剪截图失败");
    return;
  }
  try {
    const text = await recognize(png, state.copyOnly);
    if (ticket!==intent) return;
    if (state.copyOnly) await copyRecognized(text);
    else await summonTranslateWindow(text,"cursor");
  } catch (error) {
    if(ticket!==intent) return;
    await summonTranslateWindow("", "cursor");
    transNotice.set(String(error));
  }
}
