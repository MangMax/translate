import { phoneticControl, PhoneticButton } from "./translate/Phonetics";
import { alignmentSource } from "./translate/Alignment";
import { playback } from "../tts";
import { importImage, invalidateImage } from "../core/images";
import { dropdownRequest, replacementSource, transNotice, transSeed } from "../state";
import { closeDropdown } from "./DropdownWindow";
import { Sys } from "app-native";
import { actions } from "../core/actions";
import { action } from "../core/session";
import { Clipboard, Scroll, Text, View, effect, keymap, signal, untracked } from "nsh";
import { Input } from "nsh/base";
import { type ChannelEntry } from "../engine";
import { resolveTarget } from "../languages";
import { settings } from "../settings";
import { screenshotTranslate } from "../flows";
import {
  WinUISelect,
  FluentButton,
  FluentInfoBar,
  Entrance,
  FluentProgressBar,
  IconButton,
  IconImage,
  LanguagePicker,
  accentColors,
  colors,
  fluentTooltip,
  metrics,
  radii,
  FLUENT_FONT,
} from "./common";
import { fromTag, toTag, inputText, handle, run, schedule, clearDraft, seedDraft } from "../core/session";
import { storageWarning } from "../settings";
import { ChannelRow, SpeakerButton } from "./translate/ChannelCard";
import { formatShortcut, isMac } from "./platform";

export interface TranslatePanelProps {
  /** External text to translate; changes re-seed the input. */
  seed?: () => string;
}

// The draggable height includes the source tools for a single line.
const inputZoneHeight = signal(84);
const INPUT_ZONE_MIN = 66;
const INPUT_ZONE_MAX = 300;

/** The splitter under the input zone: a 9px grab strip straddling the
 * hairline, resizing the input zone with a vertical drag. */
function SplitterInputHeight() {
  const hovered = signal(false);
  const dragging = signal(false);
  let baseHeight = 84;
  let baseY = 0;
  return (
    <View
      accessibilityLabel="调整输入区高度"
      accessibilityHint="上下拖拽调整输入区高度"
      role="adjustable"
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onStartShouldSetResponder={() => true}
      onResponderGrant={(e: { pageY: number }) => {
        dragging.set(true);
        baseHeight = untracked(() => inputZoneHeight());
        baseY = e.pageY;
      }}
      onResponderMove={(e: { pageY: number }) => {
        const next = baseHeight + (e.pageY - baseY);
        inputZoneHeight.set(Math.min(INPUT_ZONE_MAX, Math.max(INPUT_ZONE_MIN, Math.round(next))));
      }}
      onResponderRelease={() => dragging.set(false)}
      onResponderTerminate={() => dragging.set(false)}
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: -4,
        height: 9,
        zIndex: 3,
        cursor: "row-resize",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <View
        style={{
          width: 48,
          height: 3,
          borderRadius: 2,
          backgroundColor: dragging() ? accentColors().defaultFill : colors.controlStrokeStrong,
          opacity: hovered() || dragging() ? 1 : 0,
          transitionProperty: "opacity",
          transitionDuration: "83ms",
        }}
      />
    </View>
  );
}

