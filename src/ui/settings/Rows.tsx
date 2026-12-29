import { Text, View } from "nsh";
import { LANGUAGES, languageName } from "../../languages";
import { FLUENT_FONT, FluentCard, FluentToggle, IconImage, WinUISelect, colors } from "../common";
import { isMac } from "../platform";

/** Standard right-column control width so stacked ComboBoxes align cleanly. */
export const SETTING_CONTROL_WIDTH = 216;

export function LanguageMenu(props: { value: () => string; onSelect: (tag: string) => void }) {
  return (
    <WinUISelect
      items={LANGUAGES.map((language) => ({ value: language.tag, title: `${language.zh}  ${language.en}` }))}
      value={props.value}
      onChange={props.onSelect}
      minWidth={SETTING_CONTROL_WIDTH}
      popupWidth={isMac() ? 288 : 260}
      maxPopupHeight={328}
      accessibilityLabel="选择语言"
      triggerValue={() => languageName(props.value())}
    />
  );
}

/** PowerToys' SettingsGroup idiom (SettingsCardSpacing = 2 in App.xaml):
 * every row is its own card with a crisp 2px gap between siblings. */
export function SettingsGroup(props: { children?: any }) {
  return <View style={{ gap: isMac() ? 6 : 2 }}>{props.children}</View>;
}

/** One row = one WinUI Toolkit SettingsCard: 20px Fluent glyph + title/description
 * stack on the left, aligned action control on the right. */
export function SettingsCardRow(props: { title: string; description?: string; icon?: string; children?: any }) {
  const mac = isMac();
  return (
    <FluentCard>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: mac ? 14 : 16,
          paddingVertical: mac ? 11 : 14,
          minHeight: props.description ? (mac ? 54 : 66) : (mac ? 44 : 52),
        }}
      >
        {props.icon ? (
          mac ? (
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
          ) : (
            <View class="items-center justify-center" style={{ width: 20, height: 20, marginRight: 16 }}>
              <IconImage name={props.icon} size={20} color={colors.textPrimary} />
            </View>
          )
        ) : null}
        <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 0, paddingRight: 16 }}>
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: mac ? 13.5 : 14, color: colors.textPrimary, lineHeight: mac ? 19 : 20 }}>{props.title}</Text>
          {props.description ? (
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: mac ? 11.5 : 12, color: colors.textSecondary, marginTop: 2, lineHeight: 16 }}>{props.description}</Text>
          ) : null}
        </View>
        {props.children}
      </View>
    </FluentCard>
  );
}

/** A toggle row inside a group. */
export function ToggleCard(props: { title: string; description?: string; icon?: string; value: () => boolean; onChange: (value: boolean) => void }) {
  return (
    <SettingsCardRow title={props.title} description={props.description} icon={props.icon}>
      <FluentToggle label={props.title} value={props.value} onChange={props.onChange} />
    </SettingsCardRow>
  );
}

export function GroupLabel(props: { text: string; first?: boolean }) {
  const mac = isMac();
  return (
    <Text
      style={{
        fontFamily: FLUENT_FONT,
        fontSize: mac ? 13 : 14,
        fontWeight: "600",
        color: mac ? colors.textSecondary : colors.textPrimary,
        marginTop: props.first ? 2 : mac ? 24 : 28,
        marginBottom: 8,
        marginLeft: mac ? 4 : 1,
      }}
    >
      {props.text}
    </Text>
  );
}
