import { metrics, motionTokens, COLOR_TRANSITION } from "./Buttons";
import { Easing, Text, View, createAnimatedValue, effect } from "nsh";
import { FLUENT_FONT, accentColors, colors } from "../fluent";
import { isMac } from "../platform";

/** Native macOS HIG Switch (38x22 capsule, elevated white thumb, smooth slide). */
function MacToggle(props: { value: () => boolean; onChange: (value: boolean) => void; label?: string }) {
  const thumbX = createAnimatedValue(props.value() ? 16 : 0);
  const trackOpacity = createAnimatedValue(props.value() ? 1 : 0);
  let mounted = false;
  effect(() => {
    const on = props.value();
    if (!mounted) {
      mounted = true;
      thumbX.set(on ? 16 : 0);
      trackOpacity.set(on ? 1 : 0);
      return;
    }
    const ease = Easing.bezier(0.22, 1, 0.36, 1);
    thumbX.timing(on ? 16 : 0, { duration: 200, easing: ease });
    trackOpacity.timing(on ? 1 : 0, { duration: 160, easing: "linear" });
  });
  return (
    <View
      role="button"
      accessibilityLabel={props.label ?? "开关"}
      accessibilityState={{ checked: props.value() }}
      onPress={() => props.onChange(!props.value())}
      style={{
        width: 38,
        height: 22,
        borderRadius: 11,
        borderCurve: "continuous",
        position: "relative",
      }}
      focusVisibleStyle={{ borderWidth: 2, borderColor: colors.focusOuter }}
    >
      <View
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: 38,
          height: 22,
          borderRadius: 11,
          backgroundColor: colors.controlAltFill,
          borderWidth: 0.5,
          borderColor: colors.controlStroke,
        }}
      />
      <View
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: 38,
          height: 22,
          borderRadius: 11,
          backgroundColor: accentColors().defaultFill,
          opacity: trackOpacity,
        }}
      />
      <View
        style={{
          position: "absolute",
          left: 2,
          top: 2,
          width: 18,
          height: 18,
          borderRadius: 9,
          backgroundColor: "#FFFFFF",
          boxShadow: [
            { x: 0, y: 1, blur: 3, color: "rgba(0,0,0,0.28)" },
            { x: 0, y: 0.5, blur: 1, color: "rgba(0,0,0,0.16)" },
          ],
          transform: [{ translateX: thumbX }],
        }}
      />
    </View>
  );
}

/** A WinUI ToggleSwitch, metrics and states straight from the XAML template
 * (ToggleSwitch_themeresources.xaml, the perf2026 revision which is what the
 * installed muxc renders):
 * - track 40x20 fully rounded; OFF fill ControlAltFillColorSecondary ringed
 *   by ControlStrongStroke, ON the accent fill fading in over 83ms linear;
 * - the knob rests as a 12px circle centered in a 20px cell (both margins
 *   center to x 9.5); the whole cell jumps 20px on toggle via
 *   KnobTranslateTransform.X=20 -- pixel-measured on the real control:
 *   OFF center x9.5, ON center x29.5, travel exactly 20. The slide motion
 *   itself is the RepositionThemeAnimation in the On/Off transitions
 *   (lines 380-401)
 * - PointerOver swells it uniformly to 14px; Pressed widens it into a 17x14
 *   capsule hugging the near edge (off: left margin 3, on: right margin 3)
 *   — Width/Height keyframes on ControlFasterAnimationDuration (83ms) on
 *   ControlFastOutSlowInKeySpline, in AND back out: the Normal visual
 *   state's recovery keyframes are Faster/83ms too, not 250 (lines 220-229
 *   vs 286-295);
 * - the slide itself is RepositionThemeAnimation in the checked-state
 *   transition, which commits on RELEASE — pressing only deforms the knob
 *   in place; the slide runs 250ms on fast-out-slow-in (frame-measured on
 *   the real control: 76% of travel at 95ms, 93% at 162ms).
 *
 * Implementation note: every animated property is a FLAT AnimatedValue
 * bound directly to a leaf style — no add/multiply node composition, which
 * the Windows compositor evaluates unreliably in dense chains (measured:
 * deep chains freeze while direct bindings animate). The geometry math
 * XAML does in layout is composed here in JS instead: each state change
 * re-targets every channel with timing(), which continues from the
 * channel's current value, so interrupts stay continuous exactly like
 * XAML re-entering a visual state mid-flight. */
