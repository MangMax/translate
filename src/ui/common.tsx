// Small shared widgets styled as WinUI 3 controls: buttons and icon buttons
// with the Fluent state model (rest/hover/pressed/disabled), the toggle
// switch, combo-box-style pickers and settings cards. State styles are
// native (`hoverStyle`/`activeStyle`), so the interaction needs no JS.
import { Animated, Easing, Image, Text, View, createAnimatedValue, createMotion, effect, signal } from "nsh";
import { Input } from "nsh/base";
import { Window, currentWindow, displays } from "nsh/desktop";
import { LANGUAGES, languageName } from "../languages";
import { dropdownLastBlurClose, dropdownRequest, type DropdownItem } from "../state";
import { FLUENT_FONT, accentColors, colors, radii } from "./fluent";
import { icon } from "./icons";

export { colors, radii, accentColors, FLUENT_FONT };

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

const COLOR_TRANSITION = {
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

/** A WinUI ComboBox/MenuFlyout picker whose popup is its own transparent
 * frameless window — per the XAML Popup's ShouldConstrainToRootBounds =
 * false (microsoft-ui-xaml generic.xaml, the ComboBox template), the list
 * must never be clipped by the owning window's edges. Rendering it inside
 * the window (what the toolkit Select does) clips exactly that way, so the
 * popup lives in the shared `select-dropdown` shell and this trigger only
 * computes geometry and opens it.
 *
 * Geometry, per the real control: ComboBoxes open item-aligned — the
 * selected row's center lands on the trigger's center to the pixel
 * (measured on Windows 11's own flyouts), the list flowing above and
 * below, scrolling itself when the pane clamps to the screen. MenuFlyouts
 * (triggerLabel set) open just under the trigger, flipping up at the
 * screen edge. */
let selectTokenCounter = 0;
export function WinUISelect(props: {
  items: { value: string; title: string; disabled?: boolean }[];
  value: () => string;
  onChange: (value: string) => void;
  minWidth?: number;
  popupWidth?: number;
  maxPopupHeight?: number;
  accessibilityLabel: string;
  /** A fixed trigger label, for action-style menus whose outcome does not
   * become the picker's value (the hotkey presets). */
  triggerLabel?: string;
  /** The trigger shows this instead of the chosen row's full title — the
   * language pickers print the short name there and the bilingual row in
   * the list. */
  triggerValue?: () => string;
  /** Chromeless trigger: no fill or border at rest, the subtle hover of a
   * toolbar button — the language row's quiet text pickers. The popup is
   * still the exact ComboBox flyout. */
  subtle?: boolean;
}) {
  // The window this select renders in: captured while rendering, because
  // currentWindow() throws outside a component's render.
  const ownerWindow = currentWindow();
  const token = ++selectTokenCounter;
  let triggerRef: any = null;

  const open = async () => {
    const openSpec = dropdownRequest();
    if (openSpec && openSpec.token === token) {
      // Already open on this trigger: a second press toggles it closed.
      dropdownRequest.set(null);
      return;
    }
    // The blur of a click on this trigger closes the open popup moments
    // before the press lands here — that click means toggle-closed, not
    // reopen. A different select's press within the window still opens.
    if (dropdownLastBlurClose.token === token && Date.now() - dropdownLastBlurClose.at < 300) {
      return;
    }
    const measured = triggerRef ? await triggerRef.measure() : null;
    const state = ownerWindow.state();
    if (!measured || !state) {
      return;
    }
    const items = props.items;
    const menu = Boolean(props.triggerLabel);
    const stride = menu ? 42 : 37;
    const selectedIndex = Math.max(0, items.findIndex((item) => item.value === props.value()));
    // measure()'s pagePosition and the window's contentBounds are both in
    // points: screen point of the trigger's top-left corner.
    const screenX = state.contentBounds.origin.x + measured.pagePosition.x;
    const screenY = state.contentBounds.origin.y + measured.pagePosition.y;
    const triggerW = measured.bounds.size.width;
    const triggerH = measured.bounds.size.height;
    const naturalHeight = 8 + items.length * stride;
    const paneWidth = Math.max(props.popupWidth ?? 0, menu ? 132 : Math.round(triggerW));
    const display =
      displays().find((item) => {
        const b = item.visibleBounds;
        return screenX + triggerW / 2 >= b.origin.x && screenX + triggerW / 2 < b.origin.x + b.size.width && screenY >= b.origin.y - 200 && screenY < b.origin.y + b.size.height + 200;
      }) ?? displays().find((item) => item.primary) ?? displays()[0];
    const area = display ? display.visibleBounds : { origin: { x: 0, y: 0 }, size: { width: 2560, height: 1400 } };
    const maxPaneHeight = Math.min(props.maxPopupHeight ?? Infinity, naturalHeight, area.size.height - 16);
    const paneHeight = Math.min(naturalHeight, maxPaneHeight);

    let paneX: number;
    let paneY: number;
    let scrollY = 0;
    if (menu) {
      // MenuFlyout: the list drops just below the trigger, end-aligned,
      // flipping above when the screen bottom has no room.
      paneX = screenX + triggerW - paneWidth;
      const below = screenY + triggerH + 4;
      paneY = below + paneHeight > area.origin.y + area.size.height - 8 ? screenY - paneHeight - 4 : below;
    } else {
      // ComboBox: the selected row's center covers the trigger's center.
      // Row i's center sits at 4 + 2 + (i*stride) + (stride-4)/2 within
      // the pane (4px flyout padding, 2px row margin), stride 37 → first
      // center at 22.5px.
      paneX = screenX;
      const firstRowCenter = 22.5;
      const triggerCenter = screenY + triggerH / 2;
      paneY = triggerCenter - (firstRowCenter + selectedIndex * stride);
      const minY = area.origin.y + 4;
      const maxY = area.origin.y + area.size.height - 4 - paneHeight;
      if (paneY < minY) {
        // Clamped at the top: scroll the list so the row still lands on
        // the trigger whenever the geometry allows it.
        const deficit = minY - paneY;
        scrollY = Math.min(deficit, Math.max(0, naturalHeight - paneHeight));
        paneY = minY + Math.max(0, deficit - scrollY);
      } else if (paneY > maxY) {
        paneY = Math.max(minY, maxY);
      }
    }
    paneX = Math.min(Math.max(paneX, area.origin.x + 4), Math.max(area.origin.x + 4, area.origin.x + area.size.width - paneWidth - 4));
    paneY = Math.min(Math.max(paneY, area.origin.y + 4), Math.max(area.origin.y + 4, area.origin.y + area.size.height - paneHeight - 4));

    dropdownRequest.set({
      token,
      ownerId: ownerWindow.id,
      paneX: Math.round(paneX),
      paneY: Math.round(paneY),
      paneWidth: Math.round(paneWidth),
      paneHeight: Math.round(paneHeight),
      scrollY: Math.round(scrollY),
      items: items as DropdownItem[],
      selectedIndex,
      stride,
      accessibilityLabel: props.accessibilityLabel,
      onSelect: (value: string) => props.onChange(value),
    });
    // Positioning belongs to the dropdown host's effect: imperative window
    // calls racing the framework's own open path get dropped (measured), so
    // the host re-places, shows and focuses the shell once it exists.
  };

  return (
    <View
      ref={(ref: any) => (triggerRef = ref)}
      role="combobox"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ expanded: dropdownRequest()?.token === token }}
      onPress={() => void open()}
      class="flex-row items-center justify-between"
      style={[{
        height: props.subtle ? 28 : metrics.controlHeight,
        minWidth: props.subtle ? 0 : props.minWidth ?? 92,
        // XAML ComboBoxPadding = 12,5,0,7: the label starts 12px in.
        paddingLeft: props.subtle ? 8 : 12,
        paddingTop: props.subtle ? 3 : 5,
        paddingBottom: props.subtle ? 5 : 7,
        borderRadius: radii.control,
        backgroundColor: props.subtle ? "transparent" : colors.controlFill,
        borderWidth: props.subtle ? 0 : 1,
        borderColor: props.subtle ? "transparent" : colors.controlStroke,
        borderTopColor: props.subtle ? "transparent" : colors.controlStrokeSecondary,
      }, COLOR_TRANSITION]}
      hoverStyle={{ backgroundColor: props.subtle ? colors.subtleFillSecondary : colors.controlFillHover }}
      activeStyle={props.subtle
        ? { backgroundColor: colors.subtleFillTertiary }
        : { backgroundColor: colors.controlFillPressed, borderTopColor: colors.controlStroke, borderLeftColor: colors.controlStroke, borderRightColor: colors.controlStroke }}
      focusVisibleStyle={{ borderWidth: 2, borderColor: colors.focusOuter }}
    >
      <Text style={{ fontFamily: FLUENT_FONT, fontSize: metrics.fontBody, color: colors.textPrimary }}>
        {props.triggerLabel ?? props.triggerValue?.() ?? props.items.find((item) => item.value === props.value())?.title ?? props.value()}
      </Text>
      {/* XAML ComboBox: the 12px chevron sits 14px in from the right edge. */}
      <View style={props.subtle ? { marginLeft: 4, marginRight: 6 } : { marginLeft: 8, marginRight: 14 }}>
        <IconImage name="chevron-down" size={12} color={colors.textSecondary} />
      </View>
    </View>
  );
}