export function TranslatePanel(props: TranslatePanelProps) {
  const comparison = alignmentSource();
  const zoneHeight = () => (settings().compact ? INPUT_ZONE_MIN : inputZoneHeight());
  const lineCount = signal(1);
  const inputFocused = signal(false);
  // Reuse spare input space for the tools. Keep the full editor viewport for
  // wrapped text, and give its hover overlay exactly the same bounds.
  const editorHeight = () => {
    if (!inputText()) return zoneHeight() - 24;
    const preferred = zoneHeight() - 46;
    const limit = zoneHeight() - 16;
    return Math.min(limit, Math.max(preferred, lineCount() * 20 + 4));
  };
  const contextVisible = () => comparison.sourceStart() >= 0 && comparison.fits(editorHeight());
  const phonetics = phoneticControl();
  const replacePending = signal<{ original: string; output: string } | null>(null);
  effect(() => {
    replacementSource();
    replacePending.set(null);
  });
  const answer = () => handle()?.entries().find((row) => row.status === "done")?.text;
  const canReplace = () => Boolean(answer() && replacementSource() && replacementSource() === inputText());
  const replaceHint = () =>
    replacePending()
      ? "再次点击确认替换选区 · Ctrl+Shift+Enter"
      : "用首个完整译文替换选区，需再次确认 · Ctrl+Shift+Enter";
  const replace = async () => {
    const original = inputText();
    const output = answer();
    if (!output || !canReplace()) return;
    const pending = replacePending();
    if (!pending || pending.original !== original || pending.output !== output) {
      const next = { original, output };
      replacePending.set(next);
      setTimeout(() => {
        if (replacePending() === next) replacePending.set(null);
      }, 3500);
      return;
    }
    replacePending.set(null);
    replacementSource.set("");
    try {
      await Sys.replaceSelection(original, output);
    } catch (e) {
      transNotice.set(String(e));
    }
  };
  effect(() => keymap.bind("ctrl+shift+enter", () => void replace(), { when: "always", overFocused: true }));
  effect(() => keymap.bind("shift+enter", () => run(inputText()), { when: "always", overFocused: true }));

  effect(() => {
    const off = Array.from({ length: 9 }, (_, i) =>
      keymap.bind(
        "ctrl+" + (i + 1),
        () => {
          const row = handle()?.entries()[i];
          if (row?.status === "done") void Clipboard.writeText(row.text);
        },
        { when: "always", overFocused: true },
      ),
    );
    return () => off.forEach((remove) => remove());
  });
  // Ctrl+Enter copies the highest-priority completed result.
  effect(() => {
    try {
      return keymap.bind(
        "ctrl+enter",
        () => {
          const h = untracked(() => handle());
          const out = h?.entries().find((row) => row.status === "done")?.text;
          if (out) void Clipboard.writeText(out);
        },
        { when: "always", overFocused: true },
      );
    } catch {
      return undefined;
    }
  });

  effect(() => {
    const value = props.seed?.() ?? "";
    if (value) untracked(() => { seedDraft(value); transSeed.set(""); });
  });

  const effectiveTarget = () => {
    const h = handle();
    if (h) return h.target();
    if (toTag() !== "auto") return toTag();
    return resolveTarget("en", settings().ownLanguage, settings().foreignLanguage);
  };

  const effectiveSource = () => {
    const h = handle();
    if (h && h.source() !== "auto") return h.source();
    return fromTag();
  };

  const loading = () => {
    const h = handle();
    return h != null && (h.status() === "loading" || h.status() === "streaming");
  };

  const channelsMissing = () => {
    const h = handle();
    return h != null && h.entries().length === 0 && h.error() != null;
  };

  const swapLanguages = () => {
    const source = effectiveSource();
    const targetValue = effectiveTarget();
    if (source !== "auto") {
      fromTag.set(targetValue);
      toTag.set(source);
    } else {
      // Source is still auto without a detection yet: toggle target between ownLanguage and foreignLanguage.
      const own = settings().ownLanguage;
      const foreign = settings().foreignLanguage;
      toTag.set(targetValue === own ? foreign : own);
    }
    if (inputText().trim()) run(inputText());
  };

  const pasteAndTranslate = async () => {
    try {
      const clip = await Clipboard.readText();
      if (clip && clip.trim()) {
        replacementSource.set("");
        invalidateImage();
        seedDraft(clip);
      }
    } catch {
      // Clipboard unavailable.
    }
  };

  const mac = isMac();
  const charCount = () => inputText().trim().length;
  const screenshotKeyHint = () => settings().hotkeys.screenshot ? formatShortcut(settings().hotkeys.screenshot) : "";
  const copyShortcutHint = () => formatShortcut("ctrl+enter");

  return (
    <View
      class="flex-1"
      style={{ backgroundColor: "transparent" }}
      onFileDrop={(event) => {
        replacementSource.set("");
        void importImage(event.files[0]?.file ?? undefined, event.uris[0]);
      }}
    >
      {/* Input zone:
          - Windows: edge-to-edge subtle acrylic band with bottom accent focus line.
          - macOS: inset continuous-corner rounded glass card with uniform macOS focus ring. */}
      <View
        style={
          mac
            ? {
                marginHorizontal: 14,
                marginTop: 4,
                marginBottom: 4,
                borderRadius: 12,
                borderCurve: "continuous",
                backgroundColor: inputFocused() ? colors.controlInputActive : colors.controlInputFill,
                borderWidth: inputFocused() ? 1 : 0.5,
                borderColor: inputFocused() ? accentColors().defaultFill : colors.cardStroke,
                borderTopColor: inputFocused() ? accentColors().defaultFill : colors.controlElevationTop,
                position: "relative",
                zIndex: 1,
              }
            : {
                backgroundColor: colors.layerOnAcrylic,
                borderBottomWidth: 1,
                borderBottomColor: inputFocused() ? accentColors().defaultFill : colors.dividerStroke,
                position: "relative",
                zIndex: 1,
              }
        }
      >
        <View
          onMouseMove={comparison.move}
          onMouseLeave={comparison.leave}
          style={{ height: inputText() ? editorHeight() + 12 : zoneHeight() - 1 }}
        >
          <Input
            accessibilityLabel="要翻译的文本"
            value={inputText()}
            placeholder="输入文本、粘贴内容或拖入图片…"
            multiline
            autoCorrect={false}
            autoCapitalize="none"
            autoFocus
            submitBehavior="newline"
            onFocus={() => {
              if (dropdownRequest()?.ownerId === "translate") closeDropdown();
              inputFocused.set(true);
            }}
            onBlur={() => inputFocused.set(false)}
            onChange={(e: { value: string }) => {
              invalidateImage();
              replacementSource.set("");
              inputText.set(e.value);
              schedule(e.value);
            }}
            pasteMaxSize={12 * 1024 * 1024}
            onPaste={(event) => {
              if (event.tooLarge.length) {
                transNotice.set("图片超过 12 MB");
                return;
              }
              if (event.files.length || event.uris.length) {
                replacementSource.set("");
                void importImage(event.files[0], event.uris[0]);
              }
            }}
            style={{
              position: "absolute",
              left: 16,
              right: 0,
              top: 12,
              height: editorHeight(),
              fontFamily: FLUENT_FONT,
              fontSize: metrics.fontBody,
              lineHeight: 20,
              paddingLeft: 0,
              paddingRight: 42,
              paddingTop: 0,
              paddingBottom: 0,
              color: comparison.hovering() ? "transparent" : colors.textPrimary,
              placeholderColor: colors.textSecondary,
              backgroundColor: "transparent",
              borderWidth: 0,
            }}
          />
          <View style={{ pointerEvents: "none", position: "absolute", left: 16, top: 12, right: 42, height: editorHeight(), overflow: "hidden" }}>
            <Text
              onTextLayout={(event) => {
                comparison.layout(event);
                lineCount.set(event.lines.length);
              }}
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                opacity: 0.005,
                fontFamily: FLUENT_FONT,
                fontSize: metrics.fontBody,
                lineHeight: 20,
              }}
            >
              {inputText()}
            </Text>
            <If when={comparison.hovering()}>
              <Text style={{ fontFamily: FLUENT_FONT, fontSize: metrics.fontBody, lineHeight: 20, color: colors.textSecondary }}>
                {contextVisible() ? inputText().slice(0, comparison.sourceStart()) : ""}
                <Text style={{ color: accentColors().text, backgroundColor: colors.subtleFillTertiary }}>{comparison.sentence()}</Text>
                {contextVisible() ? inputText().slice(comparison.sourceStart() + comparison.sentence().length) : ""}
              </Text>
            </If>
          </View>
        </View>
        <If when={Boolean(inputText())}>
          <View style={{ position: "absolute", right: 10, top: 9 }}>
            <IconButton
              name="close"
              size={13}
              box={26}
              color={colors.textSecondary}
              accessibilityLabel="清空"
              tooltip="清空原文"
              onPress={() => {
                replacementSource.set("");
                invalidateImage();
                clearDraft();
              }}
            />
          </View>
          <View class="flex-row items-center" style={{ paddingHorizontal: 14, paddingBottom: 7, gap: 4 }}>
            <SpeakerButton label="朗读原文" text={inputText} tag={effectiveSource} />
            <View class="flex-1 flex-row items-center">
              <PhoneticButton control={phonetics} />
            </View>
            <If when={charCount() > 0}>
              <Text style={{ fontFamily: FLUENT_FONT, fontSize: 11, color: colors.textTertiary, marginRight: 4 }}>
                {`${charCount()} 字符`}
              </Text>
            </If>
            <If when={canReplace()}>
              <View
                role="button"
                class="flex-row items-center"
                accessibilityLabel={replacePending() ? "确认替换选区" : "替换选区"}
                accessibilityHint={replaceHint()}
                tooltip={fluentTooltip(replaceHint())}
                onPress={() => void replace()}
                style={{
                  height: 26,
                  gap: 5,
                  paddingHorizontal: 8,
                  borderRadius: radii.control,
                  backgroundColor: replacePending() ? colors.subtleFillSecondary : "transparent",
                }}
                hoverStyle={{ backgroundColor: colors.subtleFillSecondary }}
                activeStyle={{ backgroundColor: colors.subtleFillTertiary }}
                focusVisibleStyle={{ borderWidth: 2, borderColor: colors.focusOuter }}
              >
                <IconImage
                  name={replacePending() ? "check" : "key-enter"}
                  size={13}
                  color={replacePending() ? accentColors().text : colors.textSecondary}
                />
                <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: replacePending() ? accentColors().text : colors.textSecondary }}>
                  {replacePending() ? "确认替换" : "替换选区"}
                </Text>
              </View>
            </If>
            <If when={!settings().incremental}>
              <FluentButton small accent label="翻译" tooltip="开始翻译 (Shift+Enter)" onPress={() => run(inputText())} />
            </If>
          </View>
        </If>
        <If when={loading()}>
          <View style={{ position: "absolute", left: 0, right: 0, bottom: -1 }}>
            <FluentProgressBar />
          </View>
        </If>
        <If when={!settings().compact}>
          <SplitterInputHeight />
        </If>
      </View>

      {/* Language & action toolbar */}
      <View class="flex-row items-center" style={{ height: mac ? 36 : 38, paddingHorizontal: mac ? 12 : 8 }}>
        <LanguagePicker
          includeAuto
          subtle
          accessibilityLabel="选择源语言"
          value={effectiveSource}
          onSelect={(tag) => {
            fromTag.set(tag);
            if (inputText().trim()) run(inputText());
          }}
        />
        <IconButton
          name="swap"
          size={14}
          compact
          accessibilityLabel="交换语言"
          tooltip={effectiveSource() === "auto" ? "切换目标语言" : "交换源语言与目标语言"}
          color={colors.textSecondary}
          onPress={swapLanguages}
        />
        <LanguagePicker
          includeAuto
          subtle
          accessibilityLabel="选择目标语言"
          value={effectiveTarget}
          onSelect={(tag) => {
            toTag.set(tag);
            if (inputText().trim()) run(inputText());
          }}
        />
        <View class="flex-1" />
        <WinUISelect
          subtle
          leadingIcon="sparkle"
          alwaysShowIcon
          emphasized={() => action() !== "translate"}
          accessibilityLabel="翻译动作"
          popupWidth={160}
          items={actions}
          value={action}
          onChange={(next) => {
            action.set(next);
            if (inputText().trim()) run(inputText());
          }}
        />
      </View>

      <If when={playback()?.state === "error"}>
        <View style={{ marginHorizontal: 14, marginBottom: 6 }}>
          <FluentInfoBar compact severity="error" message={playback()?.detail ?? "朗读失败"} />
        </View>
      </If>
      <If when={Boolean(storageWarning())}>
        <View style={{ marginHorizontal: 14, marginBottom: 6 }}>
          <FluentInfoBar compact severity="error" message={storageWarning()} />
        </View>
      </If>

      {/* Results area: If/Each granularity avoids rebuilding scroll views on stream deltas */}
      <If
        when={handle() === null}
        else={
          <Entrance distance={6} duration={180} style={{ flex: 1 }}>
            <Scroll
              class="flex-1"
              accessibilityLabel="翻译结果"
              role="region"
              accessibilityLiveRegion="polite"
              onScroll={() => {
                if (dropdownRequest()?.ownerId === "translate") closeDropdown();
              }}
            >
              <View style={{ paddingHorizontal: 14, paddingTop: 2, paddingBottom: 14 }}>
                <If when={channelsMissing()}>
                  <FluentInfoBar
                    severity="error"
                    message={handle()?.error() ?? "没有可用的翻译渠道"}
                    style={{ marginTop: 6 }}
                  />
                </If>
                <Each of={handle()?.entries() ?? []} key={(entry: ChannelEntry) => entry.id}>
                  {(entry: () => ChannelEntry, index: () => number) => <ChannelRow entry={entry} index={index} />}
                </Each>
              </View>
            </Scroll>
          </Entrance>
        }
      >
        <View class="flex-1 items-center justify-center" style={{ paddingHorizontal: 24, paddingBottom: 24 }}>
          <View
            class="items-center justify-center"
            style={{
              width: 48,
              height: 48,
              borderRadius: 24,
              backgroundColor: colors.cardFill,
              borderWidth: 1,
              borderColor: colors.cardStroke,
            }}
          >
            <IconImage name="translate" size={22} color={colors.textTertiary} />
          </View>
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: metrics.fontBody, color: colors.textSecondary, marginTop: 12 }}>
            输入或粘贴文本即译
          </Text>
          <View class="flex-row items-center" style={{ marginTop: 14, gap: 8 }}>
            <FluentButton small accent icon="clipboard-paste" label="粘贴并翻译" onPress={() => void pasteAndTranslate()} />
            <FluentButton
              small
              icon="screenshot"
              label="截图翻译"
              tooltip={screenshotKeyHint() ? `快捷键 ${screenshotKeyHint()}` : "框选屏幕文字并翻译"}
              onPress={() => void screenshotTranslate()}
            />
          </View>
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 11.5, color: colors.textTertiary, marginTop: 12 }}>
            {`支持拖入或粘贴图片识别 · ${copyShortcutHint()} 复制首条译文`}
          </Text>
        </View>
      </If>
    </View>
  );
}
