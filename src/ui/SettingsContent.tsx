// The settings window as a WinUI settings app: NavigationView-style left
// pane, page headers, SettingsCard rows with Fluent controls. Layout metrics
// and the hotkey capture flow follow PowerToys Settings — the open-source
// reference implementation of WinUI 3 — with values measured pixel by pixel
// on the running app and lifted from its XAML sources.
import { Animated, Easing, Picker, Scroll, Text, View, keymap, signal, type Signal } from "nsh";
import { createAnimatedValue, createMotion, effect } from "nsh";
import { LANGUAGES, languageName } from "../languages";
import { useDropdownKeys } from "./DropdownWindow";
import { fetchModelList, inferCapabilities, type ModelInfo } from "../providers/ai";
import { CHANNEL_CATALOG, pluginSchemaOf, schemaOf } from "../providers/catalog";
import { installPluginSource, pluginScan, uninstallPlugin } from "../plugins/runtime";
import { addProviderInstance, moveProvider, moveProviderTo, patchProvider, patchProviderField, patchSettings, removeProvider, setProviderEnabled, settings, type ProviderInstance } from "../settings";
import { capturingHotkey, hotkeyErrors } from "../state";
import { ExpanderChevron, FLUENT_FONT, FluentButton, FluentCard, FluentTextBox, FluentToggle, IconImage, WinUISelect, accentColors, colors, motionTokens, radii } from "./common";
import { icon } from "./icons";
import { ProviderIcon, invalidateProviderIcon, pickIconFile } from "./providerIcons";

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

/** A WinUI TextBox, shared with the translation panel. */
function TextBox(props: {
  value: () => string;
  onChange: (value: string) => void;
  placeholder?: string;
  masked?: boolean;
  width?: number;
  invalid?: boolean;
  multiline?: boolean;
  height?: number;
}) {
  return (
    <FluentTextBox
      width={props.width ?? 220}
      value={props.value}
      placeholder={props.placeholder}
      masked={props.masked}
      invalid={props.invalid}
      multiline={props.multiline}
      height={props.height}
      onChange={props.onChange}
    />
  );
}

function LanguageMenu(props: { value: () => string; onSelect: (tag: string) => void }) {
  return (
    <WinUISelect
      items={LANGUAGES.map((language) => ({ value: language.tag, title: `${language.zh}  ${language.en}` }))}
      value={props.value}
      onChange={props.onSelect}
      minWidth={240}
      popupWidth={260}
      maxPopupHeight={328}
      accessibilityLabel="选择语言"
      triggerValue={() => languageName(props.value())}
    />
  );
}

/** PowerToys' SettingsGroup idiom (SettingsCardSpacing = 2 in its App.xaml):
 * every row is its own card — OverlayCornerRadius 8, CardBackgroundFillColor
 * Default over the CardStrokeColorDefault hairline — with a 2px gap to the
 * next. Measured on the running app: the gap scans 2px dark between rows. */
function SettingsGroup(props: { children?: any }) {
  return <View style={{ gap: 2 }}>{props.children}</View>;
}

/** One row = one card — PowerToys' SettingsCard content model: a 20px glyph,
 * then title plus caption description at the left, the control at the right.
 * Measured on the running app: left padding 16, a 4px gap glyph→text. */
function SettingsCardRow(props: { title: string; description?: string; icon?: string; children?: any; last?: boolean }) {
  return (
    <FluentCard>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 16,
          paddingVertical: 16,
          // Toolkit SettingsCard: padding 16 all around, MinHeight 68.
          minHeight: props.description ? 68 : 48,
        }}
      >
        {props.icon ? (
          <View class="items-center justify-center" style={{ width: 20, height: 20, marginRight: 20 }}>
            <IconImage name={props.icon} size={20} color={colors.textPrimary} />
          </View>
        ) : null}
        <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 0, paddingRight: 16 }}>
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 14, color: colors.textPrimary }}>{props.title}</Text>
          {props.description ? (
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary, marginTop: 2, lineHeight: 16 }}>{props.description}</Text>
          ) : null}
        </View>
        {props.children}
      </View>
    </FluentCard>
  );
}

/** A toggle row inside a group. */
function ToggleCard(props: { title: string; description?: string; icon?: string; value: () => boolean; onChange: (value: boolean) => void; last?: boolean }) {
  return (
    <SettingsCardRow last={props.last} title={props.title} description={props.description} icon={props.icon}>
      <FluentToggle label={props.title} value={props.value} onChange={props.onChange} />
    </SettingsCardRow>
  );
}

function GroupLabel(props: { text: string }) {
  return (
    // PowerToys SettingsGroup.xaml: the header TextBlock carries Margin
    // 1,32,0,0 in the template — pixel-measured on the running app, the gap
    // between a card's bottom edge and the next header's ink top is ~40px,
    // consistent with margin 32 plus the BodyStrong line box's leading.
    <Text style={{ fontFamily: FLUENT_FONT, fontSize: 14, fontWeight: "600", color: colors.textPrimary, marginTop: 32, marginBottom: 8, marginLeft: 1 }}>
      {props.text}
    </Text>
  );
}

// ---------- Hotkey capture, the PowerToys ShortcutControl way ----------

type HotkeyId = "selection" | "input" | "screenshot";

// Which hotkey the capture dialog is open for lives in state.ts — the
// global-shortcut effect watches it to suspend hotkeys during capture.

/** A keystroke like "ctrl+alt+c" broken into display keys, PowerToys'
 * KeyVisual semantics: modifiers as text, the trigger uppercased, the
 * Windows key as its glyph. */
export function keystrokeKeys(keystroke: string): string[] {
  const names: Record<string, string> = {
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
  const fontSize = props.large ? 16 : 14;
  return (
    <View class="flex-row items-center" style={{ gap: props.large ? 8 : 4 }}>
      {props.keys.map((label) => {
        // Glyph keys per KeyVisual.xaml.cs Update(): win, shift, enter,
        // backspace and the arrows render their Segoe Fluent shape, sized
        // to the presenter's font-size box like the real Viewbox.
        const glyph = GLYPH_KEYS[label.toLowerCase()];
        return (
          <View
            class="items-center justify-center"
            style={{
              minWidth: props.large ? undefined : 36,
              height: props.large ? undefined : 32,
              paddingHorizontal: props.large ? 20 : 8,
              paddingVertical: props.large ? 16 : 8,
              borderRadius: props.large ? radii.overlay : radii.control,
              backgroundColor: warning ? colors.systemCautionBackground : accentColors().defaultFill,
              borderWidth: 1,
              borderColor: warning ? colors.systemCaution : colors.controlStrokeOnAccent,
              borderBottomColor: warning ? colors.systemCaution : colors.controlStrokeOnAccentBottom,
            }}
          >
            {glyph ? (
              <View class="items-center justify-center" style={{ width: fontSize, height: fontSize }}>
                <IconImage name={glyph} size={fontSize} color={warning ? colors.systemCaution : colors.textOnAccent} />
              </View>
            ) : (
              <Text
                style={{
                  fontFamily: FLUENT_FONT,
                  fontSize,
                  lineHeight: 18,
                  fontWeight: props.large ? "600" : "normal",
                  color: warning ? colors.systemCaution : colors.textOnAccent,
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
function HotkeyCaptureDialog(props: { hotkey: HotkeyId; label: string }) {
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
        {/* Reset / clear hyperlinks, centered, PowerToys' glyph+text rows. */}
        <View class="flex-row items-center justify-center" style={{ gap: 12, marginTop: 10 }}>
          <View role="button" accessibilityLabel="重置" class="flex-row items-center" style={{ gap: 4 }} onPress={() => draft.set(initial)}>
            <IconImage name="refresh-ccw" size={10} color={colors.textSecondary} />
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary }}>重置</Text>
          </View>
          {draft() ? (
            <View role="button" accessibilityLabel="清除" class="flex-row items-center" style={{ gap: 4 }} onPress={() => draft.set("")}>
              <IconImage name="close" size={12} color={colors.textSecondary} />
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
      <View style={{ marginLeft: 8, marginRight: 2 }}>
        {/* ShortcutControl.xaml EditIcon: 12px glyph in TextFillSecondary. */}
        <IconImage name="pencil" size={12} color={colors.textSecondary} />
      </View>
    </View>
  );
}

function HotkeyCard(props: { hotkey: HotkeyId; label: string; description: string; icon?: string; last?: boolean }) {
  const conflict = () => hotkeyErrors()[props.label];
  return (
    <FluentCard>
      <View style={{ paddingHorizontal: 16, paddingVertical: 16, minHeight: 68 }}>
        <View class="flex-row items-center">
          {props.icon ? (
            <View class="items-center justify-center" style={{ width: 20, height: 20, marginRight: 20 }}>
              <IconImage name={props.icon} size={20} color={colors.textPrimary} />
            </View>
          ) : null}
          <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 0, paddingRight: 16 }}>
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 14, color: colors.textPrimary }}>{props.label}</Text>
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary, marginTop: 2 }}>{props.description}</Text>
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

function GeneralPage() {
  return (
    <View style={{ paddingBottom: 24 }}>
      <GroupLabel text="翻译语言" />
      <SettingsGroup>
        <SettingsCardRow icon="globe" title="我的语言" description="其他语言的文字翻译成它">
          <LanguageMenu value={() => settings().ownLanguage} onSelect={(tag) => patchSettings({ ownLanguage: tag })} />
        </SettingsCardRow>
        <SettingsCardRow last icon="globe" title="外语" description="我的语言的文字翻译成它">
          <LanguageMenu value={() => settings().foreignLanguage} onSelect={(tag) => patchSettings({ foreignLanguage: tag })} />
        </SettingsCardRow>
      </SettingsGroup>
      <GroupLabel text="快捷键" />
      <SettingsGroup>
        <HotkeyCard hotkey="selection" icon="keyboard" label="划词翻译" description="选中文字后按下，弹出跟随光标的翻译窗" />
        <HotkeyCard hotkey="input" icon="keyboard" label="输入翻译" description="呼出主窗口输入文本" />
        <HotkeyCard last hotkey="screenshot" icon="camera" label="截图翻译" description="冻结屏幕拖选区域，OCR 后翻译" />
      </SettingsGroup>
      <GroupLabel text="截图识别" />
      <SettingsGroup>
        <ToggleCard
          last
          icon="scan-line"
          title="保留换行"
          description="OCR 结果按行排列；关闭后连成一段"
          value={() => settings().ocrLineBreaks}
          onChange={(value) => patchSettings({ ocrLineBreaks: value })}
        />
      </SettingsGroup>
      <GroupLabel text="行为" />
      <SettingsGroup>
        <ToggleCard
          icon="power"
          title="开机自动启动"
          description="登录 Windows 后在后台待命"
          value={() => settings().launchAtLogin}
          onChange={(value) => patchSettings({ launchAtLogin: value })}
        />
        <ToggleCard
          last
          icon="zap"
          title="输入时实时翻译"
          value={() => settings().incremental}
          onChange={(value) => patchSettings({ incremental: value })}
        />
      </SettingsGroup>
    </View>
  );
}

// ---------- 渠道 ----------

// The expander row divider, pixel-measured on the real PowerToys settings:
// every hairline — the one under the header and the ones between rows alike —
// is the single CardStroke composite at black alpha ~0.32 over the content
// fill. XAML's literal #19000000 renders nearly invisible in a straight
// alpha composite because the real control solidifies its transparent
// strokes over the opaque window surface.
const EXPANDER_DIVIDER = "rgba(0,0,0,0.32)";

function fieldRow(label: string, value: () => string, onChange: (value: string) => void, placeholder?: string, masked?: boolean, multiline?: boolean) {
  return (
    // Toolkit SettingsExpanderItemPadding 58,8,44,8 with MinHeight 52; the
    // hairline divides the rows.
    <View
      class="flex-row items-center justify-between"
      style={{ paddingLeft: 58, paddingRight: 44, paddingVertical: 8, minHeight: 52, borderTopWidth: 1, borderTopColor: EXPANDER_DIVIDER }}
    >
      <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary, marginRight: 12 }}>{label}</Text>
      <TextBox width={230} masked={masked} multiline={multiline} height={multiline ? 56 : undefined} placeholder={placeholder} value={value} onChange={onChange} />
    </View>
  );
}

function captionRow(label: string, caption: () => string) {
  return (
    <View
      class="flex-row items-center justify-between"
      style={{ paddingLeft: 58, paddingRight: 44, paddingVertical: 8, minHeight: 44, borderTopWidth: 1, borderTopColor: EXPANDER_DIVIDER }}
    >
      <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary, marginRight: 12 }}>{label}</Text>
      <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary }}>{caption()}</Text>
    </View>
  );
}

