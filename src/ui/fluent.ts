// Dual-platform native design tokens:
// - Windows: exact WinUI 3 / Fluent 2 XAML Common_themeresources_any.xaml values
//   with live system accent ramp read from the Windows Registry.
// - macOS: native Apple HIG & Liquid Glass (macOS 26+) calibrated tokens with
//   live system accent color from NSH's reactive `accentColor()`.
import { accentColor, colorScheme, signal } from "nsh";
import { Sys } from "app-native";
import { isMac } from "./platform";

export const WINUI_FONT = "Segoe UI Variable Text, Segoe UI, Microsoft YaHei UI, sans-serif";
export const MACOS_FONT = "-apple-system, BlinkMacSystemFont, PingFang SC, Hiragino Sans GB, sans-serif";

/** Active system UI font family for the current OS. */
export const FLUENT_FONT: string = isMac() ? MACOS_FONT : WINUI_FONT;

export interface AccentPalette {
  light3: string;
  light2: string;
  light1: string;
  base: string;
  dark1: string;
  dark2: string;
  dark3: string;
}

// Fallback: the Windows 11 default blue ramp (#0078D4 family), used only
// until the registry read resolves.
const FALLBACK_ACCENT: AccentPalette = {
  light3: "#92C0E9",
  light2: "#60A8E8",
  light1: "#3B99E6",
  base: "#0078D4",
  dark1: "#005A9E",
  dark2: "#004377",
  dark3: "#002B4E",
};

export const accent = signal<AccentPalette>(FALLBACK_ACCENT);

if (!isMac()) {
  try {
    void Sys.accentColors().then((raw) => {
      try {
        const parsed = JSON.parse(raw) as AccentPalette;
        if (typeof parsed.light1 === "string") accent.set(parsed);
      } catch {
        // Keep the fallback.
      }
    }).catch(() => {});
  } catch {
    // Platform without the extension bridge.
  }
}

