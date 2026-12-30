import { metrics, COLOR_TRANSITION, fluentTooltip, IconImage } from "./Buttons";
import { Text, View } from "nsh";
import { currentWindow, displays } from "nsh/desktop";
import { LANGUAGES, languageName } from "../../languages";
import { dropdownLastBlurClose, dropdownRequest, type DropdownItem } from "../../state";
import { FLUENT_FONT, accentColors, colors, radii } from "../fluent";
import { isMac } from "../platform";
import { displayArea, dropdownLayout } from "./dropdownLayout";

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
  items: DropdownItem[];
  value: () => string;
  onChange: (value: string) => void;
  minWidth?: number;
  popupWidth?: number;
  maxPopupHeight?: number;
  accessibilityLabel: string;
  /** A fixed trigger label, for action-style menus whose outcome does not
   * become the picker's value (the hotkey presets). */
  triggerLabel?: string;
  triggerIcon?: string;
  /** The trigger shows this instead of the chosen row's full title — the
   * language pickers print the short name there and the bilingual row in
   * the list. */
  triggerValue?: () => string;
  /** Chromeless trigger: no fill or border at rest, the subtle hover of a
   * toolbar button — the language row's quiet text pickers. The popup is
   * still the exact ComboBox flyout. */
  subtle?: boolean;
  /** Optional emphasis state for subtle pickers (e.g. non-default AI action). */
  emphasized?: () => boolean;
  /** Optional leading 13px icon rendered before the label. */
  leadingIcon?: string;
  /** Keep the leading icon always visible (not only when emphasized). */
  alwaysShowIcon?: boolean;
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
    // The blur or owner-press of a click on this trigger closes the open
    // popup moments before the press lands here — that click means
    // toggle-closed, not reopen. A different select's press within the
    // window still opens.
    if (dropdownLastBlurClose.token === token && Date.now() - dropdownLastBlurClose.at < 450) {
      return;
    }
    const measured = triggerRef ? await triggerRef.measure() : null;
    const state = ownerWindow.state();
    if (!measured || !state) {
      return;
    }
    const items = props.items;
    if (!items.length) return;
    const trigger = {
      x: state.contentBounds.origin.x + measured.pagePosition.x,
      y: state.contentBounds.origin.y + measured.pagePosition.y,
      width: measured.bounds.size.width,
      height: measured.bounds.size.height,
    };
    const area = displayArea(displays().map(d => d.visibleBounds), trigger) ?? state.contentBounds;
    const selectedIndex = Math.max(0, items.findIndex(item => item.value === props.value()));
    dropdownRequest.set({
      token, ownerId:ownerWindow.id, area, items, selectedIndex,
      ...dropdownLayout({ trigger, area, owner:state.contentBounds, items, selectedIndex,
        menu:Boolean(props.triggerLabel || props.triggerIcon), popupWidth:props.popupWidth, maxPopupHeight:props.maxPopupHeight, mac: isMac() }),
      accessibilityLabel: props.accessibilityLabel,
      onSelect: (value: string) => props.onChange(value),
    });
    // Positioning belongs to the dropdown host's effect: imperative window
    // calls racing the framework's own open path get dropped (measured), so
    // the host re-places, shows and focuses the shell once it exists.
  };

  if (props.triggerIcon) {
    return <View ref={(ref:any) => (triggerRef = ref)} role="button"
      tooltip={fluentTooltip(props.accessibilityLabel)} accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{expanded:dropdownRequest()?.token === token}}
      onPress={() => void open()} class="items-center justify-center"
      style={[{width:28,height:28,borderRadius:radii.control}, COLOR_TRANSITION]}
      hoverStyle={{backgroundColor:colors.subtleHover}} activeStyle={{backgroundColor:colors.subtlePressed}}
      focusVisibleStyle={{borderWidth:2,borderColor:colors.focusOuter}}>
      <IconImage name={props.triggerIcon} size={16} color={colors.textSecondary}/>
    </View>;
  }
  const activeEmph = () => Boolean(props.emphasized?.());
  const mac = isMac();
  return (
    <View
      ref={(ref: any) => (triggerRef = ref)}
      role="combobox"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ expanded: dropdownRequest()?.token === token }}
      onPress={() => void open()}
      class="flex-row items-center justify-between"
      style={[{
        height: props.subtle ? (mac ? 26 : 28) : (mac ? 28 : metrics.controlHeight),
        minWidth: props.subtle ? 0 : props.minWidth ?? 92,
        paddingLeft: props.subtle ? (mac ? 9 : 8) : (mac ? 10 : 12),
        paddingTop: props.subtle ? 2 : (mac ? 3 : 5),
        paddingBottom: props.subtle ? (mac ? 2 : 5) : (mac ? 3 : 7),
        borderRadius: mac ? 7 : radii.control,
        ...(mac ? { borderCurve: "continuous" as const } : {}),
        backgroundColor: props.subtle ? (activeEmph() ? colors.subtleFillSecondary : "transparent") : colors.controlFill,
        borderWidth: props.subtle ? 0 : mac ? 0.5 : 1,
        borderColor: props.subtle ? "transparent" : colors.controlStroke,
        borderTopColor: props.subtle ? "transparent" : colors.controlElevationTop,
        borderBottomColor: props.subtle ? "transparent" : colors.controlElevationBottom,
      }, COLOR_TRANSITION]}
      hoverStyle={{ backgroundColor: props.subtle ? colors.subtleFillSecondary : colors.controlFillHover }}
      activeStyle={props.subtle
        ? { backgroundColor: colors.subtleFillTertiary }
        : { backgroundColor: colors.controlFillPressed, borderTopColor: colors.controlStroke, borderBottomColor: colors.controlStroke, borderLeftColor: colors.controlStroke, borderRightColor: colors.controlStroke }}
      focusVisibleStyle={{ borderWidth: 2, borderColor: colors.focusOuter }}
    >
      <View class="flex-row items-center" style={{ gap: 5 }}>
        {props.leadingIcon && (props.alwaysShowIcon || activeEmph()) ? (
          <IconImage name={props.leadingIcon} size={13} color={activeEmph() ? accentColors().text : colors.textSecondary} />
        ) : null}
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: mac ? 13 : metrics.fontBody, color: activeEmph() ? accentColors().text : colors.textPrimary }}>
          {props.triggerLabel ?? props.triggerValue?.() ?? props.items.find((item) => item.value === props.value())?.title ?? props.value()}
        </Text>
      </View>
      <View style={props.subtle ? { marginLeft: 4, marginRight: mac ? 7 : 6 } : { marginLeft: 8, marginRight: mac ? 8 : 14 }}>
        <IconImage
          name={mac ? "chevron-up-down" : "chevron-down"}
          size={mac ? 11 : 12}
          color={activeEmph() ? accentColors().text : colors.textSecondary}
        />
      </View>
    </View>
  );
}


/** A language picker rendered as a strict WinUI combo box. */
export function LanguagePicker(props: {
  value: () => string;
  onSelect: (tag: string) => void;
  includeAuto?: boolean;
  accessibilityLabel: string;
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
      popupWidth={isMac() ? 288 : 230}
      maxPopupHeight={328}
      accessibilityLabel={props.accessibilityLabel}
      triggerValue={() => languageName(props.value())}
      subtle={props.subtle}
    />
  );
}
