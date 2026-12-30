import { ModelBadges } from "./ModelBadges";
import { describe } from "../providers/modalities";
// The WinUI ComboBox popup as its own transparent frameless window — the
// XAML Popup with ShouldConstrainToRootBounds = false (generic.xaml), so the
// list is never clipped by the owning window's edges, which is exactly the
// behavior the in-window Select overlay cannot reproduce.
//
// Placement: the trigger computes the exact screen point of the pane
// (cover-style, the selected row laid over the trigger) before opening;
// this host positions the shell there imperatively and then corrects the
// residual frameless-border offset by measuring the pane itself once it
// has laid out.
import { Scroll, Text, View, createMotion, effect, keymap, signal, untracked } from "nsh";
import { revealOffset } from "./controls/dropdownLayout";
import { Window } from "nsh/desktop";
import { dropdownHighlight, dropdownLastBlurClose, dropdownRequest, type DropdownSpec } from "../state";
import { FLUENT_FONT, accentColors, colors, radii } from "./fluent";
import { IconImage, fluentTooltip, motionTokens } from "./common";
import { isMac, macGlassStyle, macWindowBackdrop } from "./platform";

/** Transparent air around the pane so its drawn shadow survives: the
 * window-sized system shadow does not apply to a transparent frameless
 * shell, so the pane carries the same boxShadow XAML's ThemeShadow casts
 * and the shell gives it 32px of room on every side. */
const BLEED = 32;
/** The flyout's shadow as XAML's ThemeShadow casts it, two layers like the
 * system menus. MEASURED on the transparent shell: boxShadow renders
 * correctly there — what killed it was sharing a view with the clipPath
 * (below). But it does NOT appear with the pane: measured on the real
 * WinUI 3 Gallery with vsync-perfect capture, the drop shadow is invisible
 * for the first ~250ms and then deepens over roughly the next 250ms. That
 * is not a compositor artifact — microsoft-ui-xaml's HWCompNodeWinRT.cpp
 * plays exactly this animation: a shadow opacity keyframe run with a 250ms
 * DelayTime (the sprite shadow would otherwise escape the opening clip and
 * render wrong, so it stays hidden until the clip animation is complete). */
const PANE_SHADOW = [
  { x: 0, y: 8, blur: 24, color: "rgba(0,0,0,0.28)" },
  { x: 0, y: 2, blur: 6, color: "rgba(0,0,0,0.20)" },
];
const PANE_SHADOW_HIDDEN = PANE_SHADOW.map((layer) => ({ ...layer, color: "rgba(0,0,0,0)" }));
/** The shadow fade-in: hidden while the clip expands, then ramped in —
 * 250ms delay + ~250ms ramp on a gentle ease-out, per the measured ramp
 * (the UWP source uses 250ms delay + 500ms at cubic-bezier(0.17,0.8,
 * 0.33,0.99); the measured WinUI 3 ramp completes closer to 250-300ms). */
const SHADOW_DELAY_MS = 250;
const SHADOW_FADE_MS = 250;
const SHADOW_EASE = "cubic-bezier(0.17, 0.8, 0.33, 0.99)";

/** The open expansion's duration, frame-measured on the real Windows 11
 * ComboBox in the WinUI 3 Gallery with vsync-perfect Windows Graphics
 * Capture (no tearing): the clip's expansion settles within ~60-75ms,
 * i.e. a ~100ms cubic-bezier(0,0,0,1) run whose aggressive fast-out front
 * covers ~85% of the distance in the first two thirds. The UWP-era source
 * constant in microsoft-ui-xaml reads 250ms (SplitOpenThemeAnimation_
 * Partial.h), but the measured WinUI 3 machine plays it far faster —
 * the machine wins, per the fidelity rule. */
const OPEN_MS = 100;
const OPEN_EASE = "cubic-bezier(0, 0, 0, 1)";

