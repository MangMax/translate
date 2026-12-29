import { Text, View, keymap, signal } from "nsh";
import { effect } from "nsh";
import { patchSettings, settings } from "../../settings";
import { capturingHotkey, hotkeyErrors } from "../../state";
import { FLUENT_FONT, FluentButton, FluentCard, IconImage, accentColors, colors, motionTokens, radii } from "../common";
import { isMac } from "../platform";
// ---------- Hotkey capture, the PowerToys ShortcutControl way ----------

/** Loose validation of a keystroke: modifiers then one trigger key. */
export function validateHotkey(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  if (!value) return null;
  const parts = value.split("+").map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2) return "至少需要修饰键+字母，如 ctrl+alt+c";
  const modifiers = new Set(["ctrl", "control", "alt", "shift", "meta", "cmd", "super", "win"]);
  const trigger = parts[parts.length - 1];
  for (const part of parts.slice(0, -1)) {
    if (!modifiers.has(part)) return `“${part}”不是有效修饰键（ctrl/alt/shift/meta）`;
  }
  if (modifiers.has(trigger)) return "最后一个键不能还是修饰键";
  if (!/^[a-z0-9]$|^f([1-9]|1[0-2])$|^(space|tab|enter|escape|backspace|delete|insert|home|end|pageup|pagedown|up|down|left|right)$/.test(trigger)) {
    return `“${trigger}”不是有效按键`;
  }
  return null;
}

// ---------- Shared bits ----------

type HotkeyId = "selection" | "input" | "screenshot" | "extract";

// Which hotkey the capture dialog is open for lives in state.ts — the
// global-shortcut effect watches it to suspend hotkeys during capture.

/** A keystroke like "ctrl+alt+c" broken into display keys, PowerToys'
 * KeyVisual semantics: modifiers as text, the trigger uppercased, the
 * Windows key as its glyph. */
export function keystrokeKeys(keystroke: string): string[] {
  const mac = isMac();
  const names: Record<string, string> = mac
    ? {
        ctrl: "⌃",
        control: "⌃",
        alt: "⌥",
        shift: "⇧",
        meta: "⌘",
        win: "⌘",
        cmd: "⌘",
        super: "⌘",
        space: "Space",
        enter: "↩",
        tab: "⇥",
        backspace: "⌫",
        delete: "⌦",
        insert: "Ins",
        escape: "⎋",
        up: "↑",
        down: "↓",
        left: "←",
        right: "→",
        home: "↖",
        end: "↘",
        pageup: "⇞",
        pagedown: "⇟",
        plus: "+",
        minus: "-",
      }
    : {
        ctrl: "Ctrl",
        control: "Ctrl",
        alt: "Alt",
        shift: "Shift",
        meta: "⊞",
        win: "⊞",
        cmd: "⊞",
        super: "⊞",
        space: "Space",
        enter: "Enter",
        tab: "Tab",
        backspace: "Backspace",
        delete: "Del",
        insert: "Ins",
        escape: "Esc",
        up: "↑",
        down: "↓",
        left: "←",
        right: "→",
        home: "Home",
        end: "End",
        pageup: "PgUp",
        pagedown: "PgDn",
        plus: "+",
        minus: "-",
      };
  return keystroke
    .split("+")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)
    .map((part) => names[part] ?? (/^f\d+$/.test(part) ? part.toUpperCase() : part.length === 1 ? part.toUpperCase() : part));
}

/** A KeyVisual tile. Both the in-row preview and the capture dialog's big
 * keycaps ride AccentKeyVisualStyle (ShortcutControl.xaml line 51 /
 * ShortcutDialogContentControl.xaml — pixel-verified on the running
 * PowerToys: enabled rows show accent-salmon caps with black glyphs; the
 * neutral grey only appears while the owning module is switched off).
 * Row: MinWidth 36, padding 8, font 14 normal, radius 4, cap height 32.
 * Dialog: padding 20,16, font 16 SemiBold, radius 8 — measured 63x48 for
 * "Alt" on the capture dialog. Conflict rows switch State to Warning:
 * caution fill, caution glyph, 1px caution border. */
