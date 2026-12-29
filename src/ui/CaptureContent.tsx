// The fullscreen capture overlay: the frozen screenshot dimmed, the user
// drags a rectangle, release finishes the capture. Escape cancels — bound
// explicitly here because the platform's closeOnEscape only REPORTS the key
// through the open-change edge, and capture() is already null by then: the
// path finishCapture(null) runs — the one that restores the windows hid for
// the shot — never fired, and cancelling left the settings page hidden
// forever while the overlay itself fought the dead onOpenChange write and
// stayed on screen. Binding the key directly keeps everything in one place.
import { Image, Text, View, keymap, signal, effect } from "nsh";
import { finishCapture } from "../flows";
import { capture } from "../state";
import { accentColors, colors, FLUENT_FONT } from "./common";

export function CaptureContent() {
  const state = capture();
  effect(() => {
    try {
      return keymap.bind("escape", () => void finishCapture(null), { overFocused: true, when: "always" });
    } catch {
      return undefined;
    }
  });
  const start = signal<{ x: number; y: number } | null>(null);
  const current = signal<{ x: number; y: number } | null>(null);
  if (!state) {
    return <View class="flex-1" />;
  }
  const rect = () => {
    const a = start();
    const b = current();
    if (!a || !b) return null;
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    return { x, y, width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
  };
  const end = (commit: boolean) => {
    const value = rect();
    start.set(null);
    current.set(null);
    if (commit && value && value.width >= 4 && value.height >= 4) {
      void finishCapture(value);
    } else if (!commit) {
      void finishCapture(null);
    }
  };
  return (
    <View
      class="flex-1"
      onPressDown={e=>{
        if (e.clickCount===0) return;
        start.set(e.pagePosition);
        current.set(e.pagePosition);
      }}
      onMouseMove={e=>{
        if (start() && e.pressedButton==="left") current.set(e.pagePosition);
      }}
      onMouseUp={e=>{
        if (e.button==="right") { end(false); return; }
        if (!start() || e.button!=="left") return;
        current.set(e.pagePosition);
        end(true);
      }}
    >
      <Image
        // The fixed-path BMP the capture wrote: the path is the cache key
        // and never changes, so the decoded-image cache replaces one entry
        // per capture. A `data:` URI keys by content — every shot unique —
        // and measured, entries whose views died with their window are
        // never evicted: each capture leaked a full-screen bitmap (~36 MB).
        src={state.shot.file}
        class="absolute inset-0"
        style={{ width: "100%", height: "100%", pointerEvents:"none", opacity: 1, objectFit: "fill", objectPosition: "top left" }}
      />
      {/* Before a drag the whole screen rests dimmed; once a selection
          exists the dim lifts inside it (snipping-tool style cutout) so the
          user sees exactly what will be captured. */}
      {rect() ? (
        <>
          <View class="absolute left-0 right-0 top-0" style={{ height: rect()!.y, backgroundColor: "rgba(0,0,0,0.35)" }} />
          <View class="absolute left-0 right-0 bottom-0" style={{ top: rect()!.y + rect()!.height, backgroundColor: "rgba(0,0,0,0.35)" }} />
          <View class="absolute left-0" style={{ top: rect()!.y, height: rect()!.height, width: rect()!.x, backgroundColor: "rgba(0,0,0,0.35)" }} />
          <View class="absolute right-0" style={{ top: rect()!.y, height: rect()!.height, left: rect()!.x + rect()!.width, backgroundColor: "rgba(0,0,0,0.35)" }} />
        </>
      ) : (
        <View class="absolute inset-0" style={{ backgroundColor: "rgba(0,0,0,0.35)" }} />
      )}
      {rect() ? (
        <>
          <View
            class="absolute"
            style={{
              left: rect()!.x,
              top: rect()!.y,
              width: rect()!.width,
              height: rect()!.height,
              borderWidth: 1.5,
              borderColor: accentColors().defaultFill,
              pointerEvents: "none",
            }}
          />
          {rect()!.width >= 16 && rect()!.height >= 16 ? (
            <View
              class="absolute"
              style={{
                left: rect()!.x,
                top: Math.max(8, rect()!.y >= 32 ? rect()!.y - 28 : rect()!.y + 6),
                borderRadius: 4,
                paddingHorizontal: 8,
                paddingVertical: 3,
                backgroundColor: colors.flyoutFill,
                borderWidth: 1,
                borderColor: colors.flyoutStroke,
                pointerEvents: "none",
              }}
            >
              <Text style={{ fontFamily: FLUENT_FONT, fontSize: 11.5, color: colors.textPrimary }}>
                {`${Math.round(rect()!.width)} × ${Math.round(rect()!.height)}`}
              </Text>
            </View>
          ) : null}
        </>
      ) : null}
      <View class="absolute left-0 right-0 items-center" style={{ top: 28, pointerEvents: "none" }}>
        <View style={{ borderRadius: 8, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: colors.flyoutFill, borderWidth: 1, borderColor: colors.flyoutStroke, boxShadow: [{ x: 0, y: 4, blur: 16, color: "rgba(0,0,0,0.4)" }] }}>
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary }}>
            {state.copyOnly ? "拖选取词区域 · 右键或 Esc 取消" : "拖选要翻译的区域 · 右键或 Esc 取消"}
          </Text>
        </View>
      </View>
    </View>
  );
}