const AI_FORMAT_NAMES: Record<string, string> = { openai: "OpenAI", anthropic: "Anthropic", google: "Google AI" };

/** One channel instance as a SettingsExpander: the header carries the brand
 * icon, the display name with its configuration caption, the comparison and
 * fallback-chain toggles and the chevron; the body is the channel's
 * declarative field list plus the AI-only tuning rows, the icon management
 * rows, the chain ordering row and the delete action. Traditional and AI
 * channels share everything — what differs is only which rows the schema
 * declares. */
function ProviderExpander(props: { item: () => ProviderInstance; armDrag?: (e: any) => void; isPressSuppressed?: () => boolean; startOpen?: boolean }) {
  // startOpen: the removal ghost renders the row exactly as the user left
  // it — expanded — without playing the expand animation. clipH -1 means
  // "unrestricted", the same resting state an opened row settles into.
  const expanded = signal(Boolean(props.startOpen));
  const headerHovered = signal(false);
  const headerPressed = signal(false);
  // Two-tap confirmation for plugin uninstall: the first press arms the
  // button for three seconds, the second executes. A confirmation dialog
  // for a destructive-but-rare action would be heavier than the action.
  const confirmingUninstall = signal(false);
  const item = props.item;
  // The kind and its schema are immutable for the instance's lifetime:
  // nothing in the app re-kinds an instance, and reading them through
  // item() inside JSX child expressions makes those expressions REACTIVE —
  // every keystroke into a settings field writes settings, re-evaluates
  // the expression, and nsh replaces the whole subtree it produced. That
  // is the focus-loss mechanism: the TextBox's native input is destroyed
  // and rebuilt on every character. Read once, outside any reactive scope,
  // and the field rows become write-once elements whose only reactive
  // parts are the value bindings inside them.
  const kind = item().kind;
  const schema = schemaOf(kind);
  const isPlugin = Boolean(pluginSchemaOf(kind));
  const displayName = () => item().name || schema?.kindName || item().kind;

  // AI model listing, fetched on demand into this row's own signals — the
  // keyed row lives as long as the instance does, so the list survives
  // configuration patches.
  const models = signal<ModelInfo[]>([]);
  const fetchState = signal<"idle" | "loading" | "done" | "error">("idle");
  const fetchError = signal("");
  const loadModels = async () => {
    fetchState.set("loading");
    fetchError.set("");
    try {
      const list = await fetchModelList(item());
      models.set(list);
      fetchState.set("done");
      if (list.length === 0) {
        fetchState.set("error");
        fetchError.set("接口返回空列表");
      }
    } catch (cause) {
      fetchState.set("error");
      fetchError.set(cause instanceof Error ? cause.message.slice(0, 90) : String(cause));
    }
  };

  const capabilityText = () => {
    if (schema?.type !== "ai") return "";
    const model = (item().fields.model ?? "").trim();
    if (!model) return "";
    const known = models().find((entry) => entry.id === model) ?? inferCapabilities(model);
    const parts: string[] = [];
    if (known.contextTokens) parts.push(`上下文 ${Math.round(known.contextTokens / 1024)}K tokens`);
    if (known.inputModalities.includes("image")) parts.push("支持图像输入");
    if (known.reasoning === true) parts.push("推理模型");
    else if (known.reasoning === "optional") parts.push("可调推理");
    return parts.join(" · ");
  };

  // The expand/collapse animation, reverse-engineered frame by frame from
  // muxc's Expander.xaml visual states (ExpandDown / CollapseDown):
  //
  // - the header never moves;
  // - EXPAND makes room instantly — the rows below jump, they do not glide
  //   (XAML's content row is a stretch star-row whose height changes in the
  //   same frame the ToggleButton flips) — while the content slides DOWN
  //   from -ContentHeight to 0 over 333ms on KeySpline "0,0 0,1"
  //   (fast-out-slow-in), revealed by a composition InsetClip so the top
  //   edge of the content uncovers line by line;
  // - COLLAPSE slides the content DOWN AND OUT over the first 167ms on
  //   KeySpline "1,1 0,1" (the fast-in-ish collapse spline), holds it
  //   hidden for the remaining 33ms, and collapses the row at 200ms — the
  //   rows below jump up exactly when the content is already gone;
  // - interrupting mid-flight restarts the transition from the position
  //   the slide had reached, which is what the first keyframe's current
  //   value reproduces.
  //
  // NSH has no percentage keyframes, so the slide needs the pixel height:
  // the content stays mounted inside a zero-height clip and reports its
  // natural height through onLayout.
  const slideY = createAnimatedValue(0);
  const clipH = signal(props.startOpen ? -1 : 0);
  let contentH = 0;
  let generation = 0;
  const fastOutSlowIn = Easing.bezier(0, 0, 0, 1);
  const collapseSpline = Easing.bezier(1, 1, 0, 1);

  const expand = () => {
    generation += 1;
    slideY.set(-contentH);
    clipH.set(-1);
    expanded.set(true);
    setTimeout(() => {
      slideY.timing(0, { duration: 333, easing: fastOutSlowIn });
    }, 0);
  };
  const collapse = () => {
    generation += 1;
    const ticket = generation;
    clipH.set(contentH);
    setTimeout(() => {
      slideY.timing(contentH, { duration: 167, easing: collapseSpline });
    }, 0);
    expanded.set(false);
    setTimeout(() => {
      if (ticket !== generation) return;
      clipH.set(0);
      slideY.set(0);
    }, 200);
  };
  const toggleExpanded = () => {
    if (expanded()) {
      collapse();
    } else {
      expand();
    }
  };

  const iconWebsite = () => {
    const branded = schema?.website;
    if (schema?.type !== "ai") return branded;
    // Custom AI endpoints have no brand page: when the endpoint belongs to
    // the format's own vendor (api.openai.com under openai.com), the brand
    // mark applies; a third-party gateway tries its own host's favicon —
    // public gateways often serve one — and anything else falls through
    // to the letter tile.
    const endpoint = (item().fields.endpoint ?? "").trim();
    if (!endpoint || /^(https?:\/\/)?(127\.|localhost|192\.168\.|10\.|172\.)/.test(endpoint)) return branded;
    try {
      const host = new URL(endpoint).hostname;
      if (branded) {
        const brandHost = new URL(branded).hostname.replace(/^www\./, "");
        if (host === brandHost || host.endsWith(`.${brandHost}`)) return branded;
      }
      return `${new URL(endpoint).protocol}//${host}`;
    } catch {
      return branded;
    }
  };

  const caption = () => {
    if (schema?.type === "ai") {
      const model = (item().fields.model ?? "").trim();
      return model ? `${model} · ${AI_FORMAT_NAMES[item().format ?? "openai"] ?? item().format} 格式` : "未设置模型";
    }
    return schema?.hint ?? "";
  };

  const orderIndex = () => settings().providers.findIndex((entry) => entry.id === item().id);

  const pickUpload = async () => {
    const dataUri = await pickIconFile();
    if (dataUri) patchProvider(item().id, { icon: dataUri });
  };
  const refetchIcon = async () => {
    const website = iconWebsite();
    if (!website) return;
    await invalidateProviderIcon(website);
    // Clearing and restoring the explicit field re-runs the icon effect.
    const currentIcon = item().icon;
    patchProvider(item().id, { icon: "" });
    setTimeout(() => patchProvider(item().id, { icon: currentIcon ?? "" }), 30);
  };

  return (
    <View
      style={{
        width: "100%",
        borderWidth: 1,
        borderColor: colors.cardStroke,
        backgroundColor: colors.cardFill,
        borderRadius: radii.control,
        overflow: "hidden",
      }}
    >
      {/* The header row: toolkit SettingsExpanderHeaderPadding 16,16,4,16,
          MinHeight 68 (SettingsCardMinHeight). */}
      <View
        role="button"
        accessibilityLabel={`${displayName()}设置`}
        accessibilityState={{ expanded: expanded() }}
        class="flex-row items-center"
        style={{
          paddingLeft: 16,
          paddingRight: 4,
          paddingVertical: 16,
          minHeight: 68,
          transitionProperty: "colors",
          transitionDuration: motionTokens.colorDuration,
          transitionTimingFunction: motionTokens.colorEase,
        }}
        hoverStyle={{ backgroundColor: colors.subtleHover }}
        activeStyle={{ backgroundColor: colors.subtlePressed }}
        onMouseEnter={() => headerHovered.set(true)}
        onMouseLeave={() => {
          headerHovered.set(false);
          headerPressed.set(false);
        }}
        onPressDown={(e: any) => {
          headerPressed.set(true);
          props.armDrag?.(e);
        }}
        onPressUp={() => headerPressed.set(false)}
        onPress={() => {
          if (props.isPressSuppressed?.()) return;
          toggleExpanded();
        }}
      >
        <View style={{ marginRight: 16 }}>
          <ProviderIcon size={20} explicit={() => item().icon} website={iconWebsite()} name={() => displayName()} />
        </View>
        <View class="flex-1">
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 14, color: colors.textPrimary }}>{displayName()}</Text>
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary, marginTop: 2 }}>{caption()}</Text>
        </View>
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary, marginRight: 6 }}>启用</Text>
        <FluentToggle bare label="启用" value={() => item().enabled} onChange={(value) => setProviderEnabled(item().id, value)} />
        {/* XAML ExpandCollapseChevronBorder: a 32x32 box whose Margin is
            0,0,8,0 — the chip's right edge sits 8+4=12px in from the card
            edge because the header padding right is only 4. */}
        <View style={{ marginLeft: 20, marginRight: 8 }}>
          <ExpanderChevron up={() => expanded()} hovered={() => headerHovered()} pressed={() => headerPressed()} />
        </View>
      </View>
      {/* ExpanderContentClip: the composition InsetClip of the XAML template. */}
      <View
        style={{
          height: clipH() < 0 ? undefined : clipH() === 0 ? 0 : clipH(),
          overflow: "hidden",
        }}
      >
        <View
          onLayout={(event: any) => {
            const height = event?.bounds?.size?.height;
            if (height) contentH = height;
          }}
          style={{
            backgroundColor: colors.cardFillSecondary,
            transform: [{ translateY: slideY }],
          }}
        >
          {schema?.type === "ai" && schema?.deletable
            ? fieldRow("名称", () => item().name, (value) => patchProvider(item().id, { name: value }), schema?.kindName)
            : null}
          {(schema?.fields ?? [])
            .filter((field) => field.key !== "model")
            .map((field) => fieldRow(field.label, () => item().fields[field.key] ?? "", (value) => patchProviderField(item().id, field.key, value), field.placeholder, field.masked))}
          {schema?.type === "ai"
            ? fieldRow("模型", () => item().fields.model ?? "", (value) => patchProviderField(item().id, "model", value), schema?.fields.find((field) => field.key === "model")?.placeholder)
            : null}
          {schema?.type === "ai" ? (
            <View
              class="flex-row items-center justify-between"
              style={{ paddingLeft: 58, paddingRight: 44, paddingVertical: 8, minHeight: 52, borderTopWidth: 1, borderTopColor: EXPANDER_DIVIDER }}
            >
              <View class="flex-1" style={{ marginRight: 12 }}>
                <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary }}>模型列表</Text>
                {fetchState() === "error" ? (
                  <Text style={{ fontFamily: FLUENT_FONT, fontSize: 11, color: colors.systemError, marginTop: 2 }}>{fetchError()}</Text>
                ) : fetchState() === "done" ? (
                  <Text style={{ fontFamily: FLUENT_FONT, fontSize: 11, color: colors.textSecondary, marginTop: 2 }}>{`${models().length} 个模型`}</Text>
                ) : null}
              </View>
              <FluentButton small disabled={fetchState() === "loading"} label={fetchState() === "loading" ? "获取中…" : "获取模型列表"} accessibilityLabel="获取模型列表" onPress={() => void loadModels()} />
            </View>
          ) : null}
          <If when={schema?.type === "ai" && models().length > 0}>
            <View
              class="flex-row items-center justify-between"
              style={{ paddingLeft: 58, paddingRight: 44, paddingVertical: 8, minHeight: 52, borderTopWidth: 1, borderTopColor: EXPANDER_DIVIDER }}
            >
              <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary, marginRight: 12 }}>选择模型</Text>
              <WinUISelect
                minWidth={230}
                popupWidth={280}
                maxPopupHeight={320}
                accessibilityLabel="选择模型"
                items={models().map((entry) => ({ value: entry.id, title: entry.name === entry.id ? entry.id : `${entry.name}（${entry.id}）` }))}
                value={() => item().fields.model ?? ""}
                onChange={(value) => patchProviderField(item().id, "model", value)}
              />
            </View>
          </If>
          <If when={Boolean(capabilityText())}>{captionRow("模型能力", capabilityText)}</If>
          {schema?.type === "ai"
            ? captionRow("接口格式", () => AI_FORMAT_NAMES[item().format ?? "openai"] ?? (item().format ?? "openai"))
            : null}
          {schema?.type === "ai"
            ? fieldRow("温度", () => String(item().temperature ?? 0.3), (value) => {
                const parsed = parseFloat(value);
                if (!Number.isNaN(parsed)) patchProvider(item().id, { temperature: Math.max(0, Math.min(2, parsed)) });
              }, "0.3")
            : null}
          {schema?.type === "ai" ? (
            <View
              class="flex-row items-center justify-between"
              style={{ paddingLeft: 58, paddingRight: 44, paddingVertical: 8, minHeight: 52, borderTopWidth: 1, borderTopColor: EXPANDER_DIVIDER }}
            >
              <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary }}>流式输出</Text>
              <FluentToggle label="流式输出" value={() => item().stream !== false} onChange={(value) => patchProvider(item().id, { stream: value })} />
            </View>
          ) : null}
          {schema?.type === "ai"
            ? fieldRow("附加系统提示", () => item().systemPrompt ?? "", (value) => patchProvider(item().id, { systemPrompt: value }), "追加在默认翻译要求之后", false, true)
            : null}
          {schema?.type === "ai"
            ? fieldRow("提示词模板", () => item().promptTemplate ?? "", (value) => patchProvider(item().id, { promptTemplate: value }), "留空使用默认；可用 {text} {targetName} {target} {source}", false, true)
            : null}
          {/* The icon rows: preview with the refresh/upload actions, then
              the online-link override field. */}
          <View
            class="flex-row items-center justify-between"
            style={{ paddingLeft: 58, paddingRight: 44, paddingVertical: 8, minHeight: 52, borderTopWidth: 1, borderTopColor: EXPANDER_DIVIDER }}
          >
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary, marginRight: 12 }}>图标</Text>
            <View class="flex-row items-center" style={{ gap: 8 }}>
              <ProviderIcon size={20} explicit={() => item().icon} website={iconWebsite()} name={() => displayName()} />
              <FluentButton small label="重新获取" accessibilityLabel="重新获取图标" onPress={() => void refetchIcon()} />
              <FluentButton small label="上传" accessibilityLabel="上传图标" onPress={() => void pickUpload()} />
            </View>
          </View>
          {fieldRow("图标链接", () => item().icon ?? "", (value) => patchProvider(item().id, { icon: value }), "图片直链或官网地址，留空自动获取")}
          {/* Ordering inside the fallback chain; the row reads as disabled
              context when the instance is not in the chain. */}
          <View
            class="flex-row items-center justify-between"
            style={{ paddingLeft: 58, paddingRight: 44, paddingVertical: 8, minHeight: 52, borderTopWidth: 1, borderTopColor: EXPANDER_DIVIDER }}
          >
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary, marginRight: 12 }}>顺序</Text>
            <View class="flex-row items-center" style={{ gap: 8 }}>
              <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary }}>
                {`第 ${orderIndex() + 1} 位`}
              </Text>
              <FluentButton small disabled={orderIndex() <= 0} label="上移" accessibilityLabel="上移" onPress={() => moveProvider(item().id, -1)} />
              <FluentButton small disabled={orderIndex() >= settings().providers.length - 1} label="下移" accessibilityLabel="下移" onPress={() => moveProvider(item().id, 1)} />
            </View>
          </View>
          {schema?.deletable ? (
            <View class="flex-row items-center justify-end" style={{ paddingLeft: 58, paddingRight: 44, paddingVertical: 8, borderTopWidth: 1, borderTopColor: EXPANDER_DIVIDER }}>
              <FluentButton small label="删除此渠道" accessibilityLabel="删除此渠道" onPress={() => {
                beginChannelRemoval(item().id);
              }} />
            </View>
          ) : null}
          {isPlugin ? (
            <View
              class="flex-row items-center justify-between"
              style={{ paddingLeft: 58, paddingRight: 44, paddingVertical: 8, minHeight: 52, borderTopWidth: 1, borderTopColor: EXPANDER_DIVIDER }}
            >
              <View class="flex-1" style={{ marginRight: 12 }}>
                <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary }}>卸载插件</Text>
                <Text style={{ fontFamily: FLUENT_FONT, fontSize: 11, color: colors.textSecondary, marginTop: 2 }}>删除插件文件与渠道实例，不可恢复</Text>
              </View>
              <FluentButton
                small
                label={confirmingUninstall() ? "确认卸载？" : "卸载插件"}
                accessibilityLabel="卸载插件"
                onPress={() => {
                  if (confirmingUninstall()) {
                    beginChannelRemoval(item().id);
                    void uninstallPlugin(item().kind);
                  } else {
                    confirmingUninstall.set(true);
                    setTimeout(() => confirmingUninstall.set(false), 3000);
                  }
                }}
              />
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}

