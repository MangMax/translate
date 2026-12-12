import { Text, View } from "nsh";
import { LANGUAGES, languageName } from "../../languages";
import { FLUENT_FONT, FluentCard, FluentTextBox, FluentToggle, IconImage, WinUISelect, colors } from "../common";
import { icon } from "../icons";

/** A WinUI TextBox, shared with the translation panel. */
export function TextBox(props: {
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

export function LanguageMenu(props: { value: () => string; onSelect: (tag: string) => void }) {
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
export function SettingsGroup(props: { children?: any }) {
  return <View style={{ gap: 2 }}>{props.children}</View>;
}

/** One row = one card — PowerToys' SettingsCard content model: a 20px glyph,
 * then title plus caption description at the left, the control at the right.
 * Measured on the running app: left padding 16, a 4px gap glyph→text. */
export function SettingsCardRow(props: { title: string; description?: string; icon?: string; children?: any; last?: boolean }) {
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
export function ToggleCard(props: { title: string; description?: string; icon?: string; value: () => boolean; onChange: (value: boolean) => void; last?: boolean }) {
  return (
    <SettingsCardRow last={props.last} title={props.title} description={props.description} icon={props.icon}>
      <FluentToggle label={props.title} value={props.value} onChange={props.onChange} />
    </SettingsCardRow>
  );
}

export function GroupLabel(props: { text: string }) {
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
