import { AlignedText } from "./Alignment";
import { Clipboard, Easing, Text, View, createAnimatedValue, effect, signal } from "nsh";
import { type ChannelEntry } from "../../engine";
import { settings, patchSettings } from "../../settings";
import { speak, stopAll, playback } from "../../tts";
import {
  AnimatedChevron,
  ExpanderChevron,
  FluentButton,
  FluentSpinner,
  IconImage,
  accentColors,
  colors,
  fluentTooltip,
  IconButton,
  WinUISelect,
  radii,
  FLUENT_FONT,
} from "../common";
import { isMac } from "../platform";
import { providerWebsite, ProviderIcon } from "../providerIcons";
import { handle, inputText, run } from "../../core/session";

function friendlyErrorSummary(raw?: string): string {
  const first = (raw ?? "翻译失败").split("\n")[0].trim();
  if (/429|rate\s*limit/i.test(first)) return "请求频率受限 (429)";
  if (/401|403|unauthorized|invalid.*key/i.test(first)) return "凭据无效或无权限";
  if (/5\d\d|bad gateway|service unavailable/i.test(first)) return "服务暂时不可用";
  if (/超时|timeout/i.test(first)) return "请求超时";
  if (/failed to fetch|network|enotfound|econn/i.test(first)) return "网络连接失败";
  return first.replace(/:\s*\{.*\}$/, "").slice(0, 36) || "翻译失败";
}

function CopyAction(props: { text: () => string; name: string; shortcutIndex?: () => number }) {
  const copied = signal(false);
  const copy = async () => {
    const out = props.text();
    if (!out || (await Clipboard.writeText(out)) === "failed") return;
    copied.set(true);
    setTimeout(() => copied.set(false), 1200);
  };
  const tip = () => {
    if (copied()) return "已复制";
    const idx = props.shortcutIndex?.();
    return idx != null && idx < 9 ? `复制译文 (Ctrl+${idx + 1})` : "复制译文";
  };
  return (
    <IconButton
      name={copied() ? "check" : "copy"}
      size={15}
      box={28}
      color={copied() ? colors.systemSuccess : colors.textSecondary}
      tooltip={tip()}
      accessibilityLabel={props.name + "，复制译文"}
      onPress={() => void copy()}
    />
  );
}

let nextSpeaker = 0;
export function SpeakerButton(props: { text: () => string; tag: () => string; label: string; channel?: string; small?: boolean }) {
  const owner = ++nextSpeaker;
  const size = props.small ? 28 : 26;
  const active = () => playback()?.owner === owner && playback()?.state !== "error";
  const loading = () => active() && playback()?.state === "loading";
  const title = () => (active() ? (loading() ? "正在合成，点击取消" : "正在" + props.label + "，点击停止") : props.label);
  return (
    <View
      role="button"
      accessibilityLabel={props.channel ? props.channel + "，" + title() : title()}
      tooltip={fluentTooltip(active() ? title() + " · " + playback()?.detail : title())}
      onPress={() => {
        if (active()) {
          stopAll();
          return;
        }
        const tag = props.tag();
        void speak(props.text().trim(), tag === "auto" ? "en" : tag, owner);
      }}
      class="flex-row items-center justify-center"
      focusVisibleStyle={{ borderWidth: 2, borderColor: colors.focusOuter }}
      style={{
        width: size,
        height: size,
        borderRadius: radii.control,
        backgroundColor: active() ? colors.subtleFillSecondary : "transparent",
      }}
      hoverStyle={{ backgroundColor: colors.subtleFillSecondary }}
      activeStyle={{ backgroundColor: colors.subtleFillTertiary }}
    >
      <If when={active()} else={<IconImage name="speaker" size={16} color={colors.textSecondary} />}>
        <If when={loading()} else={<IconImage name="stop-circle" size={16} color={accentColors().text} />}>
          <FluentSpinner size={14} />
        </If>
      </If>
    </View>
  );
}