/** WinUI 3 Dark theme tokens — exact Common_themeresources_any.xaml Default values. */
const winDark = {
  // Text
  textPrimary: "#FFFFFF",
  textSecondary: "rgba(255,255,255,0.773)", // #C5FFFFFF
  textTertiary: "rgba(255,255,255,0.529)",  // #87FFFFFF
  textDisabled: "rgba(255,255,255,0.365)",  // #5DFFFFFF
  textInverse: "rgba(0,0,0,0.895)",         // #E4000000
  textOnAccent: "#000000",
  textOnAccentSecondary: "rgba(0,0,0,0.502)",
  // Control fills
  controlFill: "rgba(255,255,255,0.059)",         // #0FFFFFFF
  controlFillHover: "rgba(255,255,255,0.082)",    // #15FFFFFF
  controlFillPressed: "rgba(255,255,255,0.031)",  // #08FFFFFF
  controlFillDisabled: "rgba(255,255,255,0.043)", // #0BFFFFFF
  controlInputFill: "rgba(255,255,255,0.059)",
  controlInputActive: "rgba(30,30,30,0.702)",     // #B31E1E1E
  controlStrongFill: "rgba(255,255,255,0.545)",   // #8BFFFFFF
  controlStrongFillDisabled: "rgba(255,255,255,0.247)", // #3FFFFFFF
  controlSolid: "#454545",
  // Alt fills (ToggleSwitch off track)
  controlAltFill: "rgba(0,0,0,0.098)",            // #19000000
  controlAltFillHover: "rgba(255,255,255,0.043)", // #0BFFFFFF
  controlAltFillPressed: "rgba(255,255,255,0.071)", // #12FFFFFF
  // Pre-blended ToggleSwitch off-knob color (TextFillColorSecondary over dark track)
  toggleOffKnob: "#CECECF",
  // Strokes
  controlStroke: "rgba(255,255,255,0.071)",          // #12FFFFFF
  controlStrokeSecondary: "rgba(255,255,255,0.094)", // #18FFFFFF
  controlElevationTop: "rgba(255,255,255,0.094)",
  controlElevationBottom: "rgba(255,255,255,0.071)",
  controlStrokeOnAccent: "rgba(255,255,255,0.078)",        // #14FFFFFF
  controlStrokeOnAccentBottom: "rgba(0,0,0,0.137)",        // #23000000
  controlStrokeStrong: "rgba(255,255,255,0.545)",          // #8BFFFFFF
  cardStroke: "rgba(0,0,0,0.098)",                         // #19000000
  expanderDivider: "rgba(0,0,0,0.32)",
  dividerStroke: "rgba(255,255,255,0.082)",                // #15FFFFFF
  surfaceStroke: "rgba(117,117,117,0.40)",                 // #66757575
  flyoutStroke: "rgba(0,0,0,0.20)",                        // #33000000
  focusOuter: "#FFFFFF",
  focusInner: "rgba(0,0,0,0.702)",
  // Surfaces
  layerFill: "rgba(58,58,58,0.298)",    // #4C3A3A3A
  solidBase: "#202020",
  solidSecondary: "#1C1C1C",
  solidTertiary: "#282828",
  solidQuarternary: "#2C2C2C",
  cardFill: "rgba(255,255,255,0.051)",          // #0DFFFFFF
  cardFillSecondary: "rgba(255,255,255,0.031)", // #08FFFFFF
  // SubtleFill ramp
  subtleFillSecondary: "rgba(255,255,255,0.059)", // #0FFFFFFF
  subtleFillTertiary: "rgba(255,255,255,0.039)",  // #0AFFFFFF
  subtleHover: "rgba(255,255,255,0.059)",
  subtlePressed: "rgba(255,255,255,0.039)",
  flyoutFill: "#2C2C2C",
  acrylicInApp: "rgba(32,32,32,0.88)",
  layerOnAcrylic: "rgba(255,255,255,0.036)",
  // Status — exact XAML SystemFillColor*
  systemError: "#FF99A4",
  systemSuccess: "#6CCB5F",
  systemCaution: "#FCE100",
  systemAttentionBackground: "rgba(255,255,255,0.031)", // #08FFFFFF
  systemSuccessBackground: "#393D1B",
  systemCautionBackground: "#433519",
  systemErrorBackground: "#442726",
  // Subtle destructive button surface
  destructiveFill: "rgba(255,153,164,0.10)",
  destructiveFillHover: "rgba(255,153,164,0.16)",
  destructiveFillPressed: "rgba(255,153,164,0.07)",
  destructiveStroke: "rgba(255,153,164,0.26)",
};