/** A language picker rendered as a strict WinUI combo box. */
export function LanguagePicker(props: {
  value: () => string;
  onSelect: (tag: string) => void;
  includeAuto?: boolean;
  compact?: boolean;
  subtle?: boolean;
}) {
  const items = [
    ...(props.includeAuto ? [{ value: "auto", title: "自动检测" }] : []),
    ...LANGUAGES.map((language) => ({ value: language.tag, title: `${language.zh}  ${language.en}` })),
  ];
  return (
    <WinUISelect
      items={items}
      value={props.value}
      onChange={props.onSelect}
      minWidth={92}
      popupWidth={230}
      maxPopupHeight={328}
      accessibilityLabel="选择语言"
      triggerValue={() => languageName(props.value())}
      subtle={props.subtle}
    />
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
        }}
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
            fill ramp from Common_themeresources. */}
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
          class="hover:bg-[rgba(255,255,255,0.043)] active:bg-[rgba(255,255,255,0.071)]"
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
        {/* The XAML knob fill is TextFillColorSecondary — rgba(255,255,255,
            0.773) compositing over the dark track to RGB ~206; pre-blended
            because the capsule pieces overlap by construction. */}
        {renderKnob(off, "#cececf")}
        {renderKnob(on, colors.textOnAccent)}
      </View>
    </View>
  );
}