function KeyVisual(props: { keys: string[]; large?: boolean; warning?: boolean }) {
  const warning = props.warning ?? false;
  const accentStyle = Boolean(props.large) && !warning;
  const fontSize = props.large ? 16 : 13;
  return (
    <View class="flex-row items-center" style={{ gap: props.large ? 8 : 4 }}>
      {props.keys.map((label) => {
        const glyph = GLYPH_KEYS[label.toLowerCase()];
        const fg = warning
          ? colors.systemCaution
          : accentStyle
            ? colors.textOnAccent
            : colors.textPrimary;
        return (
          <View
            class="items-center justify-center"
            style={{
              minWidth: props.large ? undefined : 32,
              height: props.large ? undefined : 30,
              paddingHorizontal: props.large ? 20 : 8,
              paddingVertical: props.large ? 16 : 5,
              borderRadius: props.large ? radii.overlay : radii.control,
              backgroundColor: warning
                ? colors.systemCautionBackground
                : accentStyle
                  ? accentColors().defaultFill
                  : colors.controlFill,
              borderWidth: 1,
              borderColor: warning
                ? colors.systemCaution
                : accentStyle
                  ? colors.controlStrokeOnAccent
                  : colors.controlStroke,
              borderTopColor: warning
                ? colors.systemCaution
                : accentStyle
                  ? colors.controlStrokeOnAccent
                  : colors.controlElevationTop,
              borderBottomColor: warning
                ? colors.systemCaution
                : accentStyle
                  ? colors.controlStrokeOnAccentBottom
                  : colors.controlElevationBottom,
            }}
          >
            {glyph ? (
              <View class="items-center justify-center" style={{ width: fontSize, height: fontSize }}>
                <IconImage name={glyph} size={fontSize} color={fg} />
              </View>
            ) : (
              <Text
                style={{
                  fontFamily: FLUENT_FONT,
                  fontSize,
                  lineHeight: 18,
                  fontWeight: props.large ? "600" : "normal",
                  color: fg,
                }}
              >
                {label}
              </Text>
            )}
          </View>
        );
      })}
    </View>
  );
}

/** Segoe Fluent glyph keys, mapped through KeyVisual.xaml.cs: shift E752,
 * enter E751, back E750, the arrows E0E2-E0E5, and the Windows logo path.
 * Lookup happens on the lowercase key name. */
const GLYPH_KEYS: Record<string, string> = {
  "⊞": "key-win",
  shift: "key-shift",
  enter: "key-enter",
  backspace: "key-backspace",
  "↑": "key-up",
  "↓": "key-down",
  "←": "key-left",
  "→": "key-right",
};

/** The keys the keymap can hand us: modifiers times trigger keys, matching
 * NSH's keystroke grammar. ~400 bindings, created when the dialog mounts. */
const CAPTURE_MODIFIERS = ["ctrl", "alt", "shift", "win"];
const CAPTURE_KEYS = [
  ..."abcdefghijklmnopqrstuvwxyz".split(""),
  ..."0123456789".split(""),
  ...Array.from({ length: 12 }, (_, index) => `f${index + 1}`),
  "space",
  "tab",
  "backspace",
  "delete",
  "insert",
  "home",
  "end",
  "pageup",
  "pagedown",
  "up",
  "down",
  "left",
  "right",
  "plus",
  "minus",
];

function captureKeystrokes(): string[] {
  const strokes = new Set<string>();
  for (let bits = 1; bits < 16; bits++) {
    const modifiers = CAPTURE_MODIFIERS.filter((_, index) => bits & (1 << index));
    for (const key of CAPTURE_KEYS) strokes.add(`${modifiers.join("+")}+${key}`);
  }
  return [...strokes];
}