/** One kind row of the picker: brand icon, name and hint, with the subtle
 * hover ramp of a XAML list item. Singleton kinds grey out while one
 * instance exists — a second Google would answer the same query twice. */
function ChannelKindRow(props: { kind: string; onPick: () => void }) {
  const schema = schemaOf(props.kind);
  if (!schema) return <View />;
  const singletonExists = () => schema.type !== "ai" && settings().providers.some((instance) => instance.kind === props.kind);
  const disabled = singletonExists();
  return (
    <View
      role="button"
      accessibilityLabel={`添加${schema.kindName}`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => {
        if (singletonExists()) return;
        props.onPick();
      }}
      class="flex-row items-center"
      style={{
        minHeight: 60,
        paddingLeft: 16,
        paddingRight: 16,
        borderRadius: radii.control,
        opacity: disabled ? 0.42 : 1,
      }}
      hoverStyle={disabled ? undefined : { backgroundColor: colors.subtleFillSecondary }}
      activeStyle={disabled ? undefined : { backgroundColor: colors.subtleFillTertiary }}
    >
      {/* The provider brand inside the same circular tile the type rows
          carry, so both views of the dialog read as one control. */}
      <View
        class="items-center justify-center"
        style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.cardFill, borderWidth: 1, borderColor: colors.cardStroke }}
      >
        <ProviderIcon size={24} website={schema.website} name={() => schema.kindName} />
      </View>
      <View style={{ marginLeft: 14, flexShrink: 1, flexGrow: 1 }}>
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 14, fontWeight: "600", color: colors.textPrimary, lineHeight: 20 }}>{schema.kindName}</Text>
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary, lineHeight: 16, marginTop: 2 }}>{schema.hint}</Text>
      </View>
      {disabled ? (
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textTertiary }}>已添加</Text>
      ) : (
        <IconImage name="chevron-right" size={12} color={colors.textTertiary} />
      )}
    </View>
  );
}

/** Whether the add-channel picker is up — module scope because the dialog
 * renders at the window root (like the hotkey capture overlay), not inside
 * the channels page's scroll column where it was born. */
const addChannelOpen = signal(false);

/** One kind row of the picker's dialog. Choosing adds an instance with its
 * endpoint placeholder and field defaults pre-filled, then closes. */
function pickChannelKind(kind: string) {
  const schema = schemaOf(kind);
  const fields: Record<string, string> = {};
  for (const field of schema?.fields ?? []) {
    if (field.default) fields[field.key] = field.default;
    else if (field.key === "endpoint" && field.placeholder) fields.endpoint = field.placeholder;
  }
  addProviderInstance(kind, schema?.kindName ?? kind, fields);
  addChannelOpen.set(false);
}

/** Reads a plugin package with the native picker: a .js (optionally
 * .ygtplugin.js) source file, small by construction — hooks and a manifest
 * never weigh more than a few kilobytes. */
async function pickPluginSource(): Promise<string | null | undefined> {
  try {
    const picked = await Picker.pickFiles({
      multiple: false,
      filters: [{ name: "翻译插件包", extensions: ["js"] }],
      maxSize: 512 * 1024,
    });
    const first = picked?.[0];
    if (!first?.file) return null;
    const bytes = new Uint8Array(await first.file.arrayBuffer());
    return new TextDecoder("utf-8").decode(bytes);
  } catch {
    return null;
  }
}

