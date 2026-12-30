import { playback } from "../tts";
import { panelTarget } from "../core/placement";
import { historyOpen } from "../core/history";
import { History } from "./translate/History";
// The one translation window. One, not two: selection, OCR and typing all
// land in this single surface — the shape pot-desktop and STranslate both
// converged on, because two translation windows read as two apps.
//
// The shell is an ordinary framed Windows window wearing Mica — the same
// construction Windows 11 Settings and PowerToys ship. Its title strip is
// the app's own (hidden-titlebar style): icon and name on the left, the
// settings gear and pin before the system's caption buttons, which the
// host overlays at the right end. The strip is the drag region.
import { Easing, Text, View, createAnimatedValue, createMotion, effect, keymap, untracked } from "nsh";
import { Window, currentWindow } from "nsh/desktop";
import { cancelMemoryTrim, scheduleMemoryTrim } from "../native";
import { patchSettings, settings } from "../settings";
import { screenshotTranslate } from "../flows";
import { dropdownRequest, NO_SELECTION, transNotice, transPinned, transPlacement, transSeed, settingsOpen } from "../state";
import { closeDropdown, dismissDropdownOnOwnerPress, useDropdownKeys } from "./DropdownWindow";
import { TranslatePanel } from "./TranslatePanel";
import { COLOR_TRANSITION, FLUENT_FONT, FluentButton, IconButton, IconImage, accentColors, colors, fluentTooltip, radii } from "./common";
import { formatShortcut, isMac, macGlassStyle, macWindowBackdrop } from "./platform";

/** Animated pin toggle button: smoothly rotates between tilted (unpinned)
 * and upright vertical (pinned). Windows' Fluent `pin` is drawn 45° tilted
 * at rest (0° → -45°), whereas macOS AppKit's SF Symbol `pin` renders
 * upright vertical at 0° (45° unpinned → 0° pinned). */
function PinButton(props: { pinned: () => boolean; onPress: () => void }) {
  const mac = isMac();
  const angle = () => (mac ? (props.pinned() ? 0 : 45) : (props.pinned() ? -45 : 0));
  const rotation = createAnimatedValue(angle());
  let initialized = false;
  effect(() => {
    const target = angle();
    if (!initialized) {
      initialized = true;
      rotation.set(target);
      return;
    }
    rotation.timing(target, { duration: 220, easing: Easing.bezier(0.22, 1, 0.36, 1) });
  });
  return (
    <View
      role="button"
      accessibilityLabel="固定窗口"
      accessibilityState={{ pressed: props.pinned() }}
      tooltip={fluentTooltip(props.pinned() ? "取消窗口置顶" : "置顶固定窗口")}
      onPress={props.onPress}
      class="items-center justify-center"
      style={[{
        width: 28,
        height: 28,
        borderRadius: isMac() ? 9999 : radii.control,
        backgroundColor: props.pinned() ? colors.subtleHover : "transparent",
      }, COLOR_TRANSITION]}
      hoverStyle={{ backgroundColor: colors.subtleHover }}
      activeStyle={{ backgroundColor: colors.subtlePressed }}
      focusVisibleStyle={{ borderWidth: 2, borderColor: colors.focusOuter }}
    >
      <View style={{ width: 15, height: 15, transform: [{ rotate: rotation }] }}>
        <IconImage name="pin" size={15} color={props.pinned() ? accentColors().text : colors.textPrimary} />
      </View>
    </View>
  );
}

/** Whether the shell has ever been born: the first birth is the app's
 * startup, which primes it hidden so hotkeys always re-show a live shell. */
let shellPrimed = false;

/** The placement seq already applied. A placement is a one-shot command of
 * the summon that issued it: once applied it is spent, and nothing — not an
 * effect re-run, not a content remount after the window's tree churned —
 * may re-apply it, because the user's own drags are the truth afterwards.
 * Measured bug: interacting with the language dropdown re-ran this effect
 * and the window snapped back to where it was summoned, discarding the
 * drag the user had just made. */
let placementAppliedSeq = 0;