export function closeDropdown(): void {
  // The close is INSTANT — frame-measured on the real ComboBox in the
  // WinUI 3 Gallery and Windows Settings (selection, light-dismiss and
  // Escape alike): the popup is fully gone within a single frame, every
  // time. SplitCloseThemeAnimation is declared in the XAML templates but
  // never actually plays on Windows 11 — the popup unloads the moment it
  // closes. A wipe we played here once was invented behavior and read as
  // "completely wrong" against the real machine; it is gone.
  dropdownRequest.set(null);
}

/** Dismisses an open dropdown owned by `ownerId` when the user presses
 * anywhere inside the owning window (essential on macOS where AppKit's
 * transparent window hit-test passes 0-alpha clicks straight through to
 * the underlying owner window). Records `dropdownLastBlurClose` so a press
 * on the same trigger toggles closed cleanly without reopening. */
export function dismissDropdownOnOwnerPress(ownerId: string): void {
  const spec = dropdownRequest();
  if (!spec || spec.ownerId !== ownerId) return;
  dropdownLastBlurClose.token = spec.token;
  dropdownLastBlurClose.at = Date.now();
  closeDropdown();
}

/** Moves the keyboard highlight over the open dropdown's rows, skipping
 * disabled entries. Lives here (not in the popup's own tree) because the
 * shell never takes the keyboard focus: the navigation keys land in the
 * owning window's keymap, which is where useDropdownKeys binds them. */
export function moveDropdownHighlight(delta: number): void {
  const spec = dropdownRequest();
  if (!spec || !spec.items.length) return;
  let next = dropdownHighlight();
  for (let step = 0; step < spec.items.length; step++) {
    next = (next + delta + spec.items.length) % spec.items.length;
    if (!spec.items[next].disabled) break;
  }
  dropdownHighlight.set(next);
  spec.reveal?.(next);
}

/** Chooses the highlighted row of the open dropdown, the Enter/Space
 * action of a real ComboBox's open list. */
export function chooseDropdownHighlight(): void {
  const spec = dropdownRequest();
  if (!spec) return;
  const item = spec.items[dropdownHighlight()];
  if (!item || item.disabled) return;
  spec.onSelect(item.value);
  closeDropdown();
}

/** Home/End jumps of the open list. */
export function jumpDropdownHighlight(end: boolean): void {
  const spec = dropdownRequest();
  if (!spec) return;
  if (end) {
    for (let index = spec.items.length - 1; index >= 0; index--) {
      if (!spec.items[index].disabled) {
        dropdownHighlight.set(index);
        spec.reveal?.(index);
        return;
      }
    }
  } else {
    const first = spec.items.findIndex((item) => !item.disabled);
    if (first >= 0) { dropdownHighlight.set(first); spec.reveal?.(first); }
  }
}

/** The owning window's dropdown keymap: Up/Down/Home/End navigate the
 * highlight, Enter/Space choose, Escape light-dismisses. Bound in the
 * OWNER window because the popup is a non-activating shell that never
 * takes the keyboard focus — exactly how XAML's input-only popup leaves
 * the keys in the invoking window's tree. The bindings exist only while
 * a spec is open, so nothing leaks into normal editing: when the popup
 * is closed there is no Escape binding competing with the window's own
 * dismissal (the platform's newest-binding-wins ordering would otherwise
 * swallow it even while idle). `when: "always"` overrides the text
 * input's own keys while the list is open — correct capture semantics,
 * the input cannot meaningfully edit while a ComboBox's list is up —
 * and `overFocused` keeps Enter/Space ours ahead of a focused control's
 * own press handling. */