/** The add-channel dialog: a WinUI ContentDialog in shape and motion. It
 * offers exactly the two things a user can add — an AI channel configured
 * by hand, or a plugin package installed from disk. The built-in
 * traditional channels ship with the app and are always present; listing
 * them here only answered a question nobody asked. The AI choice drills
 * into the three wire formats; the plugin choice opens the file picker
 * directly and reports validation failures inline.
 *
 * The motion is XAML's DialogShowingStates, measured in muxc generic.xaml:
 *
 *   showing   scale 1.05→1.0 over 500ms on KeySpline (0.1,0.9)(0.2,1.0),
 *             opacity 0→1 linearly over 167ms
 *   hiding    scale 1.0→1.05 over the same 500ms spline,
 *             opacity 1→0 linearly over 83ms
 *
 * The smoke layer is SmokeFillColorDefault, 30% black. */
function AddChannelDialogContent() {
  const cardScale = createAnimatedValue(1.05);
  const cardOpacity = createAnimatedValue(0);
  const closing = signal(false);
  // "choose" — the two type rows; "ai" — the three wire formats.
  const view = signal<"choose" | "ai">("choose");
  /* Drill-in navigation animates with XAML's SlideNavigationTransitionInfo —
     the exact transition PowerToys drives (ShellPage.xaml.cs,
     LaunchPage.xaml.cs), decoded from muxc ThemeTransitions.cpp
     SlideNavigationTransitionInfo::CreateStoryboards. It is a RELAY, not a
     crossfade, and the pages never share the screen:

       outgoing  translateX 0 → ∓150 over 150ms on the accelerate spline
                 (0.7,0)-(1.0,0.5), then it is simply GONE — its opacity is
                 a discrete snap at 150ms, there is no fade-out at all
       incoming  holds invisible at ±200 for those same 150ms, snaps to
                 full opacity the instant the outgoing vanishes, and only
                 THEN slides home over 300ms on the decelerate spline
                 (0.1,0.9)(0.2,1.0) — the dialog card never shows two pages

     "FromRight" forward: the fresh page enters from the right while the
     old one exits left; going back mirrors every sign. Hit-testing is not
     removed on the animating pages the way XAML does — the outgoing page
     is moving and gone within 150ms, so a pointer race cannot land. */
  const inTx = createAnimatedValue(0);
  const inOp = createAnimatedValue(1);
  const outTx = createAnimatedValue(0);
  const exiting = signal<"choose" | "ai" | null>(null);
  // The engagement-gap guard: a keyframe animation can only begin on an
  // engine tick, so the composite the view switch lands in still carries
  // the pre-animation resting values — the incoming page flashing opaque
  // over the outgoing for exactly one frame. The base style therefore
  // mirrors the animation's frame-one state while a navigation is in
  // flight (invisible, parked at the entrance offset); once the relay
  // pause is over the guard lifts back to the resting values, which the
  // animation is already driving past.
  const inFlight = signal(false);
  const inStartSig = signal(0);
  const navigate = (next: "choose" | "ai") => {
    if (next === view() || exiting() != null) return;
    const forward = next === "ai";
    const outEnd = forward ? -150 : 150;
    const inStart = forward ? 200 : -200;
    // Keyframe animations engage one composite after they are started —
    // the same composite the view switch lands in when everything is
    // queued in this one synchronous tick, animations FIRST. Their
    // offset-0 keyframes are the true start state, so the incoming page
    // composites invisible-and-offset on its very first frame and the
    // outgoing page never overlaps it. (Verified against DRILLPROBE
    // wall-clock samples plus frame-by-frame recordings: the opacity
    // binding itself animates faithfully — a 2000ms test ramp showed the
    // exact linear fade — but anything composited before engagement
    // shows the resting values.)
    outTx.keyframes(
      [
        { offset: 0, value: 0, easing: Easing.bezier(0.7, 0.0, 1.0, 0.5) },
        { offset: 1, value: outEnd },
      ],
      { duration: 150 },
    );
    inTx.keyframes(
      [
        { offset: 0, value: inStart },
        { offset: 150 / 450, value: inStart, easing: Easing.bezier(0.1, 0.9, 0.2, 1.0) },
        { offset: 1, value: 0 },
      ],
      { duration: 450 },
    );
    // The discrete opacity snap: invisible through the relay pause, then
    // fully present the frame the outgoing page dies. The snap keyframe
    // must land AT the 150ms point itself — keyframes interpolate
    // linearly between neighbors, so "0 at 149ms, 1 at 450ms" is a slow
    // 300ms fade-in, not XAML's discrete jump.
    inOp.keyframes(
      [
        { offset: 0, value: 0 },
        { offset: 149 / 450, value: 0 },
        { offset: 153 / 450, value: 1 },
        { offset: 1, value: 1 },
      ],
      { duration: 450, easing: "linear" },
    );
    exiting.set(view());
    view.set(next);
    inStartSig.set(inStart);
    inFlight.set(true);
    setTimeout(() => exiting.set(null), 165);
    // The guard must cover ONLY the engagement gap (a frame or two): lift
    // it well inside the 150ms relay pause, where the animation values
    // still equal the guard values — the handoff is seamless, and the
    // 150ms opacity snap is the animation's own doing, unshadowed.
    setTimeout(() => inFlight.set(false), 40);
  };
  const installError = signal("");
  const installing = signal(false);
  const ai = CHANNEL_CATALOG.filter((entry) => entry.type === "ai");
  effect(() => {
    // XAML DialogShowing: scale 1.05→1.0 over 500ms on KeySpline
    // (0.1,0.9)(0.2,1.0); opacity 0→1 linearly over the first 167ms.
    cardScale.keyframes([1.05, 1], { duration: 500, easing: Easing.bezier(0.1, 0.9, 0.2, 1.0) });
    cardOpacity.keyframes([0, 1], { duration: 167, easing: "linear" });
  });
  effect(() => {
    const remove = keymap.bind("escape", () => closeDialog(), { when: "always" });
    return remove;
  });
  const closeDialog = () => {
    if (closing()) return;
    closing.set(true);
    // XAML DialogHidden: opacity snaps out linearly over 83ms while the
    // scale would drift to 1.05 over 500ms — so fast the scale-out never
    // reads. The unmount rides the 83ms fade.
    cardScale.keyframes([1, 1.05], { duration: 500, easing: Easing.bezier(0.1, 0.9, 0.2, 1.0) });
    cardOpacity.keyframes([1, 0], { duration: 83, easing: "linear" });
    setTimeout(() => {
      addChannelOpen.set(false);
      view.set("choose");
      installError.set("");
    }, 100);
  };
  const installPlugin = async () => {
    if (installing()) return;
    installError.set("");
    installing.set(true);
    try {
      const source = await pickPluginSource();
      if (source == null) return; // cancelled — nothing to report
      const result = await installPluginSource(source);
      if (result.ok) {
        closeDialog();
      } else {
        installError.set(result.error ?? "安装失败");
      }
    } finally {
      installing.set(false);
    }
  };
  /** A drill-in row of the type picker: an icon tile, a two-line label and
   * the forward chevron — the NavigationView drill row XAML's Settings
   * pages use for "pick a category" surfaces. Rows rest transparent over
   * the card fill with a hairline between them, hover as a whole card. */
  const typeRow = (iconName: string, label: string, caption: string, action: () => void, busy: () => boolean) => (
    <View
      role="button"
      accessibilityLabel={label}
      onPress={() => action()}
      class="flex-row items-center"
      style={{
        minHeight: 68,
        paddingHorizontal: 16,
        borderRadius: radii.control,
      }}
      hoverStyle={{ backgroundColor: colors.subtleFillSecondary }}
      activeStyle={{ backgroundColor: colors.subtleFillTertiary }}
    >
      {/* The icon tile: card-fill circle, the Fluent affordance PowerToys'
          module rows use to anchor the eye before the label. */}
      <View
        class="items-center justify-center"
        style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.cardFill, borderWidth: 1, borderColor: colors.cardStroke }}
      >
        <IconImage name={iconName} size={20} color={accentColors().defaultFill} />
      </View>
      <View style={{ marginLeft: 14, flexShrink: 1, flexGrow: 1 }}>
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 14, fontWeight: "600", color: colors.textPrimary, lineHeight: 20 }}>{label}</Text>
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary, lineHeight: 16, marginTop: 2 }}>{busy() ? "正在安装…" : caption}</Text>
      </View>
      <IconImage name="chevron-right" size={12} color={colors.textTertiary} />
    </View>
  );
  /** The type-picker page: title header plus the two drill rows. Rendered
   * as a function (not a component) so both the live page and the exiting
   * overlay can stamp it inside one dialog instance. */
  const choosePage = () => (
    <View>
      <View style={{ paddingHorizontal: 24, paddingTop: 20 }}>
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 20, fontWeight: "600", color: colors.textPrimary }}>添加渠道</Text>
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary, marginTop: 4 }}>传统翻译渠道已内置，这里添加 AI 渠道或安装插件</Text>
      </View>
      <View style={{ marginTop: 12, paddingHorizontal: 8 }}>
        {typeRow("zap", "AI 渠道", "配置接口、密钥与模型", () => navigate("ai"), () => false)}
        <View style={{ height: 1, marginHorizontal: 16, backgroundColor: colors.dividerStroke }} />
        {typeRow("puzzle", "安装插件", ".ygtplugin.js 插件包", () => void installPlugin(), installing)}
        {installError() ? (
          /* A failure is not whispered in red text: XAML's InfoBar is
             a bordered severity surface — the error background tint,
             the severity glyph, the message — so it reads as state,
             not as a stray caption. */
          <View
            class="flex-row items-center"
            style={{
              marginTop: 6,
              marginBottom: 4,
              marginHorizontal: 12,
              paddingHorizontal: 12,
              paddingVertical: 10,
              borderRadius: radii.control,
              backgroundColor: "rgba(68,35,38,0.75)",
              borderWidth: 1,
              borderColor: "rgba(255,153,164,0.25)",
              gap: 8,
            }}
          >
            <IconImage name="warning" size={14} color={colors.systemError} />
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.systemError, flexShrink: 1, lineHeight: 16 }}>{installError()}</Text>
          </View>
        ) : null}
        <View style={{ height: 8 }} />
      </View>
    </View>
  );
  /** The wire-format page: the back affordance leads the title, the
   * breadcrumb header XAML settings pages render instead of a footer
   * button — the way back belongs beside the thing it leaves, not
   * opposite the cancel. */
  const aiPage = () => (
    <View>
      <View class="flex-row items-center" style={{ paddingLeft: 14, paddingRight: 24, paddingTop: 14 }}>
        <View
          role="button"
          accessibilityLabel="返回"
          onPress={() => navigate("choose")}
          class="items-center justify-center"
          style={{ width: 34, height: 34, borderRadius: radii.control }}
          hoverStyle={{ backgroundColor: colors.subtleFillSecondary }}
          activeStyle={{ backgroundColor: colors.subtleFillTertiary }}
        >
          <IconImage name="arrow-back" size={17} color={colors.textPrimary} />
        </View>
        <View style={{ marginLeft: 8 }}>
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 18, fontWeight: "600", color: colors.textPrimary, lineHeight: 24 }}>AI 渠道</Text>
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary, marginTop: 1, lineHeight: 16 }}>选择接口的协议格式</Text>
        </View>
      </View>
      <View style={{ marginTop: 12, paddingHorizontal: 8 }}>
        {ai.map((entry, index) => (
          <View>
            {index > 0 ? <View style={{ height: 1, marginHorizontal: 16, backgroundColor: colors.dividerStroke }} /> : null}
            <ChannelKindRow kind={entry.kind} onPick={() => pickChannelKind(entry.kind)} />
          </View>
        ))}
        <View style={{ height: 8 }} />
      </View>
    </View>
  );
  return (
    <View
      class="flex-1 items-center justify-center"
      style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
      onPress={() => closeDialog()}
    >
      {/* The smoke layer fades with the card's own opacity channel —
          XAML fades them together inside the LayoutRoot. */}
      <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "#000000", opacity: cardOpacity.interpolate({ inputRange: [0, 1], outputRange: [0, 0.3] }) }} />
      <View
        role="dialog"
        accessibilityLabel="添加渠道"
        onPress={() => {
          // Swallow: the scrim press closes, the card's own presses must not.
        }}
        style={[
          {
            width: 420,
            maxHeight: 560,
            borderRadius: radii.overlay,
            backgroundColor: colors.solidQuarternary,
            borderWidth: 1,
            borderColor: colors.cardStroke,
            boxShadow: [{ x: 0, y: 16, blur: 48, color: "rgba(0,0,0,0.45)" }],
            opacity: cardOpacity,
            transform: [{ scaleX: cardScale }, { scaleY: cardScale }],
          },
        ]}
      >
        {/* Each page — header included — is one sliding surface, the way a
            XAML frame navigates whole pages. The outgoing page rides out
            on an absolutely-positioned overlay so the card never measures
            it for height; the clip container hides whatever overhangs the
            card edge mid-slide. */}
        <View style={{ position: "relative", overflow: "hidden", flexShrink: 1, borderTopLeftRadius: radii.overlay, borderTopRightRadius: radii.overlay }}>
          <View
            style={{
              opacity: inFlight() ? 0 : inOp,
              transform: [{ translateX: inFlight() ? inStartSig() : inTx }],
            }}
          >
            {view() === "choose" ? choosePage() : aiPage()}
          </View>
          {exiting() ? (
            <View style={{ position: "absolute", top: 0, left: 0, right: 0, transform: [{ translateX: outTx }] }}>
              {exiting() === "choose" ? choosePage() : aiPage()}
            </View>
          ) : null}
        </View>
        <View class="flex-row items-center" style={{ paddingHorizontal: 24, paddingVertical: 14, borderTopWidth: 1, borderTopColor: colors.dividerStroke, justifyContent: "flex-end" }}>
          <FluentButton label="取消" accessibilityLabel="取消" onPress={() => closeDialog()} />
        </View>
      </View>
    </View>
  );
}