/** PowerToys' shortcut capture dialog: title with the modifier hint, a
 * tertiary-fill capture area with big accent keycaps, reset/clear hyperlinks
 * underneath, a warning InfoBar when needed, and the save/cancel footer. */
export function HotkeyCaptureDialog(props: { hotkey: HotkeyId; label: string }) {
  const initial = settings().hotkeys[props.hotkey];
  const draft = signal(initial);
  // PowerToys ShortcutControl.xaml.cs: save is disabled only when the
  // combo is empty, a single modifier-less key, or otherwise invalid —
  // a conflict with another feature warns but never blocks saving.
  const invalid = () => validateHotkey(draft()) !== null;
  const duplicate = () => {
    const others = Object.entries(settings().hotkeys).filter(([id]) => id !== props.hotkey);
    return others.some(([, keystroke]) => keystroke === draft());
  };
  const close = () => capturingHotkey.set(null);
  // Capture every complete keystroke the keymap can see. Bindings made in a
  // component's effect are removed with the component, so the dialog alone
  // owns them for its lifetime; Escape cancels.
  effect(() => {
    // Some keystrokes are the platform's own (Ctrl+Alt+Delete and friends)
    // and make keymap.bind throw — a single throw must not poison the rest
    // of the batch, or no key would ever be captured.
    const removers: Array<() => void> = [];
    for (const keystroke of captureKeystrokes()) {
      try {
        removers.push(keymap.bind(keystroke, (event) => draft.set(event.keystroke.toLowerCase()), { when: "always" }));
      } catch {
        // Reserved by the platform — it can never become a hotkey anyway.
      }
    }
    removers.push(keymap.bind("escape", () => close(), { when: "always" }));
    return () => {
      for (const remove of removers) remove();
    };
  });
  return (
    // SmokeFillColorDefault is #4D000000 — a 30% black scrim, pixel-checked
    // on PowerToys' capture dialog over the settings window.
    <View class="flex-1 items-center justify-center" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.30)" }}>
      <View
        style={{
          // ContentDialogMaxWidth = 548 (generic.xaml:39); PowerToys'
          // capture dialog pixel-measures 545 wide.
          width: 548,
          borderRadius: radii.overlay,
          // ContentDialogBackground = SolidBackgroundFillColorQuarternary
          // (#2C2C2C) — one step above the window it dims, pixel-confirmed
          // on PowerToys' capture dialog.
          backgroundColor: colors.solidQuarternary,
          borderWidth: 1,
          borderColor: colors.cardStroke,
          paddingHorizontal: 24,
          paddingTop: 20,
          paddingBottom: 0,
          boxShadow: [{ x: 0, y: 16, blur: 48, color: "rgba(0,0,0,0.45)" }],
        }}
      >
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 20, fontWeight: "600", color: colors.textPrimary }}>{`${props.label}快捷键`}</Text>
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary, marginTop: 4 }}>快捷方式应以 Win、Ctrl、Alt 或 Shift 开头。</Text>
        {/* The capture area: SolidBackgroundFillColorTertiary over the
            dialog's base fill, OverlayCornerRadius, keys centered. */}
        <View
          class="items-center justify-center"
          style={{
            marginTop: 16,
            // ShortcutDialogContentControl.xaml row 1: MinHeight 104.
            minHeight: 104,
            borderRadius: radii.overlay,
            backgroundColor: colors.solidTertiary,
          }}
        >
          {draft() ? (
            <KeyVisual large keys={keystrokeKeys(draft())} />
          ) : (
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary }}>按下按键…</Text>
          )}
        </View>
        {/* Reset / clear subtle actions, centered with uniform 14px stroke glyphs. */}
        <View class="flex-row items-center justify-center" style={{ gap: 8, marginTop: 10 }}>
          <View
            role="button"
            accessibilityLabel="重置"
            class="flex-row items-center"
            style={{
              gap: 6,
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: radii.control,
              transitionProperty: "colors",
              transitionDuration: motionTokens.fasterDuration,
              transitionTimingFunction: motionTokens.colorEase,
            }}
            hoverStyle={{ backgroundColor: colors.subtleFillSecondary }}
            activeStyle={{ backgroundColor: colors.subtleFillTertiary }}
            onPress={() => draft.set(initial)}
          >
            <IconImage name="reset" size={14} color={colors.textSecondary} />
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary }}>重置</Text>
          </View>
          {draft() ? (
            <View
              role="button"
              accessibilityLabel="清除"
              class="flex-row items-center"
              style={{
                gap: 6,
                paddingHorizontal: 10,
                paddingVertical: 5,
                borderRadius: radii.control,
                transitionProperty: "colors",
                transitionDuration: motionTokens.fasterDuration,
                transitionTimingFunction: motionTokens.colorEase,
              }}
              hoverStyle={{ backgroundColor: colors.subtleFillSecondary }}
              activeStyle={{ backgroundColor: colors.subtleFillTertiary }}
              onPress={() => draft.set("")}
            >
              <IconImage name="dismiss" size={14} color={colors.textSecondary} />
              <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary }}>清除</Text>
            </View>
          ) : null}
        </View>
        {/* The warning InfoBar, PowerToys' CondensedInfoBarStyle: a
            Transparent fill over the caution severity background of the
            outer border — visually the solid #433519 bar. The dialog's
            instance pins BorderThickness=0 (ShortcutDialogContentControl.xaml),
            so there is no hairline around the bar, and its padding is 8
            with a 16px caution glyph. */}
        {duplicate() ? (
          <View
            class="flex-row items-center"
            style={{
              marginTop: 12,
              paddingHorizontal: 8,
              paddingVertical: 9,
              borderRadius: radii.control,
              backgroundColor: colors.systemCautionBackground,
            }}
          >
            <IconImage name="warning" size={16} color={colors.systemCaution} />
            {/* PowerToys InAppHotkeyConflictTooltipText: "This shortcut is
                already in use by another utility." — a warning, not a block. */}
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textPrimary, marginLeft: 8 }}>
              此快捷方式已被另一个功能使用，保存后只有一个会生效。
            </Text>
          </View>
        ) : null}
        {/* The ContentDialog footer: a hairline-separated band (the real
            dialog's footer sits on its own bottom strip) with two buttons
            splitting the width, negative side margins bleeding to the
            dialog's edge. */}
        <View
          class="flex-row"
          style={{
            gap: 8,
            // ContentDialogCommandSpaceMargin 0,24,0,0 — the command band
            // begins 24px below the last content row.
            marginTop: 24,
            marginHorizontal: -24,
            borderTopWidth: 1,
            borderTopColor: colors.cardStroke,
            // WinUI 2.8+ ContentDialog CommandSpace: its own band fill,
            // SolidBackgroundFillColorBase — pixel-measured #202020 over
            // the dialog's #2B2B2B on PowerToys' capture dialog.
            backgroundColor: colors.solidBase,
            borderBottomLeftRadius: radii.overlay - 1,
            borderBottomRightRadius: radii.overlay - 1,
            paddingHorizontal: 24,
            paddingVertical: 20,
          }}
        >
          <View class="flex-1">
            <FluentButton
              accent
              disabled={!draft() || invalid()}
              label="保存"
              accessibilityLabel="保存快捷键"
              onPress={() => {
                if (!draft() || invalid()) return;
                patchSettings({ hotkeys: { ...settings().hotkeys, [props.hotkey]: draft() } });
                close();
              }}
            />
          </View>
          <View class="flex-1">
            <FluentButton label="取消" accessibilityLabel="取消" onPress={() => close()} />
          </View>
        </View>
      </View>
    </View>
  );
}

