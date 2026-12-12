// WinUI 3 / Fluent design tokens for the dark theme. Every value here is the
// exact figure from microsoft-ui-xaml's theme resources
// (controls/dev/CommonStyles/Common_themeresources_any.xaml dark section)
// rather than an approximation: alphas and RGBs match the XAML one to one.
// The accent comes live from the user's system palette through the Rust
// extension; the dark theme maps AccentFillColorDefault to
// SystemAccentColorLight2 and accent text to Light3.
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

/** WinUI dark theme colors — exact XAML values, color #AARRGGBB converted to
 * rgba(r,g,b,a/255). */
const dark = {
  // Text
  textPrimary: "#FFFFFF",
  textSecondary: "rgba(255,255,255,0.773)",
  textTertiary: "rgba(255,255,255,0.529)",
  textDisabled: "rgba(255,255,255,0.365)",
  textOnAccent: "#000000",
  textOnAccentSecondary: "rgba(0,0,0,0.502)",
  // Control fills
  controlFill: "rgba(255,255,255,0.059)",
  controlFillHover: "rgba(255,255,255,0.082)",
  controlFillPressed: "rgba(255,255,255,0.031)",
  controlFillDisabled: "rgba(255,255,255,0.043)",
  // Per the XAML, text controls rest on ControlFillColorDefault — the same as
  // controlFill; the distinct fill only appears while focused.
  controlInputFill: "rgba(255,255,255,0.059)",
  controlInputActive: "rgba(30,30,30,0.702)",
  controlStrongFill: "rgba(255,255,255,0.545)",
  controlStrongFillDisabled: "rgba(255,255,255,0.247)",
  controlSolid: "#454545",
  // Alt fills (the toggle's off track among others)
  controlAltFill: "rgba(0,0,0,0.098)",
  controlAltFillHover: "rgba(255,255,255,0.043)",
  controlAltFillPressed: "rgba(255,255,255,0.071)",
  // Strokes
  controlStroke: "rgba(255,255,255,0.071)",
  controlStrokeSecondary: "rgba(255,255,255,0.094)",
  controlStrokeOnAccent: "rgba(255,255,255,0.078)",
  controlStrokeOnAccentBottom: "rgba(0,0,0,0.137)",
  controlStrokeStrong: "rgba(255,255,255,0.545)",
  cardStroke: "rgba(0,0,0,0.098)",
  dividerStroke: "rgba(255,255,255,0.082)",
  surfaceStroke: "rgba(117,117,117,0.40)",
  flyoutStroke: "rgba(0,0,0,0.20)",
  focusOuter: "#FFFFFF",
  focusInner: "rgba(0,0,0,0.702)",
  // Surfaces (dark)
  layerFill: "rgba(58,58,58,0.298)",
  solidBase: "#202020",
  solidSecondary: "#1C1C1C",
  solidTertiary: "#282828",
  solidQuarternary: "#2C2C2C",
  cardFill: "rgba(255,255,255,0.051)",
  cardFillSecondary: "rgba(255,255,255,0.031)",
  // SubtleFill ramp, exact XAML alphas (dark): secondary is the lighter
  // #0FFFFFFF, tertiary the darker #0AFFFFFF. Controls hover at secondary
  // and press to tertiary; selected nav rows rest at secondary and darken
  // on hover, which is why both names exist.
  subtleFillSecondary: "rgba(255,255,255,0.059)",
  subtleFillTertiary: "rgba(255,255,255,0.039)",
  subtleHover: "rgba(255,255,255,0.059)",
  subtlePressed: "rgba(255,255,255,0.039)",
  flyoutFill: "#2C2C2C",
  acrylicInApp: "rgba(32,32,32,0.80)",
  // Status
  systemError: "#FF99A4",
  systemSuccess: "#6CCB5F",
  systemCaution: "#FCE100",
  // SystemFillColor* backgrounds, XAML dark values (Common_themeresources
  // lines 84-89): SOLID fills, not translucents — caution #433519, critical
  // #442726, attention a thin #08FFFFFF. The InfoBar and the KeyVisual
  // warning state both ride them.
  systemCautionBackground: "#433519",
  systemErrorBackground: "#442726",
  // CmdPal surfaces, straight from the Command Palette's Theme.Normal.xaml:
  // the top bar rests on #50202020, the bottom bar is transparent, and the
  // structural hairlines ride CardStrokeColorDefault.
  layerOnAcrylic: "rgba(32,32,32,0.31)",
};

const light: typeof dark = {
  ...dark,
  textPrimary:"#191919",textSecondary:"#505050",textTertiary:"#666666",textDisabled:"#929292",
  textOnAccent:"#FFFFFF",textOnAccentSecondary:"#EDEDED",controlFill:"#FFFFFFB3",controlFillHover:"#FFFFFF88",
  controlFillPressed:"#F5F5F588",controlFillDisabled:"#FFFFFF55",controlInputFill:"#FFFFFFBF",controlInputActive:"#FFFFFF",
  controlStrongFill:"#656565",controlStrongFillDisabled:"#A0A0A0",controlSolid:"#F4F4F4",controlAltFill:"#0000000A",
  controlAltFillHover:"#0000000F",controlAltFillPressed:"#00000015",controlStroke:"#00000018",controlStrokeSecondary:"#00000033",
  controlStrokeStrong:"#00000072",cardStroke:"#00000014",dividerStroke:"#00000019",focusOuter:"#121212",focusInner:"#FFFFFF",
  layerFill:"#FFFFFF60",solidBase:"#F3F3F3",solidSecondary:"#EEEEEE",solidTertiary:"#F9F9F9",solidQuarternary:"#FCFCFC",
  cardFill:"#FFFFFFBA",cardFillSecondary:"#FFFFFF80",subtleFillSecondary:"#0000000A",subtleFillTertiary:"#00000006",
  subtleHover:"#0000000C",subtlePressed:"#00000010",flyoutFill:"#FAFAFA",acrylicInApp:"#FAFAFADF",
  systemError:"#B00020",systemCaution:"#835600",systemSuccess:"#136B32",systemErrorBackground:"#FDE7E9",systemCautionBackground:"#FFF4CE",layerOnAcrylic:"#FFFFFF70",
};
export const colors: typeof dark = Object.defineProperties({} as typeof dark,
  Object.fromEntries(Object.keys(dark).map(k=>[k,{enumerable:true,get:()=> (colorScheme()==="light"?light:dark)[k as keyof typeof dark]}])));

/** The accent ramp resolved for the dark theme: fills ride Light2 (hover and
 * pressed fade it by 10/20% per the XAML), text rides Light3. */
export function accentColors() {
  const palette = accent();
  if (colorScheme()==="light") return {defaultFill:palette.dark1,hoverFill:palette.dark1+"E6",pressedFill:palette.dark1+"CC",disabledFill:"#AAAAAA",text:palette.dark2};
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

/** Common style fragments, so controls stay consistent. */
export const controlBase = {
  borderRadius: radii.control,
  borderWidth: 1,
  borderColor: colors.controlStroke,
  backgroundColor: colors.controlFill,
} as const;

export const cardBase = {
  borderRadius: radii.control,
  borderWidth: 1,
  borderColor: colors.cardStroke,
  backgroundColor: colors.cardFill,
} as const;