/** The one channel list: no type groups — the array order IS the display
 * order and the priority order, so any channel drags anywhere, an AI
 * channel to the very top included. Grouping was tried and abandoned
 * here: it read tidy but made cross-type priority physically
 * unreachable, and priority order is the thing this page exists for. */
/** The lift-off scale of the row being dragged: the reorder idiom of every
 * shell list (XAML's own included) — pressed rows grow a breath and cast
 * the deeper shadow, so the eye tracks the card, not the gap. */
const DRAG_SCALE = 1.02;
/** The give-way displacement ease: standard-curve fast-out-slow-in —
 * Fluent's reorder timing is not published, but its motion guidance
 * ("fast in, slow out, never bounce") is, and a spring here overshoots
 * rows into each other on fast drags; 160ms covers a full row stride. */
const GIVE_WAY_MS = 160;
/** Settling the dropped row back into its slot: a soft spring — the drop
 * is the one place overshoot reads as physical rather than wrong. */
const SETTLE_SPRING = { stiffness: 500, damping: 34, mass: 1 };

/* Channel add/remove choreographs after XAML's AddDeleteThemeTransition,
   read out of the authoritative source: the uxtheme "Animations" theme
   tables that XAML's own ThemeGenerator consumes at runtime (extracted
   live via GetThemeAnimationTransform/GetThemeTimingFunction — the same
   APIs, the same numbers):

     DELETEFROMLIST/DELETED    scale→0.85 + opacity→0 over 120ms,
                               scale on KeySpline (0.11,0.5)(0.24,0.96),
                               opacity linear, both starting at t=0
     DELETEFROMLIST/REMAINING  translate home over 400ms on KeySpline
                               (0.1,0.9)(0.2,1.0), starting at t=60ms —
                               overlapping the tail of the exit, not
                               waiting for it
     ADDTOLIST/ADDED           invisible hold until t=240ms, then
                               scale 0.85→1.0 + opacity 0→1 over 120ms,
                               scale on the decelerate spline,
                               opacity linear

   The implementation inverts cause and effect: the array commits at the
   survivors' takeoff instant so the model is never inconsistent, a
   measured ghost of the row is overlaid where it stood and plays the
   exit storyboard, and the survivors carry a compensating negative
   displacement that eases back to zero on the REMAINING timeline —
   visually indistinguishable from the real storyboards. */
const REMOVE_EXIT_MS = 120;
const REMOVE_COMMIT_MS = 60;
const REMOVE_SLIDE_MS = 400;
const REMOVE_TOTAL_MS = REMOVE_COMMIT_MS + REMOVE_SLIDE_MS;

interface RemovalGhost {
  id: string;
  instance: ProviderInstance;
  top: number;
  height: number;
  opacity: any;
  scale: any;
}
const removalGhosts = signal<RemovalGhost[]>([]);
/** Wired by SortableChannelList (which owns the row measurements); the
 * delete button lives inside the expander, far below it in the tree. */
let beginChannelRemoval: (id: string) => void = (id) => removeProvider(id);

