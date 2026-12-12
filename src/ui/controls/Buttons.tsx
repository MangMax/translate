import { Image, Text, View } from "nsh";
import { FLUENT_FONT, accentColors, colors, radii } from "../fluent";
import { icon } from "../icons";

/** WinUI's control-level motion, shared so every control agrees. Durations
 * and the easing are the exact XAML theme values: fast animations run 83ms
 * (ControlFasterAnimationDuration), the control states 167ms (fast), the
 * standard curve is fast-out-slow-in = cubic-bezier(0,0,0,1)
 * (ControlFastOutSlowInKeySpline). */
export const motionTokens = {
  // Brush feedback cross-fades: the ONLY brush transition in the whole
  // WinUI theme is Button's ContentPresenter.BackgroundTransition at 83ms
  // (Button_themeresources.xaml line 174) — every other control snaps its
  // state brushes discretely. We keep the button-style 83ms fade on all
  // hover surfaces; anything longer reads as lag against the real thing.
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
  const size = props.size ?? 16;
  return <Image src={icon(props.name, props.color ?? colors.textPrimary)} style={{ width: size, height: size }} />;
}

/** WinUI button heights and metrics. */
export const metrics = {
  controlHeight: 32,
  iconButtonSize: 32,
  fontBody: 14,
  fontCaption: 12,
};

/** A standard WinUI button: 32px tall, 4px radius, XAML padding 8,4,8,5.
 * The border approximates ControlElevationBorderBrush — a vertical gradient
 * from the brighter secondary stroke at the top to the default stroke at the
 * bottom — with per-edge colors; pressed state flattens to the default
 * stroke all around, exactly like XAML's pressed border switch. State
 * changes are plain color cross-fades: WinUI 3 has no press scaling. */
export function FluentButton(props: {
  label: string;
  onPress: () => void;
  accent?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
  small?: boolean;
}) {
  const border = props.accent
    ? {
        // AccentControlElevationBorderBrush: light on top, dark underneath.
        borderColor: colors.controlStrokeOnAccent,
        borderBottomColor: colors.controlStrokeOnAccentBottom,
      }
    : {
        borderColor: colors.controlStroke,
        borderTopColor: colors.controlStrokeSecondary,
      };
  return (
    <View
      role="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ disabled: props.disabled ?? false }}
      onPress={props.disabled ? undefined : props.onPress}
      class="items-center justify-center"
      style={[{
        height: props.small ? 28 : metrics.controlHeight,
        paddingHorizontal: 8,
        paddingTop: 4,
        paddingBottom: 5,
        borderRadius: radii.control,
        backgroundColor: props.accent ? accentColors().defaultFill : colors.controlFill,
        borderWidth: 1,
        ...border,
      }, COLOR_TRANSITION]}
      hoverStyle={{
        backgroundColor: props.accent ? accentColors().hoverFill : colors.controlFillHover,
      }}
      activeStyle={{
        backgroundColor: props.accent ? accentColors().pressedFill : colors.controlFillPressed,
        borderColor: colors.controlStroke,
        borderTopColor: colors.controlStroke,
        borderLeftColor: colors.controlStroke,
        borderRightColor: colors.controlStroke,
        borderBottomColor: props.accent ? "transparent" : colors.controlStroke,
      }}
      focusVisibleStyle={{ borderWidth: 2, borderColor: colors.focusOuter }}
      disabledStyle={{ backgroundColor: colors.controlFillDisabled }}
    >
      <Text
        style={{
          fontFamily: FLUENT_FONT,
          fontSize: metrics.fontBody,
          color: props.disabled ? colors.textDisabled : props.accent ? colors.textOnAccent : colors.textPrimary,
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
  accessibilityLabel?: string;
  /** Caption-strip compactness: 28px tall so the hit target stays inside
   * a 36px hidden title bar (the default 32 overflows it). */
  compact?: boolean;
}) {
  const box = props.box ?? (props.compact ? 28 : metrics.iconButtonSize);
  return (
    <View
      role="button"
      tooltip={props.tooltip}
      accessibilityLabel={props.accessibilityLabel ?? props.name}
      accessibilityState={props.active ? { pressed: true } : undefined}
      onPress={props.onPress}
      class="items-center justify-center"
      style={[{
        width: box,
        height: box,
        borderRadius: radii.control,
        backgroundColor: props.active ? colors.subtleHover : "transparent",
      }, COLOR_TRANSITION]}
      hoverStyle={{ backgroundColor: colors.subtleHover }}
      activeStyle={{ backgroundColor: colors.subtlePressed }}
      focusVisibleStyle={{ borderWidth: 2, borderColor: colors.focusOuter }}
    >
      <IconImage name={props.name} size={props.size ?? 16} color={props.color ?? (props.active ? accentColors().text : colors.textPrimary)} />
    </View>
  );
}