// ---------- 通用 ----------

/** PowerToys' ShortcutControl: a SubtleButton showing the keystroke as small
 * accent KeyVisual tiles with a trailing edit glyph; pressing it opens the
 * capture dialog. No text field — combos are pressed, not typed. */
function ShortcutControlView(props: { hotkey: HotkeyId; label: string }) {
  const keystroke = () => settings().hotkeys[props.hotkey];
  return (
    <View
      role="button"
      accessibilityLabel={`编辑${props.label}快捷键`}
      class="flex-row items-center"
      style={{
        borderRadius: radii.control,
        paddingHorizontal: 8,
        paddingVertical: 4,
        transitionProperty: "colors",
        transitionDuration: motionTokens.colorDuration,
        transitionTimingFunction: motionTokens.colorEase,
      }}
      hoverStyle={{ backgroundColor: colors.subtleHover }}
      activeStyle={{ backgroundColor: colors.subtlePressed }}
      onPress={() => capturingHotkey.set(props.hotkey)}
    >
      {keystroke() ? (
        <KeyVisual keys={keystrokeKeys(keystroke())} warning={!!hotkeyErrors()[props.label]} />
      ) : (
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary }}>未设置</Text>
      )}
      <View class="items-center justify-center" style={{ width: 26, height: 26, marginLeft: 4 }}>
        <IconImage name="pencil" size={13} color={colors.textSecondary} />
      </View>
    </View>
  );
}