function SortableChannelList(props: { scrollRefBox: { current: any; offsetY?: number } }) {
  const items = () => settings().providers;
  const dragId = signal<string | null>(null);
  const refs: Record<string, any> = {};
  /** Per-row animated values, created once per row lifetime — the keyed
   * <Each> keeps the row element alive as long as the instance does, so
   * these never churn. translateY carries the give-way displacement and
   * the drag follow; lift drives the lift-off scale. */
  const rowAnims: Record<string, { translateY: any; lift: any }> = {};
  const animOf = (id: string) => {
    let entry = rowAnims[id];
    if (!entry) {
      entry = { translateY: createAnimatedValue(0), lift: createAnimatedValue(1) };
      rowAnims[id] = entry;
    }
    return entry;
  };
  let containerRef: any = null;
  let armed: { id: string; startY: number } | null = null;
  /** Canonical row slots in page coordinates, scroll-adjusted live while
   * the auto-scroll shifts the content — measure() does not include
   * transforms, so the lift-off measurement stays valid as rows displace;
   * only scrolling invalidates it, and the tick corrects for that. */
  let dragRows: Array<{ id: string; top: number; bottom: number }> = [];
  let dragInsert = 0;
  let suppressUntil = 0;
  let dragHome = { top: 0, height: 0 };
  let grabOffset = 0;
  /** The give-way targets currently in force: unchanged rows must not be
   * re-animated per mouse frame — restarting a timing every frame would
   * jitter the displacement forever instead of easing once. */
  const giveTargets = new Map<string, number>();
  let scrollTimer: ReturnType<typeof setInterval> | null = null;
  let lastCursorY = 0;

  const measureRows = async () => {
    const rows: Array<{ id: string; top: number; bottom: number }> = [];
    for (const key of Object.keys(refs)) {
      const ref = refs[key];
      if (!ref) continue;
      const m = await ref.measure();
      if (m) rows.push({ id: key, top: m.pagePosition.y, bottom: m.pagePosition.y + m.bounds.size.height });
    }
    rows.sort((a, b) => a.top - b.top);
    return rows;
  };

  /* The removal choreography, wired module-wide so the delete button deep
     inside each expander can reach it. Everything hangs off one measured
     frame: the row's position and height, taken BEFORE the array mutates,
     because afterwards there is nothing left to measure. */
  beginChannelRemoval = (id: string) => {
    if (removalGhosts().some((ghost) => ghost.id === id)) return;
    const before = settings().providers.map((entry) => entry.id);
    const ref = refs[id];
    const instance = settings().providers.find((entry) => entry.id === id);
    if (!ref || !instance || !containerRef) {
      removeProvider(id);
      return;
    }
    void (async () => {
      const m = await ref.measure();
      const mc = await containerRef.measure();
      if (!m || !mc) {
        removeProvider(id);
        return;
      }
      const height = m.bounds.size.height;
      const top = m.pagePosition.y - mc.pagePosition.y;
      const opacity = createAnimatedValue(1);
      const scale = createAnimatedValue(1);
      removalGhosts.set([...removalGhosts(), { id, instance: { ...instance }, top, height, opacity, scale }]);
      // The exit storyboard: shrink to 0.85 on its own keyspline while
      // fading linearly — both over 120ms, both starting now.
      opacity.keyframes([1, 0], { duration: REMOVE_EXIT_MS, easing: "linear" });
      scale.keyframes([1, 0.85], { duration: REMOVE_EXIT_MS, easing: Easing.bezier(0.11, 0.5, 0.24, 0.96) });
      // The survivors hold the negative compensation for the hold beat,
      // then glide home over 400ms on the decelerate spline — REMAINING
      // starts at t=60, the same instant the array commit lands the jump
      // that the compensation erases.
      const survivors = before.slice(before.indexOf(id) + 1).filter((entry) => entry !== id);
      /* The survivors' compensation cannot be a keyframes track: CSS
         keyframes apply the first frame's value from t=0, so a plateau
         keyed at REMOVE_COMMIT_MS / REMOVE_TOTAL_MS still displaces the
         rows for the whole hold, and with the wrong sign at that. XAML's
         REMAINING instead does nothing until the commit, then re-anchors
         the row to where it visually stood (the layout jumped up by
         shift, so translateY jumps to +shift in the very same frame,
         erasing the jump) and glides home over 400ms, the finishDrag
         re-anchor pattern exactly. shift is measured off the first
         survivor so inter-row spacing counts fully, not just the removed
         row's own height. */
      let shift = height;
      if (survivors.length > 0) {
        const nextRef = refs[survivors[0]];
        if (nextRef) {
          const nextMeasure = await nextRef.measure();
          if (nextMeasure) shift = nextMeasure.pagePosition.y - m.pagePosition.y;
        }
      }
      setTimeout(() => {
        removeProvider(id);
        for (const sid of survivors) {
          const anim = rowAnims[sid];
          if (!anim) continue;
          anim.translateY.set(shift);
          void anim.translateY.timing(0, { duration: REMOVE_SLIDE_MS, easing: Easing.bezier(0.1, 0.9, 0.2, 1.0) });
        }
      }, REMOVE_COMMIT_MS);
      setTimeout(() => {
        removalGhosts.set(removalGhosts().filter((ghost) => ghost.id !== id));
      }, REMOVE_TOTAL_MS + 60);
    })();
  };

  /** The exact final arrangement the pending slot describes: ids in
   * post-drop order and each row's final resting top, computed from the
   * canonical layout with REAL heights — expanded rows are taller, and
   * the stride must be the row's own height, never the dragged row's. */
  const finalArrangement = (insert: number) => {
    const id = dragId()!;
    const others = dragRows.filter((row) => row.id !== id).sort((a, b) => a.top - b.top);
    const order = others.map((row) => row.id);
    order.splice(Math.min(insert, order.length), 0, id);
    const listTop = dragRows.reduce((min, row) => Math.min(min, row.top), Infinity);
    const heights = new Map(dragRows.map((row) => [row.id, row.bottom - row.top]));
    const finalTops = new Map<string, number>();
    let cursor = listTop;
    for (const rowId of order) {
      finalTops.set(rowId, cursor);
      cursor += heights.get(rowId) ?? dragHome.height;
    }
    return { finalTops, listTop };
  };

  /** Recomputes the insertion slot and every give-way target from the
   * cursor position. Runs from the mouse move AND from the auto-scroll
   * tick — content sliding under a stationary cursor changes the slot
   * exactly as moving the cursor does. */
  const updateDrag = (y: number) => {
    const id = dragId();
    if (!id) return;
    const others = dragRows.filter((row) => row.id !== id).sort((a, b) => a.top - b.top);
    let insert = others.length;
    for (let index = 0; index < others.length; index++) {
      if (y < (others[index].top + others[index].bottom) / 2) {
        insert = index;
        break;
      }
    }
    dragInsert = insert;
    // The follow: clamped inside the list's span so the card cannot be
    // dragged into nowhere — the grip stays under the cursor everywhere
    // inside the range, and at the edges the card stops honestly.
    const anim = rowAnims[id];
    const listTop = dragRows.reduce((min, row) => Math.min(min, row.top), Infinity);
    const listBottom = dragRows.reduce((max, row) => Math.max(max, row.bottom), -Infinity);
    const clampedTop = Math.max(listTop, Math.min(y - grabOffset, listBottom - dragHome.height));
    if (anim) anim.translateY.set(clampedTop - dragHome.top);
    // The give-way: each row slides to make room — displacement is the
    // delta between its canonical top and its final resting top, exact
    // per-row even with uneven heights (expanded rows count full).
    const { finalTops } = finalArrangement(insert);
    for (const row of others) {
      const target = (finalTops.get(row.id) ?? row.top) - row.top;
      if (giveTargets.get(row.id) !== target) {
        giveTargets.set(row.id, target);
        const otherAnim = rowAnims[row.id];
        if (otherAnim) void otherAnim.translateY.timing(target, { duration: GIVE_WAY_MS, easing: Easing.bezier(0, 0, 0, 1) });
      }
    }
  };

  const stopAutoScroll = () => {
    if (scrollTimer) {
      clearInterval(scrollTimer);
      scrollTimer = null;
    }
  };

  /** Edge auto-scroll, continuous: while the cursor rests within 48px of
   * the viewport's top or bottom the list slides. Scrolling shifts the
   * content under the cursor, so the canonical rows shift with it and
   * the slot recomputes — the card keeps tracking honestly even with a
   * perfectly still hand. */
  const tickAutoScroll = async () => {
    const scroll = props.scrollRefBox.current;
    const id = dragId();
    if (!scroll || !id) {
      stopAutoScroll();
      return;
    }
    const sm = await scroll.measure();
    if (!sm) return;
    const viewTop = sm.pagePosition.y;
    const viewBottom = viewTop + sm.bounds.size.height;
    const y = lastCursorY;
    let delta = 0;
    if (y < viewTop + 48) delta = -Math.max(2, Math.ceil((viewTop + 48 - y) / 6));
    else if (y > viewBottom - 48) delta = Math.max(2, Math.ceil((y - (viewBottom - 48)) / 6));
    if (delta === 0) return;
    const currentOffset = props.scrollRefBox.offsetY ?? 0;
    scroll.scrollTo({ y: currentOffset + delta, animated: false });
    props.scrollRefBox.offsetY = currentOffset + delta;
    // Content moved: the canonical slots move with it. The cursor did
    // not, so the dragged card stays put visually — which IS the correct
    // follow once the slots underneath slide.
    dragRows = dragRows.map((row) => ({ ...row, top: row.top - delta, bottom: row.bottom - delta }));
    dragHome = { ...dragHome, top: dragHome.top - delta };
    updateDrag(y);
  };

  const startAutoScroll = () => {
    if (scrollTimer) return;
    scrollTimer = setInterval(() => void tickAutoScroll(), 16);
  };

  const finishDrag = (commit: boolean) => {
    const id = dragId();
    const insert = dragInsert;
    const rows = dragRows;
    const home = { ...dragHome };
    armed = null;
    dragRows = [];
    dragId.set(null);
    stopAutoScroll();
    // Every give-way target clears at once: the array order underneath
    // swaps into exactly the positions the displacements were previewing,
    // so zero IS the resting value — resetting without animation lands
    // rows pixel-perfect with no snap.
    giveTargets.clear();
    if (commit && id != null) {
      suppressUntil = Date.now() + 400;
      const array = [...settings().providers];
      const from = array.findIndex((entry) => entry.id === id);
      const anim = rowAnims[id];
      for (const key of Object.keys(rowAnims)) {
        if (key !== id) rowAnims[key].translateY.set(0);
      }
      if (from < 0 || array.length <= 1) {
        if (anim) {
          anim.translateY.set(0);
          void anim.lift.timing(1, { duration: 120, easing: Easing.bezier(0, 0, 0, 1) });
        }
        return;
      }
      let target = insert;
      if (target > array.length - 1) target = array.length - 1;
      if (target < 0) target = array.length - 1;
      // The settle: the commit rewrites the array and the row's SLOT
      // jumps home — but the eye expects the card to glide the last
      // stretch. translateY re-anchors to keep the card exactly where
      // the drop left it (slot-shift compensated), then spring-releases
      // to zero. Computed BEFORE the commit reorders anything.
      const before = dragInsert;
      const othersPre = rows.filter((row) => row.id !== id).sort((a, b) => a.top - b.top);
      const orderPre = othersPre.map((row) => row.id);
      orderPre.splice(Math.min(before, orderPre.length), 0, id);
      const listTopPre = rows.reduce((min, row) => Math.min(min, row.top), Infinity);
      const heightsPre = new Map(rows.map((row) => [row.id, row.bottom - row.top]));
      let cursorPre = listTopPre;
      let slotTop = home.top;
      for (const rowId of orderPre) {
        if (rowId === id) {
          slotTop = cursorPre;
          break;
        }
        cursorPre += heightsPre.get(rowId) ?? home.height;
      }
      if (target !== from) moveProviderTo(id, target);
      if (anim) {
        const slotShift = slotTop - home.top;
        void anim.translateY.getValue().then((value: number) => {
          anim.translateY.set(value - slotShift);
          void anim.translateY.spring(0, SETTLE_SPRING);
        });
        void anim.lift.timing(1, { duration: 160, easing: Easing.bezier(0, 0, 0, 1) });
      }
    } else if (id != null) {
      // Cancelled: the array never moved, so home is still the resting
      // slot — every row glides back, not just the card: an instant reset
      // here would snap the give-way displacements shut like a trapdoor.
      for (const key of Object.keys(rowAnims)) {
        if (key !== id) void rowAnims[key].translateY.timing(0, { duration: GIVE_WAY_MS, easing: Easing.bezier(0, 0, 0, 1) });
      }
      const anim = rowAnims[id];
      if (anim) {
        void anim.translateY.spring(0, SETTLE_SPRING);
        void anim.lift.timing(1, { duration: 160, easing: Easing.bezier(0, 0, 0, 1) });
      }
    }
  };

  const onListMouseMove = async (e: any) => {
    if (!armed && !dragId()) return;
    lastCursorY = e.pagePosition.y;
    if (e.pressedButton !== "left") {
      if (dragId()) finishDrag(true);
      else armed = null;
      return;
    }
    if (!dragId()) {
      if (!armed || Math.abs(e.pagePosition.y - armed.startY) <= 4) return;
      const rows = await measureRows();
      if (rows.length === 0) return;
      dragRows = rows;
      const homeRow = rows.find((row) => row.id === armed!.id);
      if (!homeRow) return;
      dragHome = { top: homeRow.top, height: homeRow.bottom - homeRow.top };
      grabOffset = e.pagePosition.y - homeRow.top;
      dragId.set(armed.id);
      const anim = rowAnims[armed.id];
      if (anim) void anim.lift.timing(DRAG_SCALE, { duration: 120, easing: Easing.bezier(0, 0, 0, 1) });
      startAutoScroll();
    }
    updateDrag(e.pagePosition.y);
  };

  return (
    <View>
      <View
        ref={(ref: any) => (containerRef = ref)}
        style={{ position: "relative" }}
        onMouseMove={(e: any) => void onListMouseMove(e)}
        onMouseUp={() => {
          if (dragId()) finishDrag(true);
          else armed = null;
        }}
      >
        <SettingsGroup>
          {/* Keyed rows: the expander of an instance lives as long as its
              id does. Plain `.map` would re-create every expander (and
              every toggle inside them) on ANY settings write — typing one
              character into a field — destroying their animations and
              their expanded state. `item` arrives as an accessor that
              follows the instance as it is patched. */}
          <Each of={items()} key={(instance: ProviderInstance) => instance.id}>
            {(instance: () => ProviderInstance) => (
              <DraggableChannelRow
                instance={instance}
                anim={animOf(instance().id)}
                dragging={() => dragId() === instance().id}
                registerRef={(ref: any) => {
                  refs[instance().id] = ref;
                }}
                armDrag={(e: any) => {
                  armed = { id: instance().id, startY: e.pagePosition.y };
                }}
                isPressSuppressed={() => Date.now() < suppressUntil}
              />
            )}
          </Each>
          {/* The fading ghosts of removed rows: absolutely overlaid where
              the row stood, frozen in the state the user left it (the
              delete button lives inside the expanded panel, so ghosts
              render open). They are inert — the 250ms they survive is
              shorter than any meaningful interaction, exactly why XAML
              strips hit-testing on its own transitioning elements. */}
          {removalGhosts().map((ghost) => (
            <View
              style={{
                position: "absolute",
                top: ghost.top,
                left: 0,
                right: 0,
                height: ghost.height,
                overflow: "hidden",
                opacity: ghost.opacity,
                transformOrigin: "center center",
                transform: [{ scaleX: ghost.scale }, { scaleY: ghost.scale }],
              }}
            >
              <ProviderExpander item={() => ghost.instance} startOpen />
            </View>
          ))}
        </SettingsGroup>
      </View>
    </View>
  );
}

/** One channel row with its drag chrome: the translateY that the give-way
 * and the follow drive, the lift that raises it above its siblings while
 * held (zIndex + deeper shadow + the 2% grow), and a rounded clip so the
 * shadowed silhouette is a card rather than a rectangle. The expander
 * inside knows nothing of any of this — drag is a property of the list,
 * not of the row's content. */