export function useDropdownKeys(windowId: string): void {
  effect(() => {
    const spec = dropdownRequest();
    if (!spec || spec.ownerId !== windowId) return;
    const removers: Array<() => void> = [];
    const bind = (keystroke: string, fn: () => void) => {
      try {
        removers.push(keymap.bind(keystroke, fn, { overFocused: true, when: "always" }));
      } catch {
        // Some keys are the platform's own; mouse navigation still works.
      }
    };
    bind("down", () => moveDropdownHighlight(1));
    bind("up", () => moveDropdownHighlight(-1));
    bind("home", () => jumpDropdownHighlight(false));
    bind("end", () => jumpDropdownHighlight(true));
    bind("enter", () => chooseDropdownHighlight());
    bind("space", () => chooseDropdownHighlight());
    bind("escape", () => closeDropdown());
    return () => {
      for (const remove of removers) remove();
    };
  });
}

function MacDropdownRow(props: {
  item: import("../state").DropdownItem;
  index: number;
  stride: number;
  selected: boolean;
  highlight: () => number;
  onHover: () => void;
  onChoose: () => void;
  rowRef?: (ref: any) => void;
}) {
  const active = () => !props.item.disabled && props.highlight() === props.index;
  const fg = () => (props.item.disabled ? colors.textDisabled : active() ? "#FFFFFF" : colors.textPrimary);
  return (
    <View
      ref={props.rowRef}
      role="option"
      accessibilityState={{ selected: props.selected, disabled: Boolean(props.item.disabled) }}
      accessibilityLabel={props.item.capability ? props.item.title + "，" + describe(props.item.capability) : props.item.title}
      tooltip={fluentTooltip(props.item.capability ? props.item.title + " · " + describe(props.item.capability) : props.item.title.length > 24 ? props.item.title : undefined)}
      onPress={props.item.disabled ? undefined : () => props.onChoose()}
      onMouseMove={props.onHover}
      class="flex-row items-center"
      style={{
        marginHorizontal: 5,
        marginVertical: 1,
        height: props.stride - 2,
        flexShrink: 0,
        paddingLeft: 8,
        paddingRight: 10,
        borderRadius: 7,
        borderCurve: "continuous",
        backgroundColor: active() ? accentColors().defaultFill : "transparent",
      }}
    >
      {/* Native macOS NSMenu checkmark gutter (never a WinUI vertical pill bar). */}
      <View class="items-center justify-center" style={{ width: 16, height: 16, marginRight: 4 }}>
        {props.selected ? <IconImage name="check" size={12} color={fg()} /> : null}
      </View>
      <View style={{ flex: 1 }}>
        <Text
          style={{
            fontFamily: FLUENT_FONT,
            fontSize: 13,
            numberOfLines: 1,
            color: fg(),
          }}
        >
          {props.item.title}
        </Text>
      </View>
      {props.item.capability ? <View style={{ paddingLeft: 8 }}><ModelBadges info={props.item.capability} embedded /></View> : null}
    </View>
  );
}

