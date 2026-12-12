import { metrics, motionTokens, COLOR_TRANSITION } from "./Buttons";
import { Text, View, effect } from "nsh";
import { currentWindow, displays } from "nsh/desktop";
import { LANGUAGES, languageName } from "../../languages";
import { dropdownLastBlurClose, dropdownRequest, type DropdownItem } from "../../state";
import { FLUENT_FONT, colors, radii } from "../fluent";
import { IconImage } from "./Buttons";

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
