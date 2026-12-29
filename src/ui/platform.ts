// Platform appearance helpers: keeps Windows strictly on WinUI 3 / Fluent 2
// while giving macOS native Apple HIG + Liquid Glass (macOS 26+) and
// NSVisualEffectView (macOS 14-15) materials.
import { colorScheme, platform, type MacOsBackdrop, type ViewStyle } from "nsh";

/** Optional test override so headless tests can exercise both Windows and macOS branches. */
let platformOverride: { os: string; version: string } | null = null;

export function setPlatformOverrideForTest(next: { os: string; version: string } | null): void {
  platformOverride = next;
}

export function currentOs(): string {
  return platformOverride?.os ?? platform.os;
}

export function currentOsMajor(): number {
  const raw = platformOverride?.version ?? platform.version ?? "0";
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function isMac(): boolean {
  return currentOs() === "macos";
}

export function isMacLiquidGlass(): boolean {
  return isMac() && currentOsMajor() >= 26;
}

export function isMacPreLiquid(): boolean {
  return isMac() && currentOsMajor() < 26;
}

/** Behind-window AppKit NSVisualEffectView backdrop on macOS 14-15 ONLY.
 * On macOS 26+, an explicit `macos.backdrop` overrides `glassEffect`, so we
 * MUST return undefined there and let `glassEffect` render Liquid Glass. */
export function macWindowBackdrop(
  material: NonNullable<MacOsBackdrop["material"]> = "underWindowBackground",
): { backdrop: MacOsBackdrop } | undefined {
  if (!isMacPreLiquid()) return undefined;
  return {
    backdrop: {
      material,
      blending: "behindWindow",
      state: "active",
    },
  };
}

/** Platform-calibrated Liquid Glass surface style for macOS, empty on Windows.
 * - macOS 26+: native `NSGlassEffectView` (`glassEffect`) + calibrated `glassTintColor`
 *   + Apple continuous corner curvature (`borderCurve: "continuous"`).
 * - macOS 14-15: `backdropFilter` blur + translucent surface tint (paired with
 *   `macWindowBackdrop` on root windows so desktop behind the window blurs too). */
export function macGlassStyle(
  kind: "window" | "sidebar" | "popover" | "pill" | "control" | "card",
  radius?: number,
): ViewStyle {
  if (!isMac()) return {};
  const dark = colorScheme() !== "light";
  const glass = isMacLiquidGlass();

  switch (kind) {
    case "window":
      return {
        borderCurve: "continuous",
        ...(glass
          ? {
              glassEffect: "regular",
              glassTintColor: dark ? "rgba(22, 22, 26, 0.42)" : "rgba(255, 255, 255, 0.56)",
              backgroundColor: dark ? "rgba(20, 20, 24, 0.24)" : "rgba(255, 255, 255, 0.28)",
            }
          : {
              backdropFilter: "blur(26px) saturate(1.45)",
              backgroundColor: dark ? "rgba(28, 28, 32, 0.78)" : "rgba(246, 246, 249, 0.80)",
            }),
        ...(radius !== undefined ? { borderRadius: radius } : {}),
      };
    case "sidebar":
      return {
        borderRadius: radius ?? 16,
        borderCurve: "continuous",
        ...(glass
          ? {
              glassEffect: "regular",
              glassTintColor: dark ? "rgba(28, 28, 34, 0.34)" : "rgba(255, 255, 255, 0.46)",
              backgroundColor: dark ? "rgba(255, 255, 255, 0.04)" : "rgba(255, 255, 255, 0.22)",
              borderWidth: 0.5,
              borderColor: dark ? "rgba(255, 255, 255, 0.14)" : "rgba(0, 0, 0, 0.07)",
              borderTopColor: dark ? "rgba(255, 255, 255, 0.22)" : "rgba(255, 255, 255, 0.85)",
            }
          : {
              backgroundColor: dark ? "rgba(255, 255, 255, 0.05)" : "rgba(0, 0, 0, 0.035)",
              borderWidth: 0.5,
              borderColor: dark ? "rgba(255, 255, 255, 0.09)" : "rgba(0, 0, 0, 0.07)",
            }),
      };
    case "popover":
      return {
        borderRadius: radius ?? 14,
        borderCurve: "continuous",
        ...(glass
          ? {
              glassEffect: "regular",
              glassTintColor: dark ? "rgba(26, 26, 30, 0.52)" : "rgba(255, 255, 255, 0.68)",
              backgroundColor: dark ? "rgba(24, 24, 28, 0.32)" : "rgba(255, 255, 255, 0.36)",
            }
          : {
              backdropFilter: "blur(24px) saturate(1.5)",
              backgroundColor: dark ? "rgba(34, 34, 38, 0.88)" : "rgba(250, 250, 252, 0.90)",
            }),
      };
    case "pill":
      return {
        borderRadius: radius ?? 9999,
        borderCurve: "continuous",
        ...(glass
          ? {
              glassEffect: "regular interactive",
              backdropFilter: "blur(18px)",
            }
          : {}),
      };
    case "control":
      return {
        borderRadius: radius ?? 8,
        borderCurve: "continuous",
      };
    case "card":
      return {
        borderRadius: radius ?? 12,
        borderCurve: "continuous",
      };
  }
}

/** Formats a keystroke string in each platform's native notation.
 * Windows: `Ctrl+Alt+C`; macOS: `⌃⌥C`. */
export function formatShortcut(combo: string): string {
  const parts = combo
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
  if (!parts.length) return "";
  if (!isMac()) {
    return parts
      .map((p) => {
        const low = p.toLowerCase();
        if (low === "ctrl" || low === "control") return "Ctrl";
        if (low === "alt" || low === "option") return "Alt";
        if (low === "shift") return "Shift";
        if (low === "meta" || low === "cmd" || low === "super" || low === "win") return "Win";
        return p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1);
      })
      .join("+");
  }
  return parts
    .map((p) => {
      const low = p.toLowerCase();
      if (low === "ctrl" || low === "control") return "⌃";
      if (low === "alt" || low === "option") return "⌥";
      if (low === "shift") return "⇧";
      if (low === "meta" || low === "cmd" || low === "super" || low === "win") return "⌘";
      if (low === "enter" || low === "return") return "↩";
      if (low === "escape" || low === "esc") return "⎋";
      if (low === "backspace") return "⌫";
      return p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1);
    })
    .join("");
}