export function FluentToggle(props: { value: () => boolean; onChange: (value: boolean) => void; label?: string; bare?: boolean }) {
  if (isMac()) {
    return <MacToggle value={props.value} onChange={props.onChange} label={props.label} />;
  }
  const FAST = motionTokens.fasterDuration;
  const spline = Easing.bezier(0, 0, 0, 1);
  // Three scalar drivers, each 0..1: the checked position, the press
  // deformation, the hover swell.
  const drivers = { travel: props.value() ? 1 : 0, press: 0, hover: 0 };
  // Per-knob channels. Caps share one uniform scale (the capsule ends are
  // perfect circles at every size because scaleX = scaleY); the rect has
  // its own horizontal stretch; each piece owns its translateX because the
  // caps separate during a press. Off and on knobs mirror each other.
  interface KnobChannels {
    txL: ReturnType<typeof createAnimatedValue>;
    txR: ReturnType<typeof createAnimatedValue>;
    txRect: ReturnType<typeof createAnimatedValue>;
    capScale: ReturnType<typeof createAnimatedValue>;
    rectScaleX: ReturnType<typeof createAnimatedValue>;
    opacity: ReturnType<typeof createAnimatedValue>;
  }
  const makeKnob = (on: boolean): KnobChannels => {
    const center = on ? 30.5 : 9.5;
    const shown = props.value() === on ? 1 : 0;
    return {
      txL: createAnimatedValue(center - 10),
      txR: createAnimatedValue(center - 10),
      txRect: createAnimatedValue(center - 10),
      capScale: createAnimatedValue(1),
      rectScaleX: createAnimatedValue(0),
      opacity: createAnimatedValue(shown),
    };
  };
  const off = makeKnob(false);
  const on = makeKnob(true);
  const accentOpacity = createAnimatedValue(props.value() ? 1 : 0);

  /** Drives every channel toward the geometry of the current driver
   * scalars. `slideMs`/`slideEase` apply to the travel-dependent channels,
   * `deformMs` to the press/hover ones — the XAML storyboard splits the
   * same way (RepositionThemeAnimation vs the Width/Height keyframes). */
  const layout = (slideMs: number, deformMs: number) => {
    for (const pair of [[off, false], [on, true]] as Array<[KnobChannels, boolean]>) {
      const knob = pair[0];
      const isOn = pair[1];
      const widthExtra = drivers.press > 0 ? 5 * drivers.press : 2 * drivers.hover;
      const heightExtra = drivers.press > 0 ? 2 * drivers.press : 2 * drivers.hover;
      const capScale = 1 + heightExtra / 12;
      const halfFlat = ((12 + widthExtra) - (12 + heightExtra)) / 2;
      const center = 9.5 + 20 * drivers.travel + (isOn ? -drivers.press : 2 * drivers.press);
      knob.capScale.timing(capScale, { duration: deformMs, easing: spline });
      // The rect carries one extra pixel of width so its ends slide under
      // the caps — antialiased seams can't leak the track through.
      const flat = (12 + widthExtra) - (12 + heightExtra);
      knob.rectScaleX.timing(flat > 0 ? (flat + 1) / 3 : 0, { duration: deformMs, easing: spline });
      const txDuration = Math.max(slideMs, deformMs);
      knob.txL.timing(center - halfFlat - 10, { duration: txDuration, easing: spline });
      knob.txR.timing(center + halfFlat - 10, { duration: txDuration, easing: spline });
      knob.txRect.timing(center - 10, { duration: txDuration, easing: spline });
    }
  };

  const slideAnims = (to: number) => {
    drivers.travel = to;
    // RepositionThemeAnimation: 250ms fast-out-slow-in, frame-measured on
    // the real control. The accent fill and the knob crossfade run the
    // XAML LinearDoubleKeyFrames: ControlFasterAnimationDuration linear.
    layout(250, FAST);
    accentOpacity.timing(to, { duration: FAST, easing: "linear" });
    on.opacity.timing(to, { duration: FAST, easing: "linear" });
    off.opacity.timing(1 - to, { duration: FAST, easing: "linear" });
  };
  let mounted = false;
  effect(() => {
    const to = props.value() ? 1 : 0;
    if (!mounted) {
      mounted = true;
      return;
    }
    // Every toggle in the window reads `settings()`, so every settings
    // write re-fires every effect. Most runs target the state the driver
    // already holds: re-timing them would restart the in-flight slide
    // from its current position toward the same end (harmless visually
    // but pointless work), so skip them.
    if (drivers.travel === to) return;
    setTimeout(() => {
      slideAnims(to);
    }, 0);
  });
  const pressIn = () => {
    drivers.press = 1;
    layout(0, FAST);
  };
  const pressOut = () => {
    drivers.press = 0;
    layout(0, FAST);
  };
  const hoverIn = () => {
    drivers.hover = 1;
    layout(0, FAST);
  };
  const hoverOut = () => {
    drivers.hover = 0;
    drivers.press = 0;
    layout(0, FAST);
  };

  const knobPart = (
    translateX: any,
    scaleX: any,
    scaleY: any,
    opacity: any,
    color: string,
    kind: "cap" | "rect",
  ) => (
    <View
      style={{
        position: "absolute",
        left: kind === "cap" ? 4 : 8.5,
        top: 4,
        width: kind === "cap" ? 12 : 3,
        height: 12,
        borderRadius: 7,
        backgroundColor: color,
        opacity,
        transformOrigin: "center center",
        transform: [{ translateX }, { scaleX }, { scaleY }],
      }}
    />
  );
  const renderKnob = (channels: KnobChannels, color: string) => (
    <>
      {knobPart(channels.txRect, channels.rectScaleX, channels.capScale, channels.opacity, color, "rect")}
      {knobPart(channels.txL, channels.capScale, channels.capScale, channels.opacity, color, "cap")}
      {knobPart(channels.txR, channels.capScale, channels.capScale, channels.opacity, color, "cap")}
    </>
  );
  return (
    <View class="flex-row items-center">
      {props.bare ? null : (
        <Text
          style={{
            fontFamily: FLUENT_FONT,
            fontSize: metrics.fontBody,
            color: colors.textPrimary,
            // ToggleSwitchPostContentMargin = 10 — measured ~12px of air on
            // PowerToys including the glyph's right side bearing.
            marginRight: 10,
            width: 16,
          }}
        >
          {props.value() ? "开" : "关"}
        </Text>
      )}
      <View
        role="button"
        accessibilityLabel={props.label ?? "开关"}
        accessibilityState={{ checked: props.value() }}
        onPress={() => props.onChange(!props.value())}
        style={{
          width: 40,
          height: 20,
          position: "relative",
          borderRadius: 10,
        }}
        focusVisibleStyle={{ borderWidth: 2, borderColor: colors.focusOuter }}
        onPressDown={() => {
          // Press-in: Width 17 / Height 14 keyframes on
          // ControlFasterAnimationDuration with the fast-out-slow-in
          // spline — XAML Pressed state, template lines 286-295. The slide
          // does NOT start here: RepositionThemeAnimation belongs to the
          // checked-state transition, which commits on release.
          setTimeout(pressIn, 0);
        }}
        onPressUp={() => {
          // Back to the Normal state's 12px circle — also 83ms in the XAML
          // (the Normal visual state's Width/Height keyframes use
          // ControlFasterAnimationDuration too, template lines 220-229).
          setTimeout(pressOut, 0);
        }}
        onMouseEnter={() => {
          setTimeout(hoverIn, 0);
        }}
        onMouseLeave={() => {
          // PointerExited exits both the hover and any in-flight press.
          setTimeout(hoverOut, 0);
        }}
      >
        {/* XAML OuterBorder: the OFF pill — ControlAltFillColorSecondary
            fill ringed by ControlStrongStroke, with the hover/pressed alt
            fill ramp from Common_themeresources (theme-reactive for Dark & Light). */}
        <View
          style={[{
            position: "absolute",
            left: 0,
            top: 0,
            width: 40,
            height: 20,
            borderRadius: 10,
            backgroundColor: colors.controlAltFill,
            borderWidth: 1,
            borderColor: colors.controlStrongFill,
          }, COLOR_TRANSITION]}
          hoverStyle={{ backgroundColor: colors.controlAltFillHover }}
          activeStyle={{ backgroundColor: colors.controlAltFillPressed }}
        />
        {/* XAML SwitchKnobBounds: the accent pill fading in on the 83ms
            linear keyframes. */}
        <View
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: 40,
            height: 20,
            borderRadius: 10,
            backgroundColor: accentColors().defaultFill,
            opacity: accentOpacity,
          }}
        />
        {/* Theme-adaptive pre-blended knob fill: #CECECF in dark, #5C5C5C in light. */}
        {renderKnob(off, colors.toggleOffKnob)}
        {renderKnob(on, colors.textOnAccent)}
      </View>
    </View>
  );
}