/** WinUI 3 Light theme tokens — exact Common_themeresources_any.xaml Light values. */
const winLight: typeof winDark = {
  textPrimary: "rgba(0,0,0,0.895)",         // #E4000000
  textSecondary: "rgba(0,0,0,0.619)",       // #9E000000
  textTertiary: "rgba(0,0,0,0.447)",        // #72000000
  textDisabled: "rgba(0,0,0,0.361)",        // #5C000000
  textInverse: "#FFFFFF",
  textOnAccent: "#FFFFFF",
  textOnAccentSecondary: "rgba(255,255,255,0.702)", // #B3FFFFFF
  controlFill: "rgba(255,255,255,0.702)",           // #B3FFFFFF
  controlFillHover: "rgba(249,249,249,0.502)",      // #80F9F9F9
  controlFillPressed: "rgba(249,249,249,0.302)",    // #4DF9F9F9
  controlFillDisabled: "rgba(249,249,249,0.302)",   // #4DF9F9F9
  controlInputFill: "rgba(255,255,255,0.702)",      // #B3FFFFFF
  controlInputActive: "#FFFFFF",
  controlStrongFill: "rgba(0,0,0,0.447)",           // #72000000
  controlStrongFillDisabled: "rgba(0,0,0,0.318)",   // #51000000
  controlSolid: "#FFFFFF",
  controlAltFill: "rgba(0,0,0,0.024)",              // #06000000
  controlAltFillHover: "rgba(0,0,0,0.059)",         // #0F000000
  controlAltFillPressed: "rgba(0,0,0,0.094)",       // #18000000
  toggleOffKnob: "#5C5C5C",
  controlStroke: "rgba(0,0,0,0.059)",               // #0F000000
  controlStrokeSecondary: "rgba(0,0,0,0.161)",      // #29000000
  controlElevationTop: "rgba(0,0,0,0.059)",
  controlElevationBottom: "rgba(0,0,0,0.161)",
  controlStrokeOnAccent: "rgba(255,255,255,0.078)", // #14FFFFFF
  controlStrokeOnAccentBottom: "rgba(0,0,0,0.40)",  // #66000000
  controlStrokeStrong: "rgba(0,0,0,0.447)",         // #72000000
  cardStroke: "rgba(0,0,0,0.059)",                  // #0F000000
  expanderDivider: "rgba(0,0,0,0.068)",
  dividerStroke: "rgba(0,0,0,0.059)",               // #0F000000
  surfaceStroke: "rgba(117,117,117,0.40)",          // #66757575
  flyoutStroke: "rgba(0,0,0,0.059)",                // #0F000000
  focusOuter: "rgba(0,0,0,0.895)",                  // #E4000000
  focusInner: "rgba(255,255,255,0.702)",            // #B3FFFFFF
  layerFill: "rgba(255,255,255,0.502)",             // #80FFFFFF
  solidBase: "#F3F3F3",
  solidSecondary: "#EEEEEE",
  solidTertiary: "#F9F9F9",
  solidQuarternary: "#FFFFFF",
  cardFill: "rgba(255,255,255,0.702)",              // #B3FFFFFF
  cardFillSecondary: "rgba(246,246,246,0.502)",     // #80F6F6F6
  subtleFillSecondary: "rgba(0,0,0,0.035)",         // #09000000
  subtleFillTertiary: "rgba(0,0,0,0.024)",          // #06000000
  subtleHover: "rgba(0,0,0,0.035)",
  subtlePressed: "rgba(0,0,0,0.024)",
  flyoutFill: "#F9F9F9",
  acrylicInApp: "rgba(252,252,252,0.92)",
  layerOnAcrylic: "rgba(255,255,255,0.38)",
  systemError: "#C42B1C",
  systemSuccess: "#0F7B0F",
  systemCaution: "#9D5D00",
  systemAttentionBackground: "rgba(246,246,246,0.65)",
  systemSuccessBackground: "#DFF6DD",
  systemCautionBackground: "#FFF4CE",
  systemErrorBackground: "#FDE7E9",
  destructiveFill: "rgba(196,43,28,0.07)",
  destructiveFillHover: "rgba(196,43,28,0.12)",
  destructiveFillPressed: "rgba(196,43,28,0.05)",
  destructiveStroke: "rgba(196,43,28,0.22)",
};