/** Positions the shell so the panel lands where the summon asked: under
 * the cursor for selection/OCR, centered on the cursor's display for the
 * input hotkey. The same math runs imperatively in the summon path for
 * shells that already exist; this effect covers the first open, when the
 * declarative window is born after the placement was already computed. */
function usePlacement(): void {
  effect(() => {
    const placement = transPlacement();
    if (!placement) return;
    if (placement.seq <= placementAppliedSeq) return;
    let cancelled = false;
    const timers: Array<ReturnType<typeof setTimeout>> = [];
    const place = (attempt: number) => {
      if (cancelled || transPlacement() !== placement) return;
      const win = Window.get("translate");
      // UNTRACKED, load-bearing: window state is reactive, and reading it
      // inside this effect subscribes the placement to every bounds change
      // — including the user's own drags. Measured: dragging the window
      // re-fired this effect and the placement snapped it straight back to
      // where it was summoned, making the flyout immovable. The effect
      // must depend on the placement signal alone; the first-birth retry
      // is timer-driven, so nothing needs the state subscription.
      const state = untracked(() => win?.state());
      if (!win || !state) {
        // On a first open the shell is still being born when this effect
        // runs; retry briefly instead of dropping the placement.
        if (attempt < 10) timers.push(setTimeout(() => place(attempt + 1), 60));
        return;
      }
      // The window IS the panel: its content size is the panel size.
      const panelWidth = Math.max(200, state.contentBounds.size.width);
      const panelHeight = Math.max(160, state.contentBounds.size.height);
      // Width restoration rides the placement: the shell is born with
      // defaultSize before settings finish loading (mount and loadSettings
      // race), so defaultSize alone cannot restore the user's width. The
      // summon corrects it here — once per placement, never on the user's
      // own resize, because this effect only runs for a fresh placement
      // seq. Height is untouched: it follows the content. The placement
      // math below uses the width the window is ABOUT to have, so a
      // centered summon centers the corrected width, not the stale one.
      const persistedWidth = untracked(() => settings().panelWidth);
      const widthDelta = Math.abs(state.contentBounds.size.width - persistedWidth);
      const effectiveWidth = widthDelta > 2 ? persistedWidth : panelWidth;
      const {x:targetX,y:targetY}=panelTarget(placement,effectiveWidth,panelHeight);
      // A framed window's invisible resize border is measured, not assumed:
      // position the outer frame so the content corner lands on target.
      const frameX = Math.max(0, state.contentBounds.origin.x - state.bounds.origin.x);
      const frameY = Math.max(0, state.contentBounds.origin.y - state.bounds.origin.y);
      win.setBounds({
        origin: {
          x: Math.round(targetX - frameX),
          y: Math.round(targetY - frameY),
        },
        size: widthDelta > 2 ? { width: persistedWidth } : undefined,
      });
      // Frame-vs-content asymmetry, measured on the live window with
      // GetWindowRect/DwmGetWindowAttribute/GetClientRect: `setBounds`
      // sizes the window's VISIBLE frame, while `contentBounds` reads the
      // client area — 1pt narrower per side on this frame (outer 472 =
      // invisible resize border 7 + client 456 + border 7, client inset
      // 1pt inside the visible frame). Restoring the persisted content
      // width as the frame width therefore lands the content 2pt short,
      // the boundsChange listener then persists the shrunken width, and
      // every restart repeats the cycle: −2pt per restart, forever. The
      // exact chrome inset is not exposed, so instead of assuming it this
      // verify pass converges empirically: once the frame settles, correct
      // by however much the content deviates. One pass lands within a
      // point; the deviation epsilon keeps a converged width stable, and
      // the user's own resizes are untouched because the placement is
      // already spent by then (the listener below only ever persists what
      // the content actually is).
      // One caution above all: never act on a STALE read. A pass that
      // reads the pre-correction width estimates a nonsense inset, and a
      // nonsense frame target can fall under minSize's clamp — measured:
      // the width walked into the 440 floor and stayed there. A pass that
      // cannot prove the correction landed waits instead of guessing.
      const widthBefore = state.contentBounds.size.width;
      let frameTarget = persistedWidth;
      let passes = 0;
      const verifyWidth = () => {
        if (cancelled || transPlacement() !== placement) return;
        passes += 1;
        if (passes > 6) return;
        const winState = untracked(() => win.state());
        if (!winState) return;
        const content = winState.contentBounds.size.width;
        if (Math.abs(content - persistedWidth) <= 0.5) return;
        if (Math.abs(content - widthBefore) < 0.5) {
          // The correction has not landed in the state yet: the inset of
          // a frame that is not there cannot be measured. Wait, never guess.
          timers.push(setTimeout(verifyWidth, 120));
          return;
        }
        const inset = frameTarget - content;
        if (inset < 0 || inset > 40) {
          // Mid-flight geometry (the clamp, or another resize in motion):
          // an inset outside anything a real frame has is not a measurement.
          timers.push(setTimeout(verifyWidth, 120));
          return;
        }
        frameTarget = persistedWidth + inset;
        win.setBounds({ size: { width: frameTarget } });
        timers.push(setTimeout(verifyWidth, 180));
      };
      if (widthDelta > 2) timers.push(setTimeout(verifyWidth, 180));
      // Spent: whatever happens to this effect or this component later,
      // this placement never applies again.
      placementAppliedSeq = Math.max(placementAppliedSeq, placement.seq);
    };
    place(0);
    return () => {
      cancelled = true;
      for (const timer of timers) clearTimeout(timer);
    };
  });
}

