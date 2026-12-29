// WinUI 3 / Fluent 2 design tokens for both Dark and Light themes.
// Every value is sourced directly from microsoft-ui-xaml's theme resources
// (controls/dev/CommonStyles/Common_themeresources_any.xaml Default & Light
// dictionaries) rather than approximations.
// The accent comes live from the user's Windows palette through the Rust
// extension: Dark maps AccentFillColorDefault to SystemAccentColorLight2 and
// AccentTextFillColorPrimary to Light3; Light maps AccentFillColorDefault to
// Dark1 and AccentTextFillColorPrimary to Dark2.
import { signal, colorScheme } from "nsh";
import { Sys } from "app-native";

export const FLUENT_FONT = "Segoe UI Variable Text, Segoe UI, Microsoft YaHei UI, sans-serif";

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

/** WinUI 3 Dark theme tokens — exact Common_themeresources_any.xaml Default values. */
const dark = {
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
  // ControlElevationBorderBrush: in Dark, top edge catches light (Secondary),
  // bottom edge is Default; in Light, ScaleY=-1 flips the shadow to the bottom.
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
  // Subtle lifted surface for the input band over dark Mica (#202020) so it has
  // clear visual separation matching Light mode's translucent white band.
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
const light: typeof dark = {
  // Text
  textPrimary: "rgba(0,0,0,0.895)",         // #E4000000
  textSecondary: "rgba(0,0,0,0.619)",       // #9E000000
  textTertiary: "rgba(0,0,0,0.447)",        // #72000000
  textDisabled: "rgba(0,0,0,0.361)",        // #5C000000
  textInverse: "#FFFFFF",
  textOnAccent: "#FFFFFF",
  textOnAccentSecondary: "rgba(255,255,255,0.702)", // #B3FFFFFF
  // Control fills
  controlFill: "rgba(255,255,255,0.702)",           // #B3FFFFFF
  controlFillHover: "rgba(249,249,249,0.502)",      // #80F9F9F9
  controlFillPressed: "rgba(249,249,249,0.302)",    // #4DF9F9F9
  controlFillDisabled: "rgba(249,249,249,0.302)",   // #4DF9F9F9
  controlInputFill: "rgba(255,255,255,0.702)",      // #B3FFFFFF
  controlInputActive: "#FFFFFF",
  controlStrongFill: "rgba(0,0,0,0.447)",           // #72000000
  controlStrongFillDisabled: "rgba(0,0,0,0.318)",   // #51000000
  controlSolid: "#FFFFFF",
  // Alt fills
  controlAltFill: "rgba(0,0,0,0.024)",              // #06000000
  controlAltFillHover: "rgba(0,0,0,0.059)",         // #0F000000
  controlAltFillPressed: "rgba(0,0,0,0.094)",       // #18000000
  // Pre-blended ToggleSwitch off-knob color (TextFillColorSecondary over light track)
  toggleOffKnob: "#5C5C5C",
  // Strokes
  controlStroke: "rgba(0,0,0,0.059)",               // #0F000000
  controlStrokeSecondary: "rgba(0,0,0,0.161)",      // #29000000
  // Light ControlElevationBorderBrush flips Secondary to the bottom edge.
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
  // Surfaces
  layerFill: "rgba(255,255,255,0.502)",             // #80FFFFFF
  solidBase: "#F3F3F3",
  solidSecondary: "#EEEEEE",
  solidTertiary: "#F9F9F9",
  solidQuarternary: "#FFFFFF",
  cardFill: "rgba(255,255,255,0.702)",              // #B3FFFFFF
  cardFillSecondary: "rgba(246,246,246,0.502)",     // #80F6F6F6
  // SubtleFill ramp
  subtleFillSecondary: "rgba(0,0,0,0.035)",         // #09000000
  subtleFillTertiary: "rgba(0,0,0,0.024)",          // #06000000
  subtleHover: "rgba(0,0,0,0.035)",
  subtlePressed: "rgba(0,0,0,0.024)",
  flyoutFill: "#F9F9F9",
  acrylicInApp: "rgba(252,252,252,0.92)",
  layerOnAcrylic: "rgba(255,255,255,0.38)",
  // Status — exact XAML Light SystemFillColor*
  systemError: "#C42B1C",
  systemSuccess: "#0F7B0F",
  systemCaution: "#9D5D00",
  systemAttentionBackground: "rgba(246,246,246,0.65)",
  systemSuccessBackground: "#DFF6DD",
  systemCautionBackground: "#FFF4CE",
  systemErrorBackground: "#FDE7E9",
  // Subtle destructive button surface
  destructiveFill: "rgba(196,43,28,0.07)",
  destructiveFillHover: "rgba(196,43,28,0.12)",
  destructiveFillPressed: "rgba(196,43,28,0.05)",
  destructiveStroke: "rgba(196,43,28,0.22)",
};

export const colors: typeof dark = Object.defineProperties(
  {} as typeof dark,
  Object.fromEntries(
    Object.keys(dark).map((k) => [
      k,
      {
        enumerable: true,
        get: () => (colorScheme() === "light" ? light : dark)[k as keyof typeof dark],
      },
    ]),
  ),
);

/** The accent ramp resolved for the active color scheme. */
export function accentColors() {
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
  control: 4,
  overlay: 8,
};