/** macOS Dark (Liquid Glass / HIG) tokens — luminous glass rims and clean Apple contrast. */
const macDark: typeof winDark = {
  textPrimary: "rgba(255,255,255,0.94)",
  textSecondary: "rgba(255,255,255,0.66)",
  textTertiary: "rgba(255,255,255,0.44)",
  textDisabled: "rgba(255,255,255,0.28)",
  textInverse: "rgba(0,0,0,0.88)",
  textOnAccent: "#FFFFFF",
  textOnAccentSecondary: "rgba(255,255,255,0.78)",
  controlFill: "rgba(255,255,255,0.085)",
  controlFillHover: "rgba(255,255,255,0.13)",
  controlFillPressed: "rgba(255,255,255,0.055)",
  controlFillDisabled: "rgba(255,255,255,0.04)",
  controlInputFill: "rgba(255,255,255,0.075)",
  controlInputActive: "rgba(28,28,32,0.72)",
  controlStrongFill: "rgba(255,255,255,0.42)",
  controlStrongFillDisabled: "rgba(255,255,255,0.20)",
  controlSolid: "#3A3A3C",
  controlAltFill: "rgba(255,255,255,0.16)",
  controlAltFillHover: "rgba(255,255,255,0.22)",
  controlAltFillPressed: "rgba(255,255,255,0.12)",
  toggleOffKnob: "#FFFFFF",
  controlStroke: "rgba(255,255,255,0.12)",
  controlStrokeSecondary: "rgba(255,255,255,0.16)",
  controlElevationTop: "rgba(255,255,255,0.20)",
  controlElevationBottom: "rgba(255,255,255,0.08)",
  controlStrokeOnAccent: "rgba(255,255,255,0.18)",
  controlStrokeOnAccentBottom: "rgba(0,0,0,0.22)",
  controlStrokeStrong: "rgba(255,255,255,0.34)",
  cardStroke: "rgba(255,255,255,0.11)",
  expanderDivider: "rgba(255,255,255,0.09)",
  dividerStroke: "rgba(255,255,255,0.095)",
  surfaceStroke: "rgba(255,255,255,0.14)",
  flyoutStroke: "rgba(255,255,255,0.16)",
  focusOuter: "rgba(10,132,255,0.75)",
  focusInner: "rgba(0,0,0,0.5)",
  layerFill: "rgba(255,255,255,0.055)",
  solidBase: "#1E1E22",
  solidSecondary: "#18181B",
  solidTertiary: "#26262B",
  solidQuarternary: "#2C2C32",
  cardFill: "rgba(255,255,255,0.068)",
  cardFillSecondary: "rgba(255,255,255,0.042)",
  subtleFillSecondary: "rgba(255,255,255,0.095)",
  subtleFillTertiary: "rgba(255,255,255,0.06)",
  subtleHover: "rgba(255,255,255,0.095)",
  subtlePressed: "rgba(255,255,255,0.06)",
  flyoutFill: "rgba(32,32,36,0.78)",
  acrylicInApp: "rgba(28,28,32,0.82)",
  layerOnAcrylic: "rgba(255,255,255,0.05)",
  systemError: "#FF453A",
  systemSuccess: "#30D158",
  systemCaution: "#FFD60A",
  systemAttentionBackground: "rgba(10,132,255,0.14)",
  systemSuccessBackground: "rgba(48,209,88,0.15)",
  systemCautionBackground: "rgba(255,214,10,0.15)",
  systemErrorBackground: "rgba(255,69,58,0.16)",
  destructiveFill: "rgba(255,69,58,0.14)",
  destructiveFillHover: "rgba(255,69,58,0.22)",
  destructiveFillPressed: "rgba(255,69,58,0.10)",
  destructiveStroke: "rgba(255,69,58,0.32)",
};