function DropdownRow(props: {
  item: import("../state").DropdownItem;
  index: number;
  stride: number;
  selected: boolean;
  highlight: () => number;
  onHover: () => void;
  onChoose: () => void;
  rowRef?: (ref: any) => void;
}) {
  if (isMac()) return <MacDropdownRow {...props} />;
  return (
    <View
      ref={props.rowRef}
      role="option"
      accessibilityState={{ selected: props.selected, disabled: Boolean(props.item.disabled) }}
      accessibilityLabel={props.item.capability ? props.item.title+"，"+describe(props.item.capability) : props.item.title}
      tooltip={fluentTooltip(props.item.capability ? props.item.title+" · "+describe(props.item.capability) : props.item.title.length > 24 ? props.item.title : undefined)}
      onPress={props.item.disabled ? undefined : () => {
        props.onChoose();
      }}
      onMouseMove={props.onHover}
      class="flex-row items-center"
      style={[
        {
          // XAML ComboBoxItem Margin 5,2,5,2 around the row's own box.
          marginHorizontal: 5,
          marginVertical: 2,
          height: props.stride - 4, flexShrink: 0,
          borderRadius: props.stride === 42 ? 4 : 3,
          // Keyboard highlight paints the same SubtleFillColorSecondary the
          // pointer hover does (ComboBoxItem focus visual).
          backgroundColor: props.highlight() === props.index ? colors.subtleFillSecondary : "transparent",
          position: "relative",
        },
        {
          transitionProperty: "colors",
          transitionDuration: motionTokens.fasterDuration,
          transitionTimingFunction: motionTokens.colorEase,
        },
      ]}
      hoverStyle={{ backgroundColor: colors.subtleFillSecondary }}
      activeStyle={{ backgroundColor: colors.subtleFillTertiary }}
    >
      {props.selected ? (
        <View
          style={{
            position: "absolute",
            left: 1,
            width: 3,
            height: 16,
            borderRadius: 1.5,
            backgroundColor: accentColors().defaultFill,
          }}
        />
      ) : null}
      {/* ComboBoxItemThemePadding 11,5,11,7 / MenuFlyoutItemThemePadding
          11,8,11,9 — the stride lands at 37/42 with the 21px line box. */}
      <View style={{ flex:1, paddingHorizontal: 11, paddingTop: props.stride === 42 ? 8 : 5, paddingBottom: props.stride === 42 ? 9 : 7, minHeight: props.stride === 42 ? 38 : 33 }}>
        <Text
          style={{
            fontFamily: FLUENT_FONT,
            fontSize: 14,
            numberOfLines:1,
            color: props.item.disabled ? colors.textDisabled : colors.textPrimary,
          }}
        >
          {props.item.title}
        </Text>
      </View>
      {props.item.capability ? <View style={{paddingRight:12}}><ModelBadges info={props.item.capability} embedded/></View> : null}
    </View>
  );
}

/** The pane and its behavior, remounted fresh on every opening (the host
 * gates it on the spec, so the open/close signal controls its lifetime). */