function DraggableChannelRow(props: {
  instance: () => ProviderInstance;
  anim: { translateY: any; lift: any };
  dragging: () => boolean;
  registerRef: (ref: any) => void;
  armDrag: (e: any) => void;
  isPressSuppressed: () => boolean;
}) {
  /* `lift` IS the lift-off scale itself (rest exactly 1, held DRAG_SCALE).
     Every transform scale in this app must be a plain animated value bound
     to scaleX/scaleY pairs: composite add/multiply nodes and the unified
     `{ scale }` key were measured on recordings to never paint, while a
     keyframed or timed value on scaleX/scaleY is the proven path (the
     dialog pop, the toggle caps). */
  const liftScale = props.anim.lift;
  /* The entrance, per the uxtheme ADDTOLIST/ADDED tables: an invisible
     hold for the first 240ms (in a real list that window is where the
     AFFECTED rows slide apart to make room — rows here only ever append
     to the tail, so the hold is pure beat), then scale 0.85→1.0 on the
     decelerate spline while opacity fades 0→1 linearly, both over
     120ms. Mount-only: effect() evaluates once with no reactive reads. */
  const ADD_HOLD_MS = 240;
  const ADD_PLAY_MS = 120;
  const ADD_TOTAL_MS = ADD_HOLD_MS + ADD_PLAY_MS;
  const enterOpacity = createAnimatedValue(0);
  const enterScale = createAnimatedValue(0.85);
  effect(() => {
    enterOpacity.keyframes(
      [
        { offset: 0, value: 0 },
        { offset: ADD_HOLD_MS / ADD_TOTAL_MS, value: 0, easing: "linear" },
        { offset: 1, value: 1 },
      ],
      { duration: ADD_TOTAL_MS },
    );
    enterScale.keyframes(
      [
        { offset: 0, value: 0.85 },
        { offset: ADD_HOLD_MS / ADD_TOTAL_MS, value: 0.85, easing: Easing.bezier(0.1, 0.9, 0.2, 1.0) },
        { offset: 1, value: 1 },
      ],
      { duration: ADD_TOTAL_MS },
    );
  });
  return (
    <View
      ref={props.registerRef}
      style={{
        // The dragged row must paint over the rows it crosses. Only one
        // row is ever held, so a reactive zIndex keyed on dragging()
        // never contends.
        zIndex: props.dragging() ? 10 : 0,
        position: "relative",
        opacity: enterOpacity,
        transformOrigin: "center center",
        transform: [{ translateY: props.anim.translateY }, { scaleX: enterScale }, { scaleY: enterScale }],
        borderRadius: 8,
      }}
    >
      <View
        style={{
          transformOrigin: "center center",
          transform: [{ scaleX: liftScale }, { scaleY: liftScale }],
          borderRadius: 8,
        // The held card floats: the deeper shadow XAML raises on drag
        // (the reorder affordance of the shell's own lists). The shadow
        // appears and disappears with the drag — a hard edge is correct
        // here: at 120ms the lift-in read is dominated by the scale
        // motion, and a shadow mid-fade just reads as dirt.
          boxShadow: props.dragging()
            ? [
                { x: 0, y: 8, blur: 24, color: "rgba(0,0,0,0.28)" },
                { x: 0, y: 2, blur: 6, color: "rgba(0,0,0,0.20)" },
              ]
            : undefined,
        }}
      >
      <ProviderExpander
        item={props.instance}
        armDrag={props.armDrag}
        isPressSuppressed={props.isPressSuppressed}
      />
      </View>
    </View>
  );
}

function ChannelsPage(props: { scrollRefBox: { current: any } }) {
  // Every channel in one flat priority list — no type groups: grouping
  // read tidy but made cross-type priority physically unreachable, and an
  // AI channel at the very top is exactly what the array order is for.
  // Enabled channels query in parallel; the array order is the priority.
  // Rows drag to reorder anywhere in the list — the insertion line tracks
  // the drop slot, WinUI ListView reorder style. The up/down buttons
  // inside each expander remain as the keyboard-accessible path.
  const scanErrors = () => pluginScan().entries.filter((entry) => !entry.ok);
  const hasPlugins = () => settings().providers.some((instance) => pluginSchemaOf(instance.kind) != null);
  return (
    <View style={{ paddingBottom: 24 }}>
      <GroupLabel text="翻译渠道（启用即并行查询，顺序即优先级；拖拽标题栏排序）" />
      <SortableChannelList scrollRefBox={props.scrollRefBox} />
      {!hasPlugins() && scanErrors().length === 0 ? (
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textTertiary, marginTop: 4, marginLeft: 1 }}>
          尚未安装插件——通过下方「添加渠道」安装 .ygtplugin.js 插件包。
        </Text>
      ) : null}
      {scanErrors().map((entry) => (
        <View class="flex-row items-center" style={{ marginTop: 6, marginLeft: 1, gap: 6 }}>
          <IconImage name="warning" size={12} color={colors.systemError} />
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.systemError, flexShrink: 1 }}>
            {`${entry.file} 加载失败：${entry.error ?? "未知错误"}`}
          </Text>
        </View>
      ))}
      {/* Adding a channel is a two-step choice, never an AI default: the
          dialog offers exactly the two things a user can add — an AI
          channel configured by hand, or a plugin package installed from
          disk. The built-in traditional channels are always present. */}
      <View style={{ marginTop: 16 }}>
        <FluentButton
          label="＋ 添加渠道"
          accessibilityLabel="添加渠道"
          onPress={() => addChannelOpen.set(true)}
        />
      </View>
      <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textTertiary, marginTop: 10, lineHeight: 17 }}>
        渠道即插件：字段与能力由其声明式描述驱动，外部插件在隔离沙箱中运行。OpenAI 格式兼容 OpenAI、DeepSeek、智谱、Moonshot、OpenRouter 与本地 Ollama / LM Studio。
      </Text>
    </View>
  );
}

// ---------- Frame ----------

type PageId = "general" | "channels";

function NavItem(props: { page: PageId; current: () => PageId; icon: string; label: string; compact?: boolean; onSelect: (page: PageId) => void }) {
  // The closure must read the signal inside the reactive style/text
  // evaluation — capturing `current() === page` once here freezes it.
  const selected = () => props.current() === props.page;
  const hovered = signal(false);
  const pressed = signal(false);
  // XAML's state map: unselected rides transparent → secondary (hover) →
  // tertiary (pressed); selected rests at secondary and inverts the ramp —
  // tertiary on hover, back to secondary pressed. SubtleFill alphas, dark:
  // secondary 0.059, tertiary 0.039.
  const fill = () => {
    const secondary = colors.subtleFillSecondary;
    const tertiary = colors.subtleFillTertiary;
    if (selected()) {
      if (pressed()) return secondary;
      if (hovered()) return tertiary;
      return secondary;
    }
    if (pressed()) return tertiary;
    if (hovered()) return secondary;
    return "transparent";
  };
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={{ selected: selected() }}
      onPress={() => props.onSelect(props.page)}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => {
        hovered.set(false);
        pressed.set(false);
      }}
      onPressDown={() => pressed.set(true)}
      onPressUp={() => pressed.set(false)}
      class="flex-row items-center"
      style={{
        height: 36,
        borderRadius: radii.control,
        // NavigationViewItemButtonMargin = 4,2 verbatim (themeresources
        // line 228): the fill starts 4px in from the pane's edge — pixel-
        // confirmed on PowerToys where the gap scans 12px total only
        // because the raw capture includes 8px of invisible window frame.
        // The rows stride 40px (36 + 2 + 2).
        marginHorizontal: 4,
        marginVertical: 2,
        backgroundColor: fill(),
        transitionProperty: "colors",
        transitionDuration: motionTokens.colorDuration,
        transitionTimingFunction: motionTokens.colorEase,
      }}
    >
      {/* The 40px icon box of the XAML template, the glyph centered in it;
          the label follows the box with no extra margin. */}
      <View class="items-center justify-center" style={{ width: 40, height: 36 }}>
        <IconImage name={props.icon} size={16} color={colors.textPrimary} />
      </View>
      {props.compact ? null : (
        <Text
          style={{
            fontFamily: FLUENT_FONT,
            fontSize: 14,
            // NavigationViewItemPresenter verbatim: every state — Selected
            // included — keeps FontWeight Normal; only the foreground brush
            // changes (NavigationView_themeresources.xaml, the Selected
            // visual state sets no FontWeight). The pill and the fill carry
            // the emphasis, not the type.
            fontWeight: "normal",
            color: colors.textPrimary,
          }}
        >
          {props.label}
        </Text>
      )}
    </View>
  );
}

const PAGE_TITLES: Record<PageId, string> = {
  general: "通用",
  channels: "翻译渠道",
};
const PAGE_ORDER: PageId[] = ["general", "channels"];

/** The settings search index: every searchable row with its page and a
 * few keywords, mirroring what PowerToys' AutoSuggestBox surfaces. */
const SEARCH_INDEX: Array<{ page: PageId; title: string; caption: string; keywords: string }> = [
  { page: "general", title: "我的语言", caption: "翻译语言", keywords: "语言 翻译 language own" },
  { page: "general", title: "外语", caption: "翻译语言", keywords: "语言 外语 foreign" },
  { page: "general", title: "划词翻译", caption: "快捷键", keywords: "划词 选中 快捷键 hotkey selection" },
  { page: "general", title: "输入翻译", caption: "快捷键", keywords: "输入 快捷键 hotkey input" },
  { page: "general", title: "截图翻译", caption: "快捷键", keywords: "截图 ocr 快捷键 hotkey screenshot" },
  { page: "general", title: "保留换行", caption: "截图识别", keywords: "ocr 换行 linebreak" },
  { page: "general", title: "开机自动启动", caption: "行为", keywords: "启动 开机 launch startup" },
  { page: "general", title: "输入时实时翻译", caption: "行为", keywords: "实时 增量 incremental" },
  { page: "general", title: "关闭主窗口时最小化到托盘", caption: "行为", keywords: "托盘 关闭 tray close" },
  { page: "channels", title: "Google 翻译", caption: "翻译渠道", keywords: "谷歌 google 免费 channel" },
  { page: "channels", title: "DeepL", caption: "翻译渠道", keywords: "deepl key 密钥" },
  { page: "channels", title: "百度翻译", caption: "翻译渠道", keywords: "baidu 百度 appid 密钥" },
  { page: "channels", title: "AI 渠道", caption: "翻译渠道", keywords: "ai openai anthropic gemini deepseek ollama 模型 自定义" },
];

/** PowerToys' TitleBar search: an AutoSuggestBox-styled text box with the
 * Find glyph pinned at its right edge. The results flyout itself renders
 * at the root of the window (SettingsSearchResults) — inside the titlebar
 * row it would paint UNDER the content area, because siblings paint in
 * tree order and no z-index can lift a grandchild past a later cousin. */
function SettingsSearch(props: { query: () => string; onQuery: (value: string) => void }) {
  return (
    <View style={{ width: 460, position: "relative" }}>
      <FluentTextBox
        width={460}
        value={props.query}
        placeholder="搜索设置"
        onChange={props.onQuery}
        paddingRight={32}
      />
      {/* AutoSuggestBox QueryIcon: the Find glyph centered in a 32px cell
          at the box's right edge, in TextFillColorSecondary. */}
      <View class="items-center justify-center" style={{ position: "absolute", right: 1, top: 1, width: 32, height: 30, pointerEvents: "none" }}>
        <IconImage name="search" size={16} color={colors.textSecondary} />
      </View>
    </View>
  );
}