/** macOS Light (Liquid Glass / HIG) tokens — crisp translucent glass surfaces & hairline rims. */
const macLight: typeof winDark = {
  textPrimary: "rgba(0,0,0,0.88)",
  textSecondary: "rgba(0,0,0,0.58)",
  textTertiary: "rgba(0,0,0,0.40)",
  textDisabled: "rgba(0,0,0,0.26)",
  textInverse: "#FFFFFF",
  textOnAccent: "#FFFFFF",
  textOnAccentSecondary: "rgba(255,255,255,0.82)",
  controlFill: "rgba(255,255,255,0.72)",
  controlFillHover: "rgba(255,255,255,0.88)",
  controlFillPressed: "rgba(235,235,240,0.78)",
  controlFillDisabled: "rgba(255,255,255,0.38)",
  controlInputFill: "rgba(255,255,255,0.68)",
  controlInputActive: "rgba(255,255,255,0.92)",
  controlStrongFill: "rgba(0,0,0,0.30)",
  controlStrongFillDisabled: "rgba(0,0,0,0.16)",
  controlSolid: "#FFFFFF",
  controlAltFill: "rgba(0,0,0,0.12)",
  controlAltFillHover: "rgba(0,0,0,0.16)",
  controlAltFillPressed: "rgba(0,0,0,0.20)",
  toggleOffKnob: "#FFFFFF",
  controlStroke: "rgba(0,0,0,0.085)",
  controlStrokeSecondary: "rgba(0,0,0,0.12)",
  controlElevationTop: "rgba(255,255,255,0.92)",
  controlElevationBottom: "rgba(0,0,0,0.12)",
  controlStrokeOnAccent: "rgba(255,255,255,0.24)",
  controlStrokeOnAccentBottom: "rgba(0,0,0,0.18)",
  controlStrokeStrong: "rgba(0,0,0,0.24)",
  cardStroke: "rgba(0,0,0,0.075)",
  expanderDivider: "rgba(0,0,0,0.065)",
  dividerStroke: "rgba(0,0,0,0.075)",
  surfaceStroke: "rgba(0,0,0,0.10)",
  flyoutStroke: "rgba(0,0,0,0.10)",
  focusOuter: "rgba(0,122,255,0.65)",
  focusInner: "rgba(255,255,255,0.85)",
  layerFill: "rgba(255,255,255,0.52)",
  solidBase: "#F5F5F7",
  solidSecondary: "#ECECEF",
  solidTertiary: "#FFFFFF",
  solidQuarternary: "#FFFFFF",
  cardFill: "rgba(255,255,255,0.62)",
  cardFillSecondary: "rgba(255,255,255,0.44)",
  subtleFillSecondary: "rgba(0,0,0,0.055)",
  subtleFillTertiary: "rgba(0,0,0,0.085)",
  subtleHover: "rgba(0,0,0,0.055)",
  subtlePressed: "rgba(0,0,0,0.085)",
  flyoutFill: "rgba(252,252,254,0.82)",
  acrylicInApp: "rgba(250,250,252,0.86)",
  layerOnAcrylic: "rgba(255,255,255,0.42)",
  systemError: "#FF3B30",
  systemSuccess: "#34C759",
  systemCaution: "#FF9F0A",
  systemAttentionBackground: "rgba(0,122,255,0.09)",
  systemSuccessBackground: "rgba(52,199,89,0.12)",
  systemCautionBackground: "rgba(255,159,10,0.13)",
  systemErrorBackground: "rgba(255,59,48,0.11)",
  destructiveFill: "rgba(255,59,48,0.09)",
  destructiveFillHover: "rgba(255,59,48,0.15)",
  destructiveFillPressed: "rgba(255,59,48,0.06)",
  destructiveStroke: "rgba(255,59,48,0.26)",
};

function activePalette(): typeof winDark {
  const light = colorScheme() === "light";
  if (isMac()) return light ? macLight : macDark;
  return light ? winLight : winDark;
}

export const colors: typeof winDark = Object.defineProperties(
  {} as typeof winDark,
  Object.fromEntries(
    Object.keys(winDark).map((k) => [
      k,
      {
        enumerable: true,
        get: () => activePalette()[k as keyof typeof winDark],
      },
    ]),
  ),
);

function withHexAlpha(hex: string, alphaHex: string): string {
  return /^#[0-9a-fA-F]{6}$/.test(hex) ? `${hex}${alphaHex}` : hex;
}

/** The accent ramp resolved for the active OS and color scheme. */
export function accentColors() {
  if (isMac()) {
    const light = colorScheme() === "light";
    const sys = accentColor() || (light ? "#007AFF" : "#0A84FF");
    return {
      defaultFill: sys,
      hoverFill: withHexAlpha(sys, "E6"),
      pressedFill: withHexAlpha(sys, "CC"),
      disabledFill: light ? "rgba(0,0,0,0.18)" : "rgba(255,255,255,0.16)",
      text: sys,
    };
  }
  const palette = accent();
  if (colorScheme() === "light") {
    return {
      defaultFill: palette.dark1,
      hoverFill: palette.dark1 + "E6",
      pressedFill: palette.dark1 + "CC",
      disabledFill: "rgba(0,0,0,0.216)",
      text: palette.dark2,
    };
  }
  return {
    defaultFill: palette.light2,
    hoverFill: palette.light2 + "E6",
    pressedFill: palette.light2 + "CC",
    disabledFill: "rgba(255,255,255,0.157)",
    text: palette.light3,
  };
}

export const radii = {
  get control() {
    return isMac() ? 8 : 4;
  },
  get card() {
    return isMac() ? 12 : 4;
  },
  get overlay() {
    return isMac() ? 14 : 8;
  },
};