function DropdownContent(props: { spec: DropdownSpec }) {
  const spec = props.spec;
  // The keyboard highlight starts on the selected row, as the real
  // ComboBox opens with the chosen item focused. Shared state: the keys
  // steering it land in the owning window's keymap (useDropdownKeys),
  // because this popup is a non-activating shell that never takes the
  // keyboard focus — XAML's input-only popup arrangement.
  dropdownHighlight.set(spec.selectedIndex);
  const mac = isMac();
  const macMotion = createMotion({ initial: { opacity: mac ? 0 : 1, scale: mac ? 0.96 : 1 } });
  const clip = signal<string | null>(null);
  const shadowLayers = signal(mac ? PANE_SHADOW : PANE_SHADOW_HIDDEN);
  const posAdjust = signal({ x: 0, y: 0 });
  let paneRef: any = null;
  let scrollRef: any = null;
  let offset = spec.scrollY;
  spec.reveal = index => {
    const next = revealOffset(index, spec.stride, spec.paneHeight, offset);
    if (next !== offset) {
      offset = next;
      scrollRef?.scrollTo({y:offset, animated:false});
    }
  };
  const rowRefs: Record<number, any> = {};
  let corrected = false;

  // SplitOpenThemeAnimation, frame-measured on the real Windows 11
  // ComboBox against the WinUI 3 Gallery with vsync-perfect capture, and
  // verified line by line against microsoft-ui-xaml's ThemeAnimations.cpp:
  //
  //   initialClipScaleY = closedRatio 0.5 (ClosedLength unset), the clip a
  //   rect scaled about the pane's own center to HALF its height, then
  //   translated so its center lands on the selected row's center
  //   (ClipTranslateY = OffsetFromCenter, applied instantly) — so the popup
  //   first appears as a half-height window over the rows centered on the
  //   selection and the clip alone scales open to full height, edges
  //   receding in proportion to their distance from the anchor. The rows
  //   never move (ComboBox leaves ContentTranslation unset), there is NO
  //   opacity cross-fade, and the shadow appears at full strength with the
  //   popup — it is the popup window's own, outside the clip. Because
  //   edge-wise linear interpolation is mathematically identical to a
  //   scale about the pane center (both give edge positions linear in the
  //   eased progress), a plain clip-path inset transition reproduces the
  //   XAML composite exactly.
  //
  // Rows stride `stride` px under the flyout's 4px vertical padding; the
  // anchor centers at firstRowCenter + sel*stride relative to the pane top.
  const firstRowCenter = 5 + spec.stride/2;
  const anchorCenter = Math.min(firstRowCenter + spec.selectedIndex * spec.stride - spec.scrollY, spec.paneHeight - 5);
  const anchorRatio = anchorCenter / spec.paneHeight;
  // Half-height rect centered on the anchor: insets are anchorRatio±0.25
  // clamped into the pane (out-of-pane slack is invisible anyway).
  const stripClip = `inset(${Math.max(0, (anchorRatio - 0.25) * 100)}% 0 ${Math.max(0, (0.75 - anchorRatio) * 100)}% 0)`;
  const fullClip = "inset(0% 0 0% 0)";

  const choose = (index: number) => {
    const item = spec.items[index];
    if (!item || item.disabled) return;
    spec.onSelect(item.value);
    closeDropdown();
  };
  effect(() => untracked(() => {
    // The popup is light-dismissed by its OWNER's fortunes, never by its
    // own: as a non-activating shell it never holds the keyboard focus,
    // so there is no blur of its own to watch. The owner keeps the focus
    // throughout; the popup follows the owner out when that focus leaves
    // the window for real — alt-tab, a click that landed in another app
    // before the shell swallowed it — or when the owner itself goes
    // away. The transient translation window's own blur latch hides it
    // on that same blur and closes this popup synchronously; this poll
    // is the backstop for the non-transient owners (settings) that stay
    // visible but unfocused, and for every dismissal path that misses
    // the signal.
    let detached = 0;
    let elapsed = 0;
    const ownerPoll = setInterval(() => {
      // Token-bound: this poll belongs to exactly one opening. Leaked
      // timers of dead popups must never judge a NEW dropdown — measured,
      // intervals outlived their content's unmount and a zombie poll of a
      // hidden owner's long-closed popup instantly killed the next opening.
      const live = dropdownRequest();
      if (!live || live.token !== spec.token) {
        clearInterval(ownerPoll);
        return;
      }
      const owner = Window.get(spec.ownerId);
      const state = owner?.state();
      if (!owner || !state || !state.visible) {
        clearInterval(ownerPoll);
        // The owner window itself is gone — the popup floats over nothing.
        closeDropdown();
        return;
      }
      if (!state.focused) {
        detached += 150;
        elapsed += 150;
        // Grace period: the opening can cost the owner's reported focus
        // for a beat (window state settling), and the shell's own show is
        // mid-flight. 300ms covers the measured worst case of the focus
        // report lagging reality; a real blur outlasts it easily.
        if (detached >= 300 && elapsed >= 450) {
          // Focus gone from the owner for real: light-dismiss, the same
          // semantics the focus-latching shell carried before. Record it
          // so a press landing on this popup's own trigger in the same
          // click toggles closed instead of reopening.
          dropdownLastBlurClose.token = spec.token;
          dropdownLastBlurClose.at = Date.now();
          clearInterval(ownerPoll);
          closeDropdown();
        }
      } else {
        detached = 0;
        elapsed += 150;
      }
    }, 150);

    // Also react immediately to the owning window moving, resizing, or
    // losing focus (so dragging the window or clicking another app dismisses
    // the floating popup without waiting for the fallback poll).
    const openedAt = Date.now();
    const ownerWin = Window.get(spec.ownerId);
    const initialBounds = ownerWin?.state()?.bounds;
    const offBounds = ownerWin?.on("boundsChange", ({ bounds }) => {
      const live = dropdownRequest();
      if (!live || live.token !== spec.token) return;
      if (
        initialBounds &&
        Math.abs(bounds.origin.x - initialBounds.origin.x) <= 1 &&
        Math.abs(bounds.origin.y - initialBounds.origin.y) <= 1 &&
        Math.abs(bounds.size.width - initialBounds.size.width) <= 1 &&
        Math.abs(bounds.size.height - initialBounds.size.height) <= 1
      ) {
        return;
      }
      closeDropdown();
    });
    const offFocus = ownerWin?.on("focusChange", ({ focused }) => {
      const live = dropdownRequest();
      if (!live || live.token !== spec.token || focused) return;
      if (Date.now() - openedAt < 180) return;
      dropdownLastBlurClose.token = spec.token;
      dropdownLastBlurClose.at = Date.now();
      closeDropdown();
    });

    const timers: Array<ReturnType<typeof setTimeout>> = [];
    if (mac) {
      // Pure macOS popover open: crisp fade + subtle scale, no WinUI SplitOpen clip-wipe.
      void macMotion.play({
        keyframes: { opacity: [0, 1], scale: [0.96, 1] },
        duration: 110,
        easing: "easeOut",
      });
      timers.push(
        setTimeout(() => {
          if (scrollRef && spec.scrollY > 0) {
            try {
              scrollRef.scrollTo({ y: spec.scrollY, animated: false });
            } catch {
              // Scroll view may not be ready on frame 0.
            }
          }
        }, 0),
      );
    } else {
      clip.set(stripClip);
      timers.push(
        setTimeout(() => {
          clip.set(fullClip);
        }, 30),
        setTimeout(() => {
          shadowLayers.set(PANE_SHADOW);
        }, 30 + SHADOW_DELAY_MS),
        setTimeout(() => {
          if (scrollRef && spec.scrollY > 0) {
            try {
              scrollRef.scrollTo({ y: spec.scrollY, animated: false });
            } catch {
              // The scroll view may not be ready on the very first frame.
            }
          }
        }, 0),
      );
    }

    // Frameless shells carry an invisible resize border, so the shell's
    // screen origin is not the pane's. Measure the pane once it has laid
    // out and shift the shell by exactly the residual error — one frame at
    // most, invisible in practice because the initial placement already
    // compensates the nominal border.
    const correct = async (attempt: number) => {
      if (corrected || attempt > 8) return;
      const win = Window.get("select-dropdown");
      const state = win?.state();
      if (!win || !state || !paneRef) {
        timers.push(setTimeout(() => void correct(attempt + 1), 40));
        return;
      }
      const m = await paneRef.measure();
      if (!m) {
        timers.push(setTimeout(() => void correct(attempt + 1), 40));
        return;
      }
      // The shell covers the display and must not move, so the residual
      // frameless-border error is absorbed by shifting the pane inside it.
      // The wrapper carries the BLEED padding: the pane's screen corner is
      // the wrapper's measured corner plus BLEED.
      const actualX = state.contentBounds.origin.x + m.pagePosition.x + BLEED;
      const actualY = state.contentBounds.origin.y + m.pagePosition.y + BLEED;
      const dx = Math.round(spec.paneX - actualX);
      const dy = Math.round(spec.paneY - actualY);
      corrected = true;
      if (dx !== 0 || dy !== 0) {
        posAdjust.set({ x: dx, y: dy });
      }
    };
    timers.push(setTimeout(() => void correct(0), 0));
    return () => {
      clearInterval(ownerPoll);
      offBounds?.();
      offFocus?.();
      for (const timer of timers) clearTimeout(timer);
    };
  }));

  // The shell is the full visible area of the pane's display: every click
  // anywhere outside the pane lands on this transparent canvas, which is
  // the exact light-dismiss input XAML's Popup captures at its root. The
  // pane positions itself absolutely inside, its shadow drawing into the
  // empty space around it (transparent shells composite per-pixel).
  const { x:originX, y:originY } = spec.area.origin;
  return (
    <View
      class="flex-1"
      style={{ position: "relative" }}
      // A click anywhere outside the pane is a click outside the list:
      // light-dismiss, same as the flyout's own outside press.
      onPress={() => {
        closeDropdown();
      }}
    >
      <View
        ref={(ref: any) => (paneRef = ref)}
        style={{
          position: "absolute",
          left: spec.paneX - originX - BLEED + posAdjust().x,
          top: spec.paneY - originY - BLEED + posAdjust().y,
          padding: BLEED,
        }}
      >
      {/* The shadow and the clip NEVER share a view. Measured on this
          transparent shell against a white background: a boxShadow renders
          correctly there, but a clipPath — even a no-op inset(0 0 0 0) —
          pushed on the SAME view swallows the shadow whole (the clip layer
          covers exactly the view's box, which is where the entire outset
          shadow lives), and what leaks out reads as square-cornered
          fringes, the artifact behind "直角背景". So the shadow rides an
          outer rounded box (its cast shape stays the pane's, rounded, for
          the whole wipe — as XAML's ThemeShadow does) while the SplitOpen/
          SplitClose clip retracts an inner wrapper around the visuals. */}
      {mac ? (
        <View
          macos={macWindowBackdrop("menu")}
          style={[
            {
              width: spec.paneWidth,
              height: spec.paneHeight,
              paddingVertical: 5,
              borderRadius: radii.overlay,
              borderCurve: "continuous",
              borderWidth: 0.5,
              borderColor: colors.flyoutStroke,
              backgroundColor: colors.flyoutFill,
              boxShadow: PANE_SHADOW,
              overflow: "hidden",
            },
            macGlassStyle("popover", radii.overlay),
            macMotion.style,
          ]}
        >
          <Scroll
            ref={(ref: any) => (scrollRef = ref)}
            class="flex-1"
            onScroll={e => { offset = e.offset.y; }}
            role="listbox"
            accessibilityLabel={spec.accessibilityLabel}
            accessibilityActiveDescendant={rowRefs[dropdownHighlight()] ?? null}
          >
            {spec.items.map((item, index) => (
              <DropdownRow
                item={item}
                index={index}
                stride={spec.stride}
                selected={index === spec.selectedIndex}
                highlight={() => dropdownHighlight()}
                onHover={() => { if (!item.disabled && dropdownHighlight() !== index) dropdownHighlight.set(index); }}
                onChoose={() => choose(index)}
                rowRef={(ref: any) => (rowRefs[index] = ref)}
              />
            ))}
          </Scroll>
        </View>
      ) : (
      <View
        style={{
          width: spec.paneWidth,
          height: spec.paneHeight,
          borderRadius: radii.overlay,
          boxShadow: shadowLayers(),
          transitionProperty: "shadow",
          transitionDuration: `${SHADOW_FADE_MS}ms`,
          transitionTimingFunction: SHADOW_EASE,
        }}
      >
      <View
        style={{
          width: spec.paneWidth,
          height: spec.paneHeight,
          borderRadius: radii.overlay,
          overflow: "hidden",
          clipPath: clip() ?? "inset(0% 0 0% 0)",
          transitionProperty: "clip-path",
          transitionDuration: `${OPEN_MS}ms`,
          transitionTimingFunction: OPEN_EASE,
        }}
      >
      <View
        style={{
          width: spec.paneWidth,
          height: spec.paneHeight,
          paddingVertical: 4,
          borderRadius: radii.overlay,
          borderWidth: 1,
          borderColor: colors.flyoutStroke,
          backgroundColor: colors.flyoutFill,
          overflow: "hidden",
        }}
      >
        <Scroll
          ref={(ref: any) => (scrollRef = ref)}
          class="flex-1"
          onScroll={e => { offset = e.offset.y; }}
          role="listbox"
          accessibilityLabel={spec.accessibilityLabel}
          accessibilityActiveDescendant={rowRefs[dropdownHighlight()] ?? null}
        >
          {spec.items.map((item, index) => (
            <DropdownRow
              item={item}
              index={index}
              stride={spec.stride}
              selected={spec.stride !== 42 && index === spec.selectedIndex}
              highlight={() => dropdownHighlight()}
              onHover={() => { if (!item.disabled && dropdownHighlight() !== index) dropdownHighlight.set(index); }}
              onChoose={() => choose(index)}
              rowRef={(ref: any) => (rowRefs[index] = ref)}
            />
          ))}
        </Scroll>
      </View>
      </View>
      </View>
      )}
      </View>
    </View>
  );
}