/** NavigationView's selection indicator, reimplemented frame-exact from the
 * microsoft-ui-xaml source (NavigationView.cpp PlayIndicatorAnimations).
 * WinUI plays two composition animations — an outgoing and an incoming
 * indicator — whose math overlaps so precisely that the pair reads as one
 * bar. The per-frame edge positions reduce to three keyframes on a single
 * element with transformOrigin "top":
 *
 * - total duration 600ms, with a StepEasing (IsFinalStepSingleFrame) jump
 *   at exactly 200ms — the centerAnim/posAnim step;
 * - phase 1 (0..200ms): the near edge pins at the old item while the far
 *   edge stretches toward the new one. Scale runs 1 → 1+D/16 on
 *   c_frame1 = bezier(0.9, 0.1, 1.0, 0.2) — a fast-in curve;
 * - phase 2 (200..600ms): the far edge pins at the new item's resting edge
 *   while the near edge slides onto it. Scale runs back 1+D/16 → 1 on
 *   c_frame2 = bezier(0.1, 0.9, 0.2, 1.0) — a fast-out curve;
 * - moving down: translateY holds still in phase 1 and slides in phase 2;
 *   moving up: it slides in phase 1 and holds in phase 2 — the mirror image,
 *   exactly as the centerAnim flips 0↔dimension in the source.
 *
 * The outgoing indicator's opacity fade never becomes visible: the incoming
 * indicator renders the same accent color at the same position beneath it. */
function indicatorKeyframes(fromPos: number, toPos: number): { ty: any[]; scale: any[] } {
  const distance = Math.abs(toPos - fromPos);
  // scaleAnim's peak: |to - from| / dimension + 1, dimension = 16px height.
  const stretch = 1 + distance / 16;
  const frame1 = [0.9, 0.1, 1.0, 0.2]; // c_frame1point1/2, into the step
  const frame2 = [0.1, 0.9, 0.2, 1.0]; // c_frame2point1/2, out of the step
  const step = 200 / 600;
  const scale = [
    { offset: 0, value: 1, easing: frame1 },
    { offset: step, value: stretch, easing: frame2 },
    { offset: 1, value: 1 },
  ];
  const ty =
    toPos > fromPos
      ? [
          // Down: the top edge pins through the stretch, then slides.
          { offset: 0, value: fromPos, easing: "linear" },
          { offset: step, value: fromPos, easing: frame2 },
          { offset: 1, value: toPos },
        ]
      : [
          // Up: the top edge slides with the stretch, then pins.
          { offset: 0, value: fromPos, easing: frame1 },
          { offset: step, value: toPos, easing: "linear" },
          { offset: 1, value: toPos },
        ];
  return { ty, scale };
}

export function SettingsContent() {
  // The dropdown's keyboard navigation lives here, in the owning window:
  // the popup is a non-activating shell that never holds the focus, so
  // the keys land in this keymap — XAML's input-only popup arrangement.
  useDropdownKeys("settings");
  const page = signal<PageId>("general");
  // The content scroll container, handed to the channels page: the drag
  // auto-scroll drives it imperatively while the cursor rests at an edge.
  const scrollRefBox = { current: null as any, offsetY: 0 as number | undefined };
  const pillTop = createAnimatedValue(0);
  const pillScale = createAnimatedValue(1);
  // The rest position the last animation settled at, in item units (0, 1,
  // 2): animations restart from a settled rest - NavigationView itself snaps
  // to the last rest when a new selection interrupts mid-flight.
  let restIndex = 0;
  effect(() => {
    const next = PAGE_ORDER.indexOf(page());
    if (next === restIndex) return;
    // Each item strides 40px (36 of height + 2 of margin on either side).
    const frames = indicatorKeyframes(restIndex * 40, next * 40);
    restIndex = next;
    setTimeout(() => {
      pillTop.keyframes(frames.ty, { duration: 600 });
      pillScale.keyframes(frames.scale, { duration: 600 });
    }, 0);
  });
  const selectPage = (next: PageId) => {
    if (next === page()) return;
    page.set(next);
    motion.reset();
    void motion.play({
      keyframes: { opacity: [0, 1], translateY: [10, 0] },
      duration: 240,
      easing: "easeOut",
    });
  };
  // Content pages enter with a soft rise — recomputed on every switch.
  const motion = createMotion({ initial: { opacity: 1, translateY: 0 } });
  // PowerToys' NavigationView pane is adaptive: ExpandedModeThresholdWidth
  // 1007 (ShellPage.xaml) — wider windows get the full 320px pane, narrower
  // ones the 48px compact strip of icon-only items.
  const winWidth = signal(1100);
  const compact = () => winWidth() < 1007;
  // The search box's text, lifted here so the results flyout can render at
  // the root of the window — above the content area it must overlay.
  const searchQuery = signal("");
  const searchMatches = () => {
    const text = searchQuery().trim().toLowerCase();
    if (!text) return [];
    return SEARCH_INDEX.filter((entry) => `${entry.title} ${entry.caption} ${entry.keywords}`.toLowerCase().includes(text)).slice(0, 8);
  };
  return (
    <View
      class="flex-1"
      style={{ backgroundColor: "transparent", position: "relative" }}
      onLayout={(e: any) => {
        const width = e?.bounds?.size?.width;
        if (width && Math.abs(width - winWidth()) > 1) winWidth.set(width);
      }}
    >
      {/* PowerToys' custom TitleBar control (ShellPage.xaml): a 48px strip
          above everything, the app icon and name at the left inside a 16px
          inset, the settings search box centered in the window. The whole
          strip is the drag region; the host's caption buttons overlay its
          right end. */}
      <View class="flex-row items-center" desktop={{ windowDrag: true }} style={{ height: 48, paddingHorizontal: 16 }}>
        <View class="flex-row items-center" style={{ width: 320 }}>
          <IconImage name="translate" size={16} color={colors.textSecondary} />
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary, marginLeft: 8 }}>翻译</Text>
        </View>
        <View class="flex-1 items-center">
          <View desktop={{ windowDrag: false }}>
            <SettingsSearch query={() => searchQuery()} onQuery={(value) => searchQuery.set(value)} />
          </View>
        </View>
        {/* Balance spacer matching the logo zone so the box centers on the
            window; the caption buttons overlay whatever sits under them. */}
        <View style={{ width: 320 }} />
      </View>
      <View class="flex-1 flex-row">
      {/* NavigationView left pane */}
      <View style={{ width: compact() ? 48 : 320 }}>
        <View style={{ marginTop: 8, position: "relative" }}>
          {/* The shared selection pill: positioned once at the first item,
              driven by the two-phase stretch choreography above. */}
          <View
            style={{
              position: "absolute",
              // 3px wide, 16px tall, hugging the item's own left edge:
              // the XAML indicator sits at the fill's edge inside a
              // zero-offset wrapper grid (NavigationView_themeresources
              // lines 600-603), pixel-confirmed on PowerToys at x12-14
              // under the fill edge x12. Item margin 4 keeps them adjacent.
              left: 4,
              top: 12,
              width: 3,
              height: 16,
              borderRadius: 2,
              backgroundColor: accentColors().defaultFill,
              transformOrigin: "top",
              transform: [{ translateY: pillTop }, { scaleY: pillScale }],
            }}
          />
          <NavItem page="general" current={() => page()} icon="settings" label="通用" compact={compact()} onSelect={selectPage} />
          <NavItem page="channels" current={() => page()} icon="swap" label="翻译渠道" compact={compact()} onSelect={selectPage} />
        </View>
      </View>
      {/* Content area: PowerToys's settings window is one continuous
          Mica surface — no layer fill, no boundary hairline; the cards
          alone carry the elevation. */}
      <View class="flex-1">
        <Scroll
          class="flex-1"
          ref={(ref: any) => (scrollRefBox.current = ref)}
          onScroll={(e: any) => {
            // The drag auto-scroll needs the live offset — measure() does
            // not report it, and scrollTo is absolute.
            scrollRefBox.offsetY = e.offset.y;
          }}
        >
          <View style={[motion.style, { paddingHorizontal: 20, paddingTop: 8, alignItems: "center" }]}>
            {/* PowerToys SettingsPageControl: the page column is capped at
                PageMaxWidth 1000 (App.xaml line 71) and centers inside wide
                windows — measured on the real app, the cards sit 114px in
                from the pane edge at 1220px content width, exactly the
                (1220-1000)/2+20 centering math. */}
            <View style={{ width: "100%", maxWidth: 1000 }}>
              <Text style={{ fontFamily: FLUENT_FONT, fontSize: 28, fontWeight: "600", color: colors.textPrimary, marginBottom: 24 }}>
                {PAGE_TITLES[page()]}
              </Text>
              {page() === "general" ? <GeneralPage /> : <ChannelsPage scrollRefBox={scrollRefBox} />}
            </View>
          </View>
        </Scroll>
      </View>
      </View>
      {/* The hotkey capture dialog, modal over the whole window — PowerToys'
          ContentDialog idiom: keys are pressed, not typed. */}
      {capturingHotkey() ? (
        <HotkeyCaptureDialog
          hotkey={capturingHotkey()!}
          label={{ selection: "划词翻译", input: "输入翻译", screenshot: "截图翻译" }[capturingHotkey()!]}
        />
      ) : null}
      {/* The add-channel picker, same overlay idiom: rendered at the root so
          its absolute fill covers the window instead of clipping to the
          scroll column it was opened from. */}
      {addChannelOpen() ? <AddChannelDialogContent /> : null}
      {/* The AutoSuggestBox results flyout, painted last so nothing covers
          it: a MenuFlyout-styled surface centered under the search box. */}
      {searchMatches().length > 0 ? (
        <View
          style={{
            position: "absolute",
            top: 42,
            left: Math.max(16, (winWidth() - 460) / 2),
            width: 460,
            borderRadius: radii.overlay,
            borderWidth: 1,
            borderColor: colors.flyoutStroke,
            backgroundColor: colors.flyoutFill,
            paddingVertical: 4,
            boxShadow: [
              { x: 0, y: 8, blur: 24, color: "rgba(0,0,0,0.28)" },
              { x: 0, y: 2, blur: 6, color: "rgba(0,0,0,0.20)" },
            ],
          }}
        >
          {searchMatches().map((entry) => (
            <View
              role="button"
              accessibilityLabel={entry.title}
              class="flex-row items-center"
              style={{
                marginHorizontal: 5,
                marginVertical: 2,
                paddingHorizontal: 11,
                paddingVertical: 8,
                borderRadius: radii.control,
                transitionProperty: "colors",
                transitionDuration: motionTokens.fasterDuration,
                transitionTimingFunction: motionTokens.colorEase,
              }}
              hoverStyle={{ backgroundColor: colors.subtleFillSecondary }}
              onPress={() => {
                selectPage(entry.page);
                searchQuery.set("");
              }}
            >
              <IconImage name="settings" size={16} color={colors.textSecondary} />
              <View style={{ marginLeft: 12 }}>
                <Text style={{ fontFamily: FLUENT_FONT, fontSize: 14, color: colors.textPrimary }}>{entry.title}</Text>
                <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary }}>{`${PAGE_TITLES[entry.page]} · ${entry.caption}`}</Text>
              </View>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

