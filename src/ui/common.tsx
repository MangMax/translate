// Small shared widgets styled as WinUI 3 controls: buttons and icon buttons
// with the Fluent state model (rest/hover/pressed/disabled), the toggle
// switch, combo-box-style pickers and settings cards. State styles are
// native (`hoverStyle`/`activeStyle`), so the interaction needs no JS.
import { Easing, Image, Text, View, createAnimatedValue, createMotion, effect, signal } from "nsh";
import { Input } from "nsh/base";
import { dropdownRequest } from "../state";
import { FLUENT_FONT, accentColors, colors, radii } from "./fluent";
import { isMac } from "./platform";

export { colors, radii, accentColors, FLUENT_FONT };

import { IconImage, motionTokens, metrics } from "./controls/Buttons";
export * from "./controls/Buttons";
export * from "./controls/Select";
export * from "./controls/Toggle";
/** A card surface. Settings-scale cards in Windows 11 measure an 8px radius
 * (verified against the real app's pixels), the fill and stroke come from
 * CardBackgroundFillColorDefault / CardStrokeColorDefault. */
export function FluentCard(props: { children?: any; style?: any; secondary?: boolean }) {
  const mac = isMac();
  return (
    <View
      class="w-full"
      style={[
        {
          // Windows: XAML SettingsCard CornerRadius = ControlCornerRadius (4).
          // macOS: Apple HIG continuous-corner rounded group card (12pt) with subtle top sheen.
          borderRadius: radii.card,
          ...(mac ? { borderCurve: "continuous" as const } : {}),
          borderWidth: mac ? 0.5 : 1,
          borderColor: colors.cardStroke,
          ...(mac ? { borderTopColor: colors.controlElevationTop } : {}),
          backgroundColor: props.secondary ? colors.cardFillSecondary : colors.cardFill,
        },
        props.style,
      ]}
    >
      {props.children}
    </View>
  );
}

/** Wraps children in a view that fades-and-rises into place once, on mount —
 * the shared entrance for cards, results and page content. Distance stays
 * small (8–10px) and the motion ends clean, per the Fluent motion idiom:
 * fast-in with no overshoot on large surfaces. */
export function Entrance(props: { children?: any; delay?: number; distance?: number; duration?: number; style?: any }) {
  const distance = props.distance ?? 8;
  const motion = createMotion({ initial: { opacity: 0, translateY: distance } });
  effect(() => {
    void motion.play({
      keyframes: { opacity: [0, 1], translateY: [distance, 0] },
      duration: props.duration ?? motionTokens.enterDuration,
      delay: props.delay ?? 0,
      easing: "easeOut",
    });
  });
  return <View style={[motion.style, props.style]}>{props.children}</View>;
}

/** The expander chevron, choreographed after WinUI's
 * AnimatedChevronUpDownSmallVisualSource — the Lottie the real control plays,
 * decoded keyframe by keyframe from microsoft-ui-xaml's generated visual
 * source and cross-checked frame by frame against a recording of the WinUI
 * Gallery. It is NOT a plain rotation, and it does not even start rotating
 * right away: NormalOffToNormalOn spans frames 50-79 of the master timeline
 * (483ms), and inside it
 *
 *   rel 0.000-0.431  hold, then the glyph rises 2/48 units (an eighth pixel
 *                    at 12px — sub-perceptual), easing (0.167,0.167)-(0,1)
 *   rel 0.431-0.517  the dive: the glyph plunges 8 units (2px at 12px)
 *                    DOWN on easing (0.85,0)-(0.75,1) — expand dives down,
 *                    collapse mirrors it up — while the chevron sweeps its
 *                    180 degrees: the recording shows the flat horizontal
 *                    intermediate exactly inside this window (~215ms after
 *                    the content slide starts, never before it)
 *   rel 0.517-1.000  the long settle home on easing (0.35,0)-(0,1)
 *
 * Rotation accumulates so repeat toggles never flip backwards. */