export function HotkeyCard(props: { hotkey: HotkeyId; label: string; description: string; icon?: string; first?: boolean }) {
  const conflict = () => hotkeyErrors()[props.label];
  if (isMac()) {
    return (
      <View class="w-full">
        {!props.first ? (
          <View
            style={{
              height: 0.5,
              marginLeft: props.icon ? 54 : 14,
              marginRight: 14,
              backgroundColor: colors.expanderDivider,
            }}
          />
        ) : null}
        <View style={{ paddingHorizontal: 14, paddingVertical: 11, minHeight: 52 }}>
          <View class="flex-row items-center">
            {props.icon ? (
              <View
                class="items-center justify-center"
                style={{
                  width: 28,
                  height: 28,
                  marginRight: 12,
                  borderRadius: 7,
                  borderCurve: "continuous",
                  backgroundColor: colors.subtleFillSecondary,
                  borderWidth: 0.5,
                  borderColor: colors.controlStroke,
                }}
              >
                <IconImage name={props.icon} size={15} color={colors.textPrimary} />
              </View>
            ) : null}
            <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 0, paddingRight: 16 }}>
              <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13.5, color: colors.textPrimary, lineHeight: 19 }}>{props.label}</Text>
              <Text style={{ fontFamily: FLUENT_FONT, fontSize: 11.5, color: colors.textSecondary, marginTop: 2, lineHeight: 16 }}>{props.description}</Text>
            </View>
            <ShortcutControlView hotkey={props.hotkey} label={props.label} />
          </View>
          {conflict() ? (
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.systemCaution, marginTop: 6 }}>
              {`“${conflict()}”注册失败：被其他应用占用，请换一个组合`}
            </Text>
          ) : null}
        </View>
      </View>
    );
  }
  return (
    <FluentCard>
      <View style={{ paddingHorizontal: 16, paddingVertical: 14, minHeight: 66 }}>
        <View class="flex-row items-center">
          {props.icon ? (
            <View class="items-center justify-center" style={{ width: 20, height: 20, marginRight: 16 }}>
              <IconImage name={props.icon} size={20} color={colors.textPrimary} />
            </View>
          ) : null}
          <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 0, paddingRight: 16 }}>
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 14, color: colors.textPrimary, lineHeight: 20 }}>{props.label}</Text>
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary, marginTop: 2, lineHeight: 16 }}>{props.description}</Text>
          </View>
          <ShortcutControlView hotkey={props.hotkey} label={props.label} />
        </View>
        {conflict() ? (
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.systemCaution, marginTop: 6 }}>
            {`“${conflict()}”注册失败：被其他应用占用，请换一个组合`}
          </Text>
        ) : null}
      </View>
    </FluentCard>
  );
}