/** A card surface. Settings-scale cards in Windows 11 measure an 8px radius
 * (verified against the real app's pixels), the fill and stroke come from
 * CardBackgroundFillColorDefault / CardStrokeColorDefault. */
export function FluentCard(props: { children?: any; style?: any; secondary?: boolean }) {
  return (
    <View
      class="w-full"
      style={[
        {
          // XAML SettingsCard: CornerRadius = ControlCornerRadius (4), not the
          // overlay radius - measured and sourced, not guessed.
          borderRadius: radii.control,
          borderWidth: 1,
          borderColor: colors.cardStroke,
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
  const rotation = createAnimatedValue(props.up() ? 180 : 0);
  const lift = createAnimatedValue(0);
  const size = props.size ?? 12;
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

export function SectionLabel(props: { text: string }) {
  return (
    <Text style={{ fontFamily: FLUENT_FONT, fontSize: 16, fontWeight: "600", color: colors.textPrimary, marginBottom: 8 }}>
      {props.text}
    </Text>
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

/** A WinUI TextBox, exact to the XAML: rest fill ControlFillColorDefault,
 * elevation border with the distinctive strong bottom edge
 * (ControlStrongStrokeColorDefault) — one pixel tall at rest
 * (TextControlBorderThemeThickness is a uniform 1; only the FOCUSED state
 * thickens to 1,1,1,2), placeholder in TextFillColorSecondary, padding
 * 10,5,6,6 and the 14px control font. Pointer-over lifts the fill to
 * ControlFillColorSecondary (TextBox_themeresources.xaml line 24).
 * Focused: the fill darkens to ControlFillColorInputActive and the bottom
 * edge becomes the 2px SystemAccentColorLight2 line. */
export function FluentTextBox(props: {
  value: () => string;
  onChange: (value: string) => void;
  placeholder?: string;
  masked?: boolean;
  width?: number;
  multiline?: boolean;
  height?: number;
  invalid?: boolean;
  fontSize?: number;
  paddingRight?: number;
  onPaste?: () => void;
  submitBehavior?: "newline" | "submit" | "blur";
  focusToken?: () => number;
}) {
  const restStroke = props.invalid ? colors.systemError : colors.controlStroke;
  return (
    <Input
      value={props.value()}
      placeholder={props.placeholder ?? ""}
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
        paddingLeft: 10,
        paddingRight: props.paddingRight ?? 6,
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
        backgroundColor: "rgba(255,255,255,0.082)",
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