/** One channel card modeled after WinUI 3 SettingsExpander:
 * CardBackgroundFillColorDefault header, crisp 1px expanderDivider hairline,
 * and CardBackgroundFillColorSecondary body surface with muxc Expander slide
 * choreography. */
export function ChannelRow(props: { entry: () => ChannelEntry; index?: () => number }) {
  const entry = props.entry;
  const hovered = signal(false);
  const pressed = signal(false);
  const bilingual = () => inputText() + "\n\n" + entry().text;
  const instance = () => settings().providers.find((item) => item.id === entry().id);
  const iconWebsite = () => providerWebsite(instance());

  const busy = () => entry().status === "loading" || entry().status === "streaming";
  const retry = () => (entry().id === "history" ? run(inputText()) : handle()?.start(entry().id));
  const autoOpen = () => entry().status !== "error" && Boolean(entry().text) && !settings().collapsed.includes(entry().id);

  const slideY = createAnimatedValue(0);
  const startOpen = autoOpen();
  const expanded = signal(startOpen);
  const clipH = signal(startOpen ? -1 : 0);
  let contentH = 0;
  let generation = 0;
  const fastOutSlowIn = Easing.bezier(0, 0, 0, 1);
  const macMotion = isMac();
  const appleEase = Easing.bezier(0.22, 1, 0.36, 1);
  const collapseSpline = Easing.bezier(1, 1, 0, 1);
  const expand = () => {
    generation += 1;
    slideY.set(macMotion ? -Math.min(contentH, 16) : -contentH);
    clipH.set(-1);
    expanded.set(true);
    setTimeout(() => {
      slideY.timing(0, { duration: macMotion ? 180 : 333, easing: macMotion ? appleEase : fastOutSlowIn });
    }, 0);
  };
  const collapse = () => {
    generation += 1;
    const ticket = generation;
    clipH.set(contentH);
    setTimeout(() => {
      slideY.timing(macMotion ? -Math.min(contentH, 16) : contentH, {
        duration: macMotion ? 140 : 167,
        easing: macMotion ? appleEase : collapseSpline,
      });
    }, 0);
    expanded.set(false);
    setTimeout(() => {
      if (ticket !== generation) return;
      clipH.set(0);
      slideY.set(0);
    }, macMotion ? 150 : 200);
  };
  const toggleExpanded = () => {
    const id = entry().id;
    if (entry().status === "done" && instance()) {
      const rest = settings().collapsed.filter((x) => x !== id);
      patchSettings({ collapsed: expanded() ? [...rest, id] : rest });
    } else if (expanded()) collapse();
    else expand();
  };

  let autoPrev = startOpen;
  effect(() => {
    const now = autoOpen();
    if (now === autoPrev) return;
    autoPrev = now;
    if (now) expand();
    else collapse();
  });

  const isError = () => entry().status === "error";
  const mac = isMac();

  if (mac) {
    // Native macOS DisclosureGroup card: single continuous rounded surface (no WinUI
    // two-tone drawer split), leading `›`/`⌄` disclosure indicator next to the title,
    // no trailing WinUI divider bar or chevron box, and a 0.5pt inset separator when open.
    return (
      <View
        class="@container"
        style={{
          borderRadius: 12,
          borderCurve: "continuous",
          borderWidth: 0.5,
          borderColor: colors.cardStroke,
          borderTopColor: colors.controlElevationTop,
          backgroundColor: colors.cardFill,
          overflow: "hidden",
          marginBottom: settings().compact ? 6 : 8,
        }}
      >
        <View class="flex-row items-center" style={{ minHeight: settings().compact ? 34 : 38, paddingRight: 8 }}>
          <View
            role="button"
            accessibilityLabel={`${entry().name}译文`}
            accessibilityState={{ expanded: expanded() }}
            class="flex-row items-center"
            style={{
              flex: 1,
              minWidth: 0,
              minHeight: settings().compact ? 34 : 38,
              paddingLeft: 10,
              paddingRight: 8,
              transitionProperty: "colors",
              transitionDuration: "83ms",
            }}
            hoverStyle={{ backgroundColor: colors.subtleFillSecondary }}
            activeStyle={{ backgroundColor: colors.subtleFillTertiary }}
            onMouseEnter={() => hovered.set(true)}
            onMouseLeave={() => {
              hovered.set(false);
              pressed.set(false);
            }}
            onPressDown={() => pressed.set(true)}
            onPressUp={() => pressed.set(false)}
            onPress={toggleExpanded}
          >
            <View class="items-center justify-center" style={{ width: 16, height: 16, marginRight: 6 }}>
              <AnimatedChevron up={() => expanded()} size={11} color={colors.textTertiary} />
            </View>
            <ProviderIcon size={16} explicit={() => instance()?.icon} website={iconWebsite()} name={() => entry().name} />
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, fontWeight: "600", color: colors.textPrimary, marginLeft: 7, flexShrink: 1, numberOfLines: 1 }}>
              {entry().name}
            </Text>
            <If when={entry().status === "loading" || entry().status === "streaming"}>
              <View style={{ marginLeft: 8, width: 13, height: 13 }}>
                <FluentSpinner size={13} />
              </View>
            </If>
            <If when={!expanded() && isError()}>
              <View class="@max-[400px]:hidden flex-row items-center" style={{ marginLeft: 8, gap: 5, flexShrink: 1 }}>
                <IconImage name="error-circle" size={12} color={colors.systemError} />
                <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.systemError, flexShrink: 1, numberOfLines: 1 }}>
                  {friendlyErrorSummary(entry().error)}
                </Text>
              </View>
            </If>
            <View class="flex-1" />
            <If when={settings().showTiming && !isError() && entry().elapsed !== undefined}>
              <Text class="@max-[400px]:hidden" style={{ fontFamily: FLUENT_FONT, color: colors.textTertiary, fontSize: 11, marginRight: 4 }}>
                {entry().cached ? "缓存" : entry().elapsed + " ms"}
              </Text>
            </If>
          </View>
          <If
            when={entry().status === "done"}
            else={
              <If when={entry().id !== "original"}>
                <FluentButton
                  small
                  label={busy() ? "停止" : entry().status === "idle" ? "加载" : "重试"}
                  accessibilityLabel={entry().name + "，" + (busy() ? "停止翻译" : entry().status === "idle" ? "加载" : "重试")}
                  onPress={() => (busy() ? handle()?.cancel(entry().id) : retry())}
                />
              </If>
            }
          >
            <View class="flex-row items-center" style={{ gap: 2 }}>
              <SpeakerButton small label="朗读译文" channel={entry().name} text={() => entry().text} tag={() => handle()?.target() ?? "en"} />
              <If when={entry().id !== "original"}>
                <IconButton
                  name="refresh-ccw"
                  size={14}
                  box={26}
                  color={colors.textSecondary}
                  accessibilityLabel={entry().name + "，重新翻译"}
                  tooltip="重新翻译"
                  onPress={retry}
                />
              </If>
              <CopyAction name={entry().name} text={() => entry().text} shortcutIndex={props.index} />
              <WinUISelect
                triggerIcon="more"
                accessibilityLabel={entry().name + "，更多操作"}
                value={() => ""}
                items={[
                  { value: "both", title: "复制双语" },
                  { value: "source", title: "复制原文" },
                ]}
                onChange={(v) => void Clipboard.writeText(v === "both" ? bilingual() : inputText())}
              />
            </View>
          </If>
        </View>
        {/* DisclosureGroup body: shared surface + 0.5pt inset hairline */}
        <View style={{ height: clipH() < 0 ? undefined : clipH() === 0 ? 0 : clipH(), overflow: "hidden" }}>
          <View
            onLayout={(event: any) => {
              const height = event?.bounds?.size?.height;
              if (height) contentH = height;
            }}
            style={{ transform: [{ translateY: slideY }] }}
          >
            <View style={{ height: 0.5, marginHorizontal: 12, backgroundColor: colors.expanderDivider }} />
            <View
              style={{
                paddingLeft: 14,
                paddingRight: 14,
                paddingTop: settings().compact ? 8 : 10,
                paddingBottom: settings().compact ? 10 : 12,
              }}
            >
              <If
                when={isError()}
                else={
                  <View>
                    <AlignedText entry={entry} />
                    <If when={Boolean(entry().romanization)}>
                      <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12.5, color: colors.textSecondary, lineHeight: 18, marginTop: 8, userSelect: "text" }}>
                        {entry().romanization ?? ""}
                      </Text>
                    </If>
                    <If when={Boolean(entry().sourceRomanization)}>
                      <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textTertiary, lineHeight: 17, marginTop: 4, userSelect: "text" }}>
                        {`原文读音 ${entry().sourceRomanization ?? ""}`}
                      </Text>
                    </If>
                  </View>
                }
              >
                <View class="flex-row items-center justify-between" style={{ gap: 10 }}>
                  <View class="flex-row items-center flex-1" style={{ gap: 8, minWidth: 0 }}>
                    <IconImage name="error-circle" size={15} color={colors.systemError} />
                    <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12.5, color: colors.systemError, lineHeight: 18, userSelect: "text", flexShrink: 1 }}>
                      {entry().error ?? "翻译失败"}
                    </Text>
                  </View>
                  <FluentButton small label="重试" onPress={retry} />
                </View>
              </If>
            </View>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View
      class="@container"
      style={{
        borderRadius: radii.overlay,
        borderWidth: 1,
        borderColor: colors.cardStroke,
        backgroundColor: colors.cardFill,
        overflow: "hidden",
        marginBottom: settings().compact ? 4 : 8,
      }}
    >
      <View class="flex-row items-center" style={{ minHeight: settings().compact ? 34 : 38, paddingRight: 4 }}>
        <View
          role="button"
          accessibilityLabel={`${entry().name}译文`}
          accessibilityState={{ expanded: expanded() }}
          class="flex-row items-center"
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: settings().compact ? 32 : 36,
            paddingLeft: 12,
            paddingRight: 8,
            transitionProperty: "colors",
            transitionDuration: "83ms",
          }}
          hoverStyle={{ backgroundColor: colors.subtleFillSecondary }}
          activeStyle={{ backgroundColor: colors.subtleFillTertiary }}
          onMouseEnter={() => hovered.set(true)}
          onMouseLeave={() => {
            hovered.set(false);
            pressed.set(false);
          }}
          onPressDown={() => pressed.set(true)}
          onPressUp={() => pressed.set(false)}
          onPress={toggleExpanded}
        >
          <ProviderIcon size={16} explicit={() => instance()?.icon} website={iconWebsite()} name={() => entry().name} />
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, fontWeight: "500", color: colors.textPrimary, marginLeft: 8, flexShrink: 1, numberOfLines: 1 }}>
            {entry().name}
          </Text>
          <If when={entry().status === "loading" || entry().status === "streaming"}>
            <View style={{ marginLeft: 8, width: 13, height: 13 }}>
              <FluentSpinner size={13} />
            </View>
          </If>
          <If when={!expanded() && isError()}>
            <View class="@max-[400px]:hidden flex-row items-center" style={{ marginLeft: 8, gap: 5, flexShrink: 1 }}>
              <IconImage name="error-circle" size={12} color={colors.systemError} />
              <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.systemError, flexShrink: 1, numberOfLines: 1 }}>
                {friendlyErrorSummary(entry().error)}
              </Text>
            </View>
          </If>
          <View class="flex-1" />
          <If when={settings().showTiming && !isError() && entry().elapsed !== undefined}>
            <Text class="@max-[400px]:hidden" style={{ fontFamily: FLUENT_FONT, color: colors.textTertiary, fontSize: 11, marginRight: 2 }}>
              {entry().cached ? "缓存" : entry().elapsed + " ms"}
            </Text>
          </If>
        </View>
        <If
          when={entry().status === "done"}
          else={
            <If when={entry().id !== "original"}>
              <View style={{ marginRight: 2 }}>
                <FluentButton
                  small
                  label={busy() ? "停止" : entry().status === "idle" ? "加载" : "重试"}
                  accessibilityLabel={entry().name + "，" + (busy() ? "停止翻译" : entry().status === "idle" ? "加载" : "重试")}
                  onPress={() => (busy() ? handle()?.cancel(entry().id) : retry())}
                />
              </View>
            </If>
          }
        >
          <View class="flex-row items-center" style={{ gap: 1 }}>
            <SpeakerButton small label="朗读译文" channel={entry().name} text={() => entry().text} tag={() => handle()?.target() ?? "en"} />
            <If when={entry().id !== "original"}>
              <IconButton
                name="refresh-ccw"
                size={15}
                box={28}
                color={colors.textSecondary}
                accessibilityLabel={entry().name + "，重新翻译"}
                tooltip="重新翻译"
                onPress={retry}
              />
            </If>
            <CopyAction name={entry().name} text={() => entry().text} shortcutIndex={props.index} />
            <WinUISelect
              triggerIcon="more"
              accessibilityLabel={entry().name + "，更多操作"}
              value={() => ""}
              items={[
                { value: "both", title: "复制双语" },
                { value: "source", title: "复制原文" },
              ]}
              onChange={(v) => void Clipboard.writeText(v === "both" ? bilingual() : inputText())}
            />
          </View>
        </If>
        <View style={{ width: 1, height: 16, backgroundColor: colors.dividerStroke, marginLeft: 5, marginRight: 3 }} />
        <View
          role="button"
          accessibilityLabel={(expanded() ? "收起" : "展开") + entry().name}
          accessibilityState={{ expanded: expanded() }}
          onPress={toggleExpanded}
          hoverStyle={{ backgroundColor: colors.subtleHover }}
          style={{ borderRadius: radii.control }}
        >
          <ExpanderChevron up={() => expanded()} hovered={hovered} pressed={pressed} />
        </View>
      </View>
      {/* Expander body: crisp WinUI 3 CardBackgroundFillColorSecondary + 1px top hairline */}
      <View style={{ height: clipH() < 0 ? undefined : clipH() === 0 ? 0 : clipH(), overflow: "hidden" }}>
        <View
          onLayout={(event: any) => {
            const height = event?.bounds?.size?.height;
            if (height) contentH = height;
          }}
          style={{
            transform: [{ translateY: slideY }],
            backgroundColor: colors.cardFillSecondary,
            borderTopWidth: 1,
            borderTopColor: colors.expanderDivider,
            paddingLeft: 14,
            paddingRight: 14,
            paddingTop: settings().compact ? 8 : 10,
            paddingBottom: settings().compact ? 10 : 12,
          }}
        >
          <If
            when={isError()}
            else={
              <View>
                <AlignedText entry={entry} />
                <If when={Boolean(entry().romanization)}>
                  <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12.5, color: colors.textSecondary, lineHeight: 18, marginTop: 8, userSelect: "text" }}>
                    {entry().romanization ?? ""}
                  </Text>
                </If>
                <If when={Boolean(entry().sourceRomanization)}>
                  <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textTertiary, lineHeight: 17, marginTop: 4, userSelect: "text" }}>
                    {`原文读音 ${entry().sourceRomanization ?? ""}`}
                  </Text>
                </If>
              </View>
            }
          >
            <View class="flex-row items-center justify-between" style={{ gap: 10 }}>
              <View class="flex-row items-center flex-1" style={{ gap: 8, minWidth: 0 }}>
                <IconImage name="error-circle" size={15} color={colors.systemError} />
                <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12.5, color: colors.systemError, lineHeight: 18, userSelect: "text", flexShrink: 1 }}>
                  {entry().error ?? "翻译失败"}
                </Text>
              </View>
              <FluentButton small label="重试" onPress={retry} />
            </View>
          </If>
        </View>
      </View>
    </View>
  );
}
