import { Image, Text, View } from "nsh";
import { Tooltip } from "nsh/base";
import { FLUENT_FONT, accentColors, colors, radii } from "../fluent";
import { icon, sfSymbolUri } from "../icons";
import { isMac, isMacLiquidGlass, macGlassStyle } from "../platform";

/** WinUI's control-level motion, shared so every control agrees. Durations
 * and the easing are the exact XAML theme values: fast animations run 83ms
 * (ControlFasterAnimationDuration), normal 250ms, fast-out-slow-in curve. */
export const motionTokens = {
  colorDuration: 83,
  fasterDuration: 83,
  normalDuration: 250,
  colorEase: "cubic-bezier(0, 0, 0, 1)" as const,
  spring: { stiffness: 500, damping: 40, mass: 0.8 },
  enterDuration: 220,
};

export const COLOR_TRANSITION = {
  transitionProperty: "colors",
  transitionDuration: motionTokens.fasterDuration,
  transitionTimingFunction: motionTokens.colorEase,
} as const;

export function IconImage(props: { name: string; size?: number; color?: string }) {
  const size = () => props.size ?? 16;
  const src = () => {
    const col = props.color ?? colors.textPrimary;
    return (isMac() ? sfSymbolUri(props.name, size(), col) : null) ?? icon(props.name, col);
  };
  return <Image src={src()} style={{ width: size(), height: size() }} />;
}

/** WinUI 3 ToolTip element (ToolTip_themeresources.xaml): 12px Segoe UI,
 * padding 9,6,9,8, 4px ControlCornerRadius, flyout fill + 1px flyout stroke.
 * NSH 0.11+ requires a Tooltip element for `tooltip` props instead of raw strings. */
export function fluentTooltip(text?: string) {
  if (!text) return undefined;
  const mac = isMac();
  return (
    <Tooltip
      delay={450}
      style={[
        {
          maxWidth: 320,
          paddingLeft: 9,
          paddingRight: 9,
          paddingTop: 6,
          paddingBottom: 7,
          borderRadius: mac ? 8 : radii.control,
          borderWidth: mac ? 0.5 : 1,
          borderColor: colors.flyoutStroke,
          backgroundColor: colors.flyoutFill,
          boxShadow: [
            { x: 0, y: 4, blur: 12, color: "rgba(0,0,0,0.22)" },
            { x: 0, y: 1, blur: 3, color: "rgba(0,0,0,0.14)" },
          ],
        },
        mac ? macGlassStyle("popover", 8) : undefined,
      ]}
    >
      <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, lineHeight: 16, color: colors.textPrimary }}>
        {text}
      </Text>
    </Tooltip>
  );
}

/** WinUI button heights and metrics. */
export const metrics = {
  controlHeight: 32,
  iconButtonSize: 32,
  fontBody: 14,
  fontCaption: 12,
};

/** A standard WinUI 3 Button: 32px tall, 4px ControlCornerRadius, XAML
 * ControlElevationBorderBrush (top highlight in dark, bottom shadow in light),
 * flattened border on press. Supports accent, subtle, destructive and leading icon. */