export function TranslateWindowContent() {
  const win = currentWindow();
  // The dropdown's keyboard navigation lives here, in the owning window:
  // the popup is a non-activating shell that never holds the focus, so
  // the keys land in this keymap — XAML's input-only popup arrangement.
  useDropdownKeys("translate");
  // Frame-measured across every kind of Windows 11 transient surface at
  // ~120fps — the system context menu, PowerToys Command Palette, and the
  // taskbar quick-settings flyout: all of them appear fully-formed within
  // a single frame, and disappear just as instantly. Hotkey-invoked tool
  // popups live and die by perceived latency, and even an 83ms entrance
  // would double the time we shaved off the summon pipeline — so there is
  // deliberately no entrance animation here at all. The only softening is
  // an 83ms opacity ramp (the "bare minimum fade" of the Fluent timing
  // spec), below the threshold where it reads as motion.
  const motion = createMotion({ initial: { opacity: 0 } });
  effect(() => {
    void motion.play({
      keyframes: { opacity: [0, 1] },
      duration: 83,
      easing: "linear",
    });
  });
  effect(() => {
    // At app start the shell is born hidden: there is no summon pending,
    // and pre-birthing it means the first hotkey press re-shows a living
    // shell — the only path that takes the focus every single time.
    if (!shellPrimed) {
      shellPrimed = true;
      if (!transPlacement()) win.hide();
    }
  });
  usePlacement();
  effect(() => {
    // Escape dismisses the flyout — hidden, like every other dismissal.
    // Both options are measured requirements, not decoration: without
    // `overFocused` the input's own bindings win the key, and without
    // `when: "always"` the framework withholds Escape from app bindings
    // entirely while a text input edits (measured: F2 fired, Escape never
    // did until both flags were set). For a transient surface Escape means
    // dismiss even while editing — the behavior every launcher popover
    // (Run, Command Palette) ships.
    try {
      return keymap.bind("escape", () => {
        if (historyOpen()) { historyOpen.set(false); return; }
        win.hide();
        scheduleMemoryTrim();
      }, { overFocused: true, when: "always" });
    } catch {
      return undefined;
    }
  });
  effect(() => {
    // The caption close button hides instead of closing (closeOnPress is
    // off): this shell must survive every dismissal, because a re-born
    // shell cannot take the focus in time on the next hotkey summon.
    return win.on("closePress", () => {
      win.hide();
      scheduleMemoryTrim();
    });
  });
  effect(() => {
    // Width persistence: the frame's own resize border is the adjuster —
    // no custom grip, because a framed window already ships one. The event
    // fires once the resize settles, so the write lands once per drag, not
    // per frame. Only the width is kept: the height follows the content.
    // CONTENT width, not the outer frame: defaultSize and setBounds' size
    // are content-area points while the event's `bounds` is the decorated
    // frame — persisting the frame width and restoring it as content would
    // grow the window by the frame thickness on every restart (measured:
    // 16px on this frame).
    return untracked(() => win.on("boundsChange", ({ bounds }) => {
      const width = Math.round(untracked(() => win.state())?.contentBounds.size.width ?? bounds.size.width);
      if (width >= 360 && width !== untracked(() => settings().panelWidth)) {
        patchSettings({ panelWidth: width });
      }
    }));
  });
  effect(() => untracked(() => {
    // Blur hides, never closes. This is the load-bearing detail of the
    // whole summon pipeline: a destroyed shell takes longer to be born
    // than the hotkey's foreground rights last (measured — fresh shells
    // show unfocused half the time, a living shell focuses on every
    // single re-summon). pot-desktop's window survives its hides for the
    // same reason. The GPU memory is the price of a launcher that opens
    // focused every time.
    //
    // The latch matters: the platform reports focused=false even for a
    // shell still waiting on its first focus steal, and hiding on that
    // report would erase the window before the user ever saw it. Only a
    // blur AFTER the focus arrived is a real dismissal.
    //
    // UNTRACKED, load-bearing: state() is reactive window state, and
    // subscribing here re-ran the whole latch on every focus flip of this
    // window — re-arming the watchdog, re-binding the listener — the same
    // churn that flickered the dropdown open and shut (measured there).
    let hadFocus = win.state()?.focused ?? false;
    let watchdog: ReturnType<typeof setTimeout> | null = null;
    const off = win.on("focusChange", ({ focused }) => {
      if (focused) {
        hadFocus = true;
        // Summoned back before the trim fired: keep everything resident.
        cancelMemoryTrim();
        if (watchdog) {
          clearTimeout(watchdog);
          watchdog = null;
        }
        return;
      }
      if (!hadFocus || transPinned()) return;
      // A real blur — the focus left this window entirely. The dropdown
      // can never be the cause any more (the shell is non-activating and
      // never takes the keyboard focus), so no exemption is needed; the
      // popup simply follows its owner out, synchronously, instead of
      // floating over the desktop after the window beneath it vanished.
      if (dropdownRequest()?.ownerId === "translate") closeDropdown();
      hadFocus = false;
      win.hide();
      // The shell stays alive for fast re-summoning, but whatever its
      // last frame paged in doesn't have to stay resident: trim the
      // working set a few seconds after hiding, cancelled if the user
      // summons anything back before then.
      scheduleMemoryTrim();
    });
    // A window the focus never reached (the steal can lose to foreground
    // rights expiring during shell creation) is unreachable clutter: the
    // launcher answer is to retract it, not to leave it floating.
    watchdog = setTimeout(() => {
      if (!hadFocus && !transPinned() && !(win.state()?.focused)) win.hide();
    }, 900);
    return () => {
      off();
      if (watchdog) clearTimeout(watchdog);
    };
  }));
  const mac = isMac();
  const captionInsetRight = () => (mac ? 12 : Math.max(138, (win.titleBar?.().right ?? 0) + 4));
  const captionInsetLeft = () => (mac ? Math.max(78, (win.titleBar?.().left ?? 0) + 10) : 16);
  const statusBadge = () => settings().localOnly
    ? { icon: "shield", label: "纯本地" }
    : settings().privateMode
      ? { icon: "eye-off", label: "无痕" }
      : null;
  const screenshotHint = () => settings().hotkeys.screenshot
    ? `截图翻译 (${formatShortcut(settings().hotkeys.screenshot)})`
    : "截图翻译";
  return (
    <View
      class="flex-1"
      macos={macWindowBackdrop("hudWindow")}
      onPressDown={() => dismissDropdownOnOwnerPress("translate")}
      style={[
        { backgroundColor: "transparent" },
        mac ? macGlassStyle("window") : undefined,
      ]}
    >
      {/* Hidden title bar strip: clears macOS traffic lights on the left or
          Windows caption buttons on the right dynamically via titleBar(). */}
      <View
        class="flex-row items-center"
        desktop={{ windowDrag: true }}
        style={[{ height: mac ? 40 : 38, paddingLeft: captionInsetLeft(), paddingRight: captionInsetRight() }, motion.style]}
      >
        <If when={!mac}>
          <IconImage name="logo" size={16} />
        </If>
        <Text
          style={{
            fontFamily: FLUENT_FONT,
            fontSize: mac ? 13 : 12.5,
            fontWeight: mac ? "600" : "normal",
            color: colors.textPrimary,
            marginLeft: mac ? 0 : 8,
          }}
        >
          {playback()?.state === "loading" ? "正在合成…" : playback()?.state === "playing" ? "正在朗读" : "翻译"}
        </Text>
        <If when={statusBadge() !== null}>
          <View
            class="flex-row items-center"
            style={{
              marginLeft: 8,
              paddingHorizontal: 6,
              height: 20,
              gap: 4,
              borderRadius: radii.control,
              backgroundColor: colors.subtleFillSecondary,
              borderWidth: 1,
              borderColor: colors.controlStroke,
            }}
          >
            <IconImage name={statusBadge()?.icon ?? "shield"} size={11} color={colors.textSecondary} />
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 11, color: colors.textSecondary }}>
              {statusBadge()?.label ?? ""}
            </Text>
          </View>
        </If>
        <View class="flex-1" />
        <View desktop={{ windowDrag: false }} class="flex-row items-center" style={{ gap: 2 }}>
          <IconButton
            name="screenshot"
            accessibilityLabel="截图翻译"
            tooltip={screenshotHint()}
            size={15}
            compact
            onPress={() => void screenshotTranslate()}
          />
          <IconButton
            name="history"
            accessibilityLabel="翻译历史"
            tooltip="翻译历史"
            size={15}
            compact
            active={historyOpen()}
            onPress={() => {
              closeDropdown();
              historyOpen.set(!historyOpen());
            }}
          />
          <PinButton
            pinned={() => transPinned()}
            onPress={() => transPinned.update((pinned) => !pinned)}
          />
          <IconButton
            name="settings"
            accessibilityLabel="设置"
            tooltip="打开设置"
            size={15}
            compact
            onPress={() => {
              win.hide();
              settingsOpen.set(true);
            }}
          />
        </View>
      </View>
      {historyOpen() ? <History /> : transNotice() ? (
        <View class="flex-1 items-center justify-center" style={[{ padding: 28, minHeight: 160 }, motion.style]}>
          <View
            class="items-center justify-center"
            style={{
              width: 44,
              height: 44,
              borderRadius: 22,
              backgroundColor: colors.cardFill,
              borderWidth: 1,
              borderColor: colors.cardStroke,
              marginBottom: 14,
            }}
          >
            <IconImage name={transNotice() === NO_SELECTION ? "screenshot" : "warning"} size={20} color={colors.textSecondary} />
          </View>
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 14, color: colors.textPrimary, textAlign: "center", lineHeight: 21, maxWidth: 340 }}>
            {transNotice()}
          </Text>
          <View class="flex-row items-center" style={{ marginTop: 18, gap: 8 }}>
            <If when={transNotice() === NO_SELECTION}>
              <FluentButton small accent icon="screenshot" label="截图翻译" onPress={() => void screenshotTranslate()} />
            </If>
            <FluentButton small label="返回翻译" onPress={() => transNotice.set(null)} />
          </View>
        </View>
      ) : (
        <View class="flex-1" style={[{ minHeight: 150 }, motion.style]}>
          <TranslatePanel seed={() => transSeed()} />
        </View>
      )}
    </View>
  );
}
