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

/** PowerToys' SettingsGroup idiom on Windows (SettingsCardSpacing = 2);
 * on macOS, renders Apple System Settings' single unified `Form(.grouped)`
 * inset rounded container whose child rows are separated by 0.5pt inset hairlines. */
export function SettingsGroup(props: { children?: any; ungroupedOnMac?: boolean }) {
  if (isMac() && !props.ungroupedOnMac) {
    return (
      <View
        class="w-full"
        style={{
          borderRadius: 12,
          borderCurve: "continuous",
          borderWidth: 0.5,
          borderColor: colors.cardStroke,
          borderTopColor: colors.controlElevationTop,
          backgroundColor: colors.cardFill,
          overflow: "hidden",
        }}
      >
        {props.children}
      </View>
    );
  }
  return <View style={{ gap: isMac() ? 6 : 2 }}>{props.children}</View>;
}

/** One row: on Windows, a WinUI Toolkit SettingsCard; on macOS, a seamless
 * row inside the enclosing `Form(.grouped)` card with a 0.5pt inset hairline. */
export function SettingsCardRow(props: {
  title: string;
  description?: string;
  icon?: string;
  first?: boolean;
  children?: any;
}) {
  const mac = isMac();
  if (mac) {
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
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: 14,
            paddingVertical: 11,
            minHeight: props.description ? 52 : 44,
          }}
        >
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
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13.5, color: colors.textPrimary, lineHeight: 19 }}>{props.title}</Text>
            {props.description ? (
              <Text style={{ fontFamily: FLUENT_FONT, fontSize: 11.5, color: colors.textSecondary, marginTop: 2, lineHeight: 16 }}>{props.description}</Text>
            ) : null}
          </View>
          {props.children}
        </View>
      </View>
    );
  }
  return (
    <FluentCard>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 16,
          paddingVertical: 14,
          minHeight: props.description ? 66 : 52,
        }}
      >
        {props.icon ? (
          <View class="items-center justify-center" style={{ width: 20, height: 20, marginRight: 16 }}>
            <IconImage name={props.icon} size={20} color={colors.textPrimary} />
          </View>
        ) : null}
        <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 0, paddingRight: 16 }}>
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 14, color: colors.textPrimary, lineHeight: 20 }}>{props.title}</Text>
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
export function ToggleCard(props: {
  title: string;
  description?: string;
  icon?: string;
  first?: boolean;
  value: () => boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <SettingsCardRow first={props.first} title={props.title} description={props.description} icon={props.icon}>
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