/** The declarative shell. The window outlives every close, so each opening
 * is positioned imperatively by the trigger (`openDropdown`); this
 * component only renders the content while a spec exists and mirrors the
 * platform's closes back into the signal. */
export function DropdownWindowHost() {
  // Reposition/show/focus AFTER the shell has actually opened: imperative
  // calls racing the framework's own open path are silently dropped
  // (measured: show() before the shell finishes opening leaves it hidden).
  // The effect re-runs with the spec, so every opening re-places the shell.
  effect(() => {
    const spec = dropdownRequest();
    if (!spec) return;
    const win = Window.get("select-dropdown");
    if (!win) return;
    // The shell covers the display's visible area: clicks outside the pane
    // land on it anywhere on the screen, which IS the light-dismiss input.
    // The content positions the pane absolutely inside; the shell's own
    // origin is the display's, so no border correction is ever needed.
    win.setBounds(spec.area);
    win.show();
    // No focus(): the shell is non-activating by design — XAML's popup
    // arrangement, where the list is an input-only surface and the
    // keyboard focus never leaves the invoking window. Focus stealing
    // was the entire bug class this architecture retires: the owner's
    // blur latch misfiring, the shell's own blur races, the ping-ponging
    // foreground. With focusable false the engine shows it with
    // SW_SHOWNOACTIVATE and focus() is a documented no-op on it.
  });
  return (
    <Window
      id="select-dropdown"
      // Distinct from the translation window: the foreground-forcing native
      // call matches the title exactly, and same-titled shells make the
      // pick ambiguous whenever more than one of them is visible.
      title="翻译 · 选择器"
      kind="normal"
      // Owned by the triggering window: focus sliding from the popup into
      // its own flyout is not a blur, exactly the ownership the XAML
      // PopupImpl carries — without it closeOnBlur destroys the owner the
      // moment the list takes the keyboard.
      parent={dropdownRequest()?.ownerId}
      transparent
      frame="none"
      taskbar={false}
      level="floating"
      resizable={false}
      movable={false}
      minimizable={false}
      maximizable={false}
      // Non-activating, input-only: the XAML Popup arrangement. Escape is
      // handled in the OWNING window's keymap (useDropdownKeys), because
      // the keys never land here — the shell never holds the focus.
      focusable={false}
      activate={false}
      shadow={false}
      open={dropdownRequest() !== null}
      onOpenChange={({ open, reason }) => {
        if (!open) {
          const spec = dropdownRequest();
          if (spec && reason === "blur") {
            dropdownLastBlurClose.token = spec.token;
            dropdownLastBlurClose.at = Date.now();
          }
          // Whatever the platform did, the signal is the truth: the shell
          // never initiates anything on its own any more (non-activating,
          // no close policies), so this is strictly a mirror.
          if (spec) dropdownRequest.set(null);
        }
      }}
      defaultSize={{ width: 200, height: 100 }}
      defaultPosition={{ x: -2000, y: -2000 }}
    >
      {dropdownRequest() ? <DropdownContent spec={dropdownRequest()!} /> : null}
    </Window>
  );
}