export function FluentButton(props: {
  label: string;
  onPress: () => void;
  accent?: boolean;
  subtle?: boolean;
  destructive?: boolean;
  icon?: string;
  disabled?: boolean;
  accessibilityLabel?: string;
  tooltip?: string;
  small?: boolean;
}) {
  const border = props.accent
    ? {
        borderColor: colors.controlStrokeOnAccent,
        borderBottomColor: colors.controlStrokeOnAccentBottom,
      }
    : props.subtle
      ? {
          borderColor: "transparent",
          borderTopColor: "transparent",
          borderBottomColor: "transparent",
        }
      : props.destructive
        ? {
            borderColor: colors.destructiveStroke,
            borderTopColor: colors.destructiveStroke,
            borderBottomColor: colors.destructiveStroke,
          }
        : {
            borderColor: colors.controlStroke,
            borderTopColor: colors.controlElevationTop,
            borderBottomColor: colors.controlElevationBottom,
          };

  const bgRest = props.accent
    ? accentColors().defaultFill
    : props.subtle
      ? "transparent"
      : props.destructive
        ? colors.destructiveFill
        : colors.controlFill;

  const bgHover = props.accent
    ? accentColors().hoverFill
    : props.subtle
      ? colors.subtleFillSecondary
      : props.destructive
        ? colors.destructiveFillHover
        : colors.controlFillHover;

  const bgPressed = props.accent
    ? accentColors().pressedFill
    : props.subtle
      ? colors.subtleFillTertiary
      : props.destructive
        ? colors.destructiveFillPressed
        : colors.controlFillPressed;

  const fg = props.disabled
    ? colors.textDisabled
    : props.accent
      ? colors.textOnAccent
      : props.destructive
        ? colors.systemError
        : colors.textPrimary;

  const mac = isMac();
  const macGlass = isMacLiquidGlass();
  return (
    <View
      role="button"
      tooltip={fluentTooltip(props.tooltip)}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ disabled: props.disabled ?? false }}
      onPress={props.disabled ? undefined : props.onPress}
      class="flex-row items-center justify-center"
      style={[{
        height: props.small ? (mac ? 26 : 28) : (mac ? 28 : metrics.controlHeight),
        paddingHorizontal: props.small ? (mac ? 11 : 10) : (mac ? 14 : 12),
        paddingTop: mac ? 3 : 4,
        paddingBottom: mac ? 3 : 5,
        gap: 6,
        borderRadius: macGlass ? 9999 : mac ? 7 : radii.control,
        ...(mac ? { borderCurve: "continuous" as const } : {}),
        ...(macGlass && !props.accent && !props.subtle && !props.destructive
          ? { glassEffect: "regular interactive" as const }
          : {}),
        backgroundColor: bgRest,
        borderWidth: mac ? 0.5 : 1,
        ...border,
      }, COLOR_TRANSITION]}
      hoverStyle={props.disabled ? undefined : { backgroundColor: bgHover }}
      activeStyle={props.disabled ? undefined : {
        backgroundColor: bgPressed,
        borderColor: props.subtle ? "transparent" : props.destructive ? colors.destructiveStroke : colors.controlStroke,
        borderTopColor: props.subtle ? "transparent" : props.destructive ? colors.destructiveStroke : colors.controlStroke,
        borderLeftColor: props.subtle ? "transparent" : props.destructive ? colors.destructiveStroke : colors.controlStroke,
        borderRightColor: props.subtle ? "transparent" : props.destructive ? colors.destructiveStroke : colors.controlStroke,
        borderBottomColor: props.accent || props.subtle ? "transparent" : props.destructive ? colors.destructiveStroke : colors.controlStroke,
      }}
      focusVisibleStyle={{ borderWidth: 2, borderColor: colors.focusOuter }}
      disabledStyle={{ backgroundColor: colors.controlFillDisabled }}
    >
      {props.icon ? <IconImage name={props.icon} size={props.small ? 13 : 14} color={fg} /> : null}
      <Text
        style={{
          fontFamily: FLUENT_FONT,
          fontSize: props.small ? 12.5 : (mac ? 13 : metrics.fontBody),
          fontWeight: mac && props.accent ? "500" : "normal",
          color: fg,
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

/** A WinUI icon button (command-bar style): transparent resting, the subtle
 * fill ramp on hover/press. No spotlight, no scale — those are not WinUI 3. */
export function IconButton(props: {
  name: string;
  tooltip?: string;
  onPress: () => void;
  size?: number;
  /** Hit-target square edge; defaults to 32, or 28 with `compact`. */
  box?: number;
  color?: string;
  active?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
  /** Caption-strip compactness: 28px tall so the hit target stays inside
   * a 36px hidden title bar (the default 32 overflows it). */
  compact?: boolean;
}) {
  const box = props.box ?? (props.compact ? 28 : metrics.iconButtonSize);
  const mac = isMac();
  return (
    <View
      role="button"
      tooltip={fluentTooltip(props.tooltip)}
      accessibilityLabel={props.accessibilityLabel ?? props.name}
      accessibilityState={{ ...(props.active ? { pressed: true } : {}), ...(props.disabled ? { disabled: true } : {}) }}
      onPress={props.disabled ? undefined : props.onPress}
      class="items-center justify-center"
      style={[{
        width: box,
        height: box,
        borderRadius: mac ? 9999 : radii.control,
        backgroundColor: props.active ? colors.subtleHover : "transparent",
        opacity: props.disabled ? 0.4 : 1,
      }, COLOR_TRANSITION]}
      hoverStyle={props.disabled ? undefined : { backgroundColor: colors.subtleHover }}
      activeStyle={props.disabled ? undefined : { backgroundColor: colors.subtlePressed }}
      focusVisibleStyle={{ borderWidth: 2, borderColor: colors.focusOuter }}
    >
      <IconImage name={props.name} size={props.size ?? 16} color={props.disabled ? colors.textDisabled : (props.color ?? (props.active ? accentColors().text : colors.textPrimary))} />
    </View>
  );
}