export function AnimatedChevron(props: { up: () => boolean; size?: number; color?: string }) {
  const size = props.size ?? 12;
  if (isMac()) {
    // Native macOS disclosure chevron: rotates 0deg (right) -> 90deg (down) smoothly without WinUI's Lottie dive.
    const rotation = createAnimatedValue(props.up() ? 90 : 0);
    let mounted = false;
    effect(() => {
      const target = props.up() ? 90 : 0;
      if (!mounted) {
        mounted = true;
        rotation.set(target);
        return;
      }
      rotation.timing(target, { duration: 160, easing: Easing.bezier(0.22, 1, 0.36, 1) });
    });
    return (
      <View style={{ transform: [{ rotate: rotation }] }}>
        <IconImage name="chevron-right" size={size} color={props.color ?? colors.textSecondary} />
      </View>
    );
  }
  const rotation = createAnimatedValue(props.up() ? 180 : 0);
  const lift = createAnimatedValue(0);
  effect(() => {
    const expanding = props.up();
    const from = expanding ? 0 : 180;
    rotation.keyframes(
      [
        { offset: 0, value: from },
        // The sweep rides the dive and the first half of the settle: the
        // Lottie interpolates it into frame 75 of the 483ms transition —
        // rel 0.517-0.862 — on (0.167,0.167)-(0,1). The Lottie sweeps BACK
        // AND FORTH, not accumulating: NormalOnToNormalOff rotates 180→0
        // (AnimatedChevron.cpp frames 15-25), so collapsing reverses the
        // direction the expand swept.
        { offset: 0.517, value: from, easing: Easing.bezier(0.167, 0.167, 0, 1) },
        { offset: 0.862, value: expanding ? from + 180 : from - 180 },
        { offset: 1, value: expanding ? from + 180 : from - 180 },
      ],
      { duration: 483 },
    );
    lift.keyframes(
      [
        { offset: 0, value: 0, easing: Easing.bezier(0.167, 0.167, 0, 1) },
        // The Lottie's offsets live in a 48px composition box, so one unit
        // is 1/48 of the glyph size. The exact keyframes of the generated
        // visual source (AnimatedChevron.cpp OffsetVector2Animation):
        //   expand   f50 0 → f60 -2u (easing0) → f65 +6u (easing3) → f79 0 (easing2)
        //   collapse mirrored (+2u then -6u)
        // with easing0 = (0.167,0.167,0,1), easing3 = (0.85,0,0.45,1),
        // easing2 = (0.35,0,0,1), at rel 0.345/0.517/1.0 of the segment.
        { offset: 0.345, value: (expanding ? -2 : 2) * (size / 48), easing: Easing.bezier(0.85, 0, 0.45, 1) },
        { offset: 0.517, value: (expanding ? 6 : -6) * (size / 48), easing: Easing.bezier(0.35, 0, 0, 1) },
        { offset: 1, value: 0 },
      ],
      { duration: 483 },
    );
  });
  return (
    <View style={{ transform: [{ translateY: lift }, { rotate: rotation }] }}>
      <IconImage name="chevron-down" size={size} color={props.color ?? colors.textSecondary} />
    </View>
  );
}

/** The SettingsExpander's chevron chip: the toolkit's
 * ExpandCollapseChevronBorder is a real 32x32 box (SettingsExpanderChevron
 * ButtonWidth/Height, margin 0,0,8,0, ControlCornerRadius) whose resting
 * fill is transparent (ExpanderChevronBackground = SubtleFillTransparent)
 * with the subtle-fill ramp on pointer-over and pressed — visible in the
 * WinUI Gallery recording. The glyph inside is the 12px animated chevron. */
export function ExpanderChevron(props: { up: () => boolean; hovered: () => boolean; pressed: () => boolean }) {
  const fill = props.pressed() ? colors.subtleFillTertiary : props.hovered() ? colors.subtleFillSecondary : "transparent";
  return (
    <View
      class="items-center justify-center"
      style={{
        width: 32,
        height: 32,
        borderRadius: radii.control,
        backgroundColor: fill,
        transitionProperty: "colors",
        transitionDuration: motionTokens.fasterDuration,
        transitionTimingFunction: motionTokens.colorEase,
      }}
    >
      {/* Toolkit SettingsExpander.xaml line 558: the AnimatedIcon is 16x16
          (not the NavigationView's 12px chevron) — pixel-confirmed on
          PowerToys, whose expanded chevron spans ~11px of ink. */}
      <AnimatedChevron up={props.up} size={16} color={colors.textPrimary} />
    </View>
  );
}

/** WinUI's ProgressRing, miniaturized: a three-quarter accent arc spinning
 * at a steady linear cadence. Sized for inline use — inside a channel
 * card's header it says "this one is still working" without a word. */
export function FluentSpinner(props: { size?: number }) {
  const size = props.size ?? 14;
  const motion = createMotion();
  effect(() => {
    void motion.play({
      keyframes: { rotate: [0, 360] },
      duration: 1100,
      iterations: "infinite",
      easing: "linear",
    });
  });
  return (
    <View
      accessibilityElementsHidden
      style={[{ width: size, height: size }, { transform: motion.transform }]}
    >
      <Image
        src={`data:image/svg+xml;utf8,${encodeURIComponent(
          `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20" fill="none"><circle cx="10" cy="10" r="7.5" stroke="${accentColors().defaultFill}" stroke-width="2" stroke-linecap="round" stroke-dasharray="35 12"/></svg>`,
        )}`}
        style={{ width: size, height: size }}
      />
    </View>
  );
}

/** One sliding pill of the indeterminate bar, with its own motion. */
function MarqueeDot(props: { width: () => number; delay: number }) {
  const motion = createMotion({ initial: { translateX: 0 } });
  let lastWidth = 0;
  effect(() => {
    const width = props.width();
    if (width < 8 || Math.abs(width - lastWidth) < 4) return;
    lastWidth = width;
    // WinUI's indeterminate bar: pills sweep across with a slight ease,
    // staggered so they read as a stream rather than a block.
    void motion.play({
      keyframes: { translateX: [0, width + 8] },
      duration: 1700,
      iterations: "infinite",
      easing: Easing.bezier(0.4, 0, 0.6, 1),
      delay: props.delay,
    });
  });
  return (
    <View
      style={[
        {
          position: "absolute",
          left: -8,
          top: 0,
          width: 6,
          height: 3,
          borderRadius: 2,
          backgroundColor: accentColors().defaultFill,
        },
        { transform: [{ translateX: motion.translateX }] },
      ]}
    />
  );
}

/** WinUI's indeterminate ProgressBar: small accent pills sweeping a 3px
 * track. The track itself is ControlStrongStrokeColorDefault per the XAML —
 * visible but quiet. */
export function FluentProgressBar() {
  const width = signal(0);
  return (
    <View
      accessibilityLabel="进行中"
      class="w-full"
      onLayout={(e) => width.set(e.bounds.size.width)}
      style={{ height: 3, overflow: "hidden", borderRadius: 2, backgroundColor: colors.controlStrokeStrong }}
    >
      <MarqueeDot width={() => width()} delay={0} />
      <MarqueeDot width={() => width()} delay={300} />
      <MarqueeDot width={() => width()} delay={600} />
    </View>
  );
}

/** WinUI 3 InfoBar (InfoBar_themeresources.xaml): 4px ControlCornerRadius,
 * 1px CardStrokeColorDefault border, exact severity background fill, and
 * 16px severity glyph. Replaces ad-hoc colored text warnings everywhere. */
export function FluentInfoBar(props: {
  severity: "info" | "warning" | "error" | "success";
  title?: string;
  message: string;
  action?: any;
  compact?: boolean;
  style?: any;
}) {
  const palette = () => {
    switch (props.severity) {
      case "error":
        return { bg: colors.systemErrorBackground, icon: "error-circle", fg: colors.systemError };
      case "warning":
        return { bg: colors.systemCautionBackground, icon: "warning", fg: colors.systemCaution };
      case "success":
        return { bg: colors.systemSuccessBackground, icon: "check-circle", fg: colors.systemSuccess };
      default:
        return { bg: colors.systemAttentionBackground, icon: "info-circle", fg: accentColors().text };
    }
  };
  const p = palette();
  return (
    <View
      role={props.severity === "error" || props.severity === "warning" ? "alert" : "status"}
      class="flex-row items-center"
      style={[
        {
          minHeight: props.compact ? 38 : 46,
          paddingHorizontal: props.compact ? 12 : 16,
          paddingVertical: props.compact ? 8 : 11,
          gap: 12,
          borderRadius: radii.control,
          borderWidth: 1,
          borderColor: colors.cardStroke,
          backgroundColor: p.bg,
        },
        props.style,
      ]}
    >
      <View class="items-center justify-center" style={{ width: 16, height: 16 }}>
        <IconImage name={p.icon} size={16} color={p.fg} />
      </View>
      <View class="flex-1" style={{ minWidth: 0 }}>
        {props.title ? (
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, fontWeight: "600", color: colors.textPrimary, lineHeight: 18 }}>
            {props.title}
          </Text>
        ) : null}
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12.5, color: props.title ? colors.textSecondary : colors.textPrimary, lineHeight: 18, marginTop: props.title ? 2 : 0 }}>
          {props.message}
        </Text>
      </View>
      {props.action ?? null}
    </View>
  );
}

/** A WinUI TextBox, exact to the XAML: rest fill ControlFillColorDefault,
 * elevation border with the distinctive strong bottom edge
 * (ControlStrongStrokeColorDefault) — one pixel tall at rest
 * (TextControlBorderThemeThickness is a uniform 1; only the FOCUSED state
 * thickens to 1,1,1,2), placeholder in TextFillColorSecondary, padding
 * 10,5,6,6 and the 14px control font. Pointer-over lifts the fill to
 * ControlFillColorSecondary (TextBox_themeresources.xaml line 24).
 * Focused: the fill shifts to ControlFillColorInputActive and the bottom
 * edge becomes the 2px Accent line. */
export function FluentTextBox(props: {
  value: () => string;
  onChange: (value: string) => void;
  placeholder?: string;
  accessibilityLabel?: string;
  masked?: boolean;
  width?: number;
  multiline?: boolean;
  height?: number;
  invalid?: boolean;
  fontSize?: number;
  paddingLeft?: number;
  paddingRight?: number;
  pill?: boolean;
  onPaste?: () => void;
  submitBehavior?: "newline" | "submit" | "blur";
  focusToken?: () => number;
}) {
  const mac = isMac();
  const restStroke = props.invalid ? colors.systemError : colors.controlStroke;
  if (mac) {
    // Native macOS NSTextField / NSSearchField: uniform hairline bezel + soft outer focus ring (never a bottom accent line).
    const radius = props.pill ? 9999 : 8;
    return (
      <Input
        value={props.value()}
        placeholder={props.placeholder ?? ""}
        accessibilityLabel={props.accessibilityLabel ?? (props.placeholder || undefined)}
        masked={props.masked ?? false}
        multiline={props.multiline ?? false}
        autoCorrect={false}
        autoCapitalize="none"
        submitBehavior={props.submitBehavior as never}
        onFocus={() => {
          if (dropdownRequest()) dropdownRequest.set(null);
        }}
        onPaste={props.onPaste}
        onChange={(e: { value: string }) => props.onChange(e.value)}
        style={{
          width: props.width,
          height: props.height ?? 28,
          fontSize: props.fontSize ?? 13,
          lineHeight: props.multiline ? 19 : undefined,
          fontFamily: FLUENT_FONT,
          paddingLeft: props.paddingLeft ?? (props.pill ? 30 : 10),
          paddingRight: props.paddingRight ?? 10,
          paddingTop: props.multiline ? 7 : 4,
          paddingBottom: props.multiline ? 7 : 4,
          color: colors.textPrimary,
          placeholderColor: colors.textTertiary,
          backgroundColor: colors.controlInputFill,
          borderRadius: radius,
          borderCurve: "continuous",
          borderWidth: 0.5,
          borderColor: restStroke,
        }}
        focusStyle={{
          backgroundColor: colors.controlInputActive,
          borderWidth: 1,
          borderColor: props.invalid ? colors.systemError : accentColors().defaultFill,
          outlineWidth: 2.5,
          outlineColor: props.invalid ? "rgba(255,69,58,0.28)" : colors.focusOuter,
        }}
      />
    );
  }
  return (
    <Input
      value={props.value()}
      placeholder={props.placeholder ?? ""}
      accessibilityLabel={props.accessibilityLabel ?? (props.placeholder || undefined)}
      masked={props.masked ?? false}
      multiline={props.multiline ?? false}
      autoCorrect={false}
      autoCapitalize="none"
      submitBehavior={props.submitBehavior as never}
      onPaste={props.onPaste}
      onChange={(e: { value: string }) => props.onChange(e.value)}
      style={{
        width: props.width,
        height: props.height ?? 32,
        fontSize: props.fontSize ?? metrics.fontBody,
        lineHeight: props.multiline ? 20 : undefined,
        fontFamily: FLUENT_FONT,
        paddingLeft: props.paddingLeft ?? 10,
        paddingRight: props.paddingRight ?? 8,
        paddingTop: props.multiline ? 8 : 5,
        paddingBottom: props.multiline ? 8 : 6,
        color: colors.textPrimary,
        placeholderColor: colors.textSecondary,
        backgroundColor: colors.controlInputFill,
        borderRadius: radii.control,
        borderWidth: 1,
        borderColor: restStroke,
        borderBottomWidth: 1,
        borderBottomColor: props.invalid ? colors.systemError : colors.controlStrokeStrong,
      }}
      hoverStyle={{
        backgroundColor: colors.controlFillHover,
      }}
      focusStyle={{
        backgroundColor: colors.controlInputActive,
        borderColor: props.invalid ? colors.systemError : colors.controlStroke,
        borderBottomWidth: 2,
        borderBottomColor: props.invalid ? colors.systemError : accentColors().defaultFill,
      }}
    />
  );
}
