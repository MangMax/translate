// The one translation surface: input at the top, a quiet language row under
// it, the result filling the rest. The result zone carries the primary
// translation first — with its pronunciation when the provider reports one,
// speaker buttons for both texts, an opt-in sentence-by-sentence view, and
// the comparison rows of the other channels the user flagged. Its state
// lives in module scope because the window hides on blur and the panel
// remounts on every summon — losing a half-typed sentence to a focus slip
// is exactly what a translation tool must never do.
import { Clipboard, Easing, Scroll, Text, View, createAnimatedValue, effect, keymap, signal, untracked } from "nsh";
import { Input } from "nsh/base";
import { translate, type ChannelEntry, type TranslationHandle } from "../engine";
import { resolveTarget } from "../languages";
import { schemaOf } from "../providers/catalog";
import { settings } from "../settings";
import { speak, stopAll, ttsActive } from "../tts";
import { Entrance, ExpanderChevron, FluentProgressBar, FluentSpinner, IconButton, IconImage, LanguagePicker, accentColors, colors, metrics, FLUENT_FONT } from "./common";
import { ProviderIcon } from "./providerIcons";

export interface TranslatePanelProps {
  /** External text to translate; changes re-seed the input. */
  seed?: () => string;
}

/** Default height of the input zone: three lines of body text plus the
 * row's vertical air. The divider under it drags to resize it — the
 * splitter pattern of every Windows multi-pane app — so this is a signal
 * rather than a constant; dragging changes the layout directly, there is
 * nothing animated about a drag in progress. */
const inputZoneHeight = signal(80);
const INPUT_ZONE_MIN = 64;
const INPUT_ZONE_MAX = 300;

// Session state, surviving the window's hide/show cycle: the draft, the
// language pair, the live translation handle and the seed watermark that
// keeps a repeat summon of the same text from re-translating it.
const inputText = signal("");
const fromTag = signal("auto");
const toTag = signal("auto");
const handle = signal<TranslationHandle | null>(null);
let lastSeed = "";
let runId = 0;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

function CopyAction(props: { text: () => string; iconOnly?: boolean }) {
  const copied = signal(false);
  const copy = () => {
    const out = props.text();
    if (!out) return;
    void Clipboard.writeText(out);
    copied.set(true);
    setTimeout(() => copied.set(false), 1200);
  };
  if (props.iconOnly) {
    return (
      <View
        role="button"
        accessibilityLabel="复制"
        onPress={copy}
        class="items-center justify-center"
        style={{ width: 24, height: 24, borderRadius: 4 }}
        hoverStyle={{ backgroundColor: colors.subtleFillSecondary }}
        activeStyle={{ backgroundColor: colors.subtleFillTertiary }}
      >
        <IconImage name={copied() ? "check" : "copy"} size={13} color={copied() ? colors.systemSuccess : colors.textTertiary} />
      </View>
    );
  }
  return (
    <View
      role="button"
      accessibilityLabel="复制译文"
      onPress={copy}
      class="flex-row items-center justify-center"
      style={{
        height: 24,
        paddingHorizontal: 8,
        borderRadius: 4,
        backgroundColor: "transparent",
        transitionProperty: "background-color",
        transitionDuration: "83ms",
      }}
      hoverStyle={{ backgroundColor: colors.subtleFillSecondary }}
      activeStyle={{ backgroundColor: colors.subtleFillTertiary }}
    >
      <IconImage name="copy" size={14} color={copied() ? colors.systemSuccess : colors.textSecondary} />
      <Text style={{ fontFamily: FLUENT_FONT, fontSize: metrics.fontCaption, color: copied() ? colors.systemSuccess : colors.textSecondary, marginLeft: 6 }}>
        {copied() ? "已复制" : "复制"}
      </Text>
    </View>
  );
}

/** A speaker button: press speaks, press again stops. The icon flips to the
 * muted shape while anything plays, in accent when this very press started
 * it — the only feedback a one-shot button can give. */
function SpeakerButton(props: { text: () => string; tag: () => string; label: string; small?: boolean }) {
  const size = props.small ? 22 : 26;
  const active = () => ttsActive();
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      onPress={() => {
        const text = props.text().trim();
        if (active()) {
          stopAll();
          return;
        }
        if (!text) return;
        const tag = props.tag();
        void speak(text, tag === "auto" ? "en" : tag);
      }}
      class="items-center justify-center"
      style={{
        width: size,
        height: size,
        borderRadius: 4,
        transitionProperty: "background-color",
        transitionDuration: "83ms",
      }}
      hoverStyle={{ backgroundColor: colors.subtleFillSecondary }}
      activeStyle={{ backgroundColor: colors.subtleFillTertiary }}
    >
      <IconImage name={active() ? "speaker-mute" : "speaker"} size={props.small ? 14 : 15} color={active() ? accentColors().defaultFill : colors.textSecondary} />
    </View>
  );
}

/** The splitter under the input zone: a 9px grab strip straddling the
 * hairline, resizing the input zone with a vertical drag. The claim is
 * direction-aware (vertical moves only, so horizontal sweeps keep reaching
 * the pickers below), and the grip pill fades in on hover — the same
 * affordance Windows multi-pane apps give their dividers. */
function SplitterInputHeight() {
  const hovered = signal(false);
  const dragging = signal(false);
  let baseHeight = 80;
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
  const cancelCurrent = () => {
    runId += 1;
    untracked(() => handle())?.cancel();
  };

  const run = (text: string) => {
    cancelCurrent();
    const trimmed = text.trim();
    if (!trimmed) {
      handle.set(null);
      return;
    }
    const from = untracked(() => fromTag());
    const to = untracked(() => toTag());
    handle.set(
      translate({
        text: trimmed,
        from: from === "auto" ? undefined : from,
        to: to === "auto" ? undefined : to,
      }),
    );
  };

  const schedule = (text: string) => {
    if (debounceTimer) clearTimeout(debounceTimer);
    if (!settings().incremental) return;
    debounceTimer = setTimeout(() => run(text), 380);
  };

  // Ctrl+Enter copies the translation; the footer hints the chord.
  effect(() => {
    try {
      return keymap.bind("ctrl+enter", () => {
        const out = untracked(() => handle())?.output();
        if (out) void Clipboard.writeText(out);
      });
    } catch {
      return undefined;
    }
  });

  // Re-seed when the seed signal changes (a new selection arrived). The
  // watermark is module-scope: summoning the window again with the same
  // text must not restart a finished translation.
  effect(() => {
    const value = props.seed?.() ?? "";
    if (value && value !== lastSeed) {
      lastSeed = value;
      inputText.set(value);
      run(value);
    }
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

  /** One channel card: brand icon and name in the header, the channel's own
   * translation in the body with its pronunciation, speaker and the
   * sentence-by-sentence reading when the provider aligned the segments.
   * Every channel is equal — the cards sit in priority order and the first
   * success is what the footer attributes; there is no primary/secondary
   * split anywhere in the surface. The card itself is the toolkit
   * SettingsExpander's shape: overlay radius, card fill, hairline stroke,
   * and a small gap of air between channels.
   *
   * Cards collapse to their header: a failed channel folds by default (its
   * error peeks truncated in the header), a live channel opens itself the
   * moment text streams in. The expand/collapse motion mirrors the muxc
   * Expander reverse-engineering of the settings page: expansion slides
   * the body down from -height to 0 over 333ms fast-out-slow-in inside a
   * clip already at full height, collapse slides it down and out over
   * 167ms and collapses the row at 200ms. */
  function ChannelRow(props: { entry: () => ChannelEntry }) {
    const entry = props.entry;
    const hovered = signal(false);
    const pressed = signal(false);
    const pairsOn = signal(false);
    const instance = () => settings().providers.find((item) => item.id === entry().id);
    const schema = () => {
      const found = instance();
      return found ? schemaOf(found.kind) : undefined;
    };
    const iconWebsite = () => {
      const branded = schema()?.website;
      if (schema()?.type !== "ai") return branded;
      const endpoint = (instance()?.fields.endpoint ?? "").trim();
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

    // The automation watches whether the row has text: text streaming in
    // opens the body; a channel that fails never opens on its own — its
    // error stays a one-line header hint until the row is unfolded by hand.
    const autoOpen = () => Boolean(entry().text);

    // The expand/collapse mechanism, the settings expander's miniaturized:
    // the body stays mounted inside a height clip reporting its natural
    // height through onLayout; clipH -1 means the clip follows the content
    // (fully open), 0 fully closed.
    const slideY = createAnimatedValue(0);
    const startOpen = autoOpen();
    const expanded = signal(startOpen);
    const clipH = signal(startOpen ? -1 : 0);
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
      if (expanded()) collapse();
      else expand();
    };

    // The automation: the entry decides whether the body is worth showing —
    // opening when text streams in, folding when the channel fails. A
    // manual toggle lives only until the entry next changes its answer.
    let autoPrev = startOpen;
    effect(() => {
      const now = autoOpen();
      if (now === autoPrev) return;
      autoPrev = now;
      if (now) expand();
      else collapse();
    });

    const pairs = () => entry().sentences;
    const showPairs = () => pairsOn() && pairs() && pairs()!.length > 1;
    return (
      <View
        class="@container"
        style={{
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.cardStroke,
          backgroundColor: colors.cardFill,
          marginBottom: 8,
        }}
      >
        <View
          role="button"
          accessibilityLabel={`${entry().name}译文`}
          accessibilityState={{ expanded: expanded() }}
          class="flex-row items-center"
          style={{
            minHeight: 32,
            paddingLeft: 10,
            paddingRight: 8,
            borderRadius: 8,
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
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary, marginLeft: 8 }}>{entry().name}</Text>
          {/* The channel's own progress: a small accent arc spinning while
              the request is in flight — visible even collapsed, where it is
              the only hint that work is happening. */}
          <If when={entry().status === "loading" || entry().status === "streaming"}>
            <View style={{ marginLeft: 8, width: 13, height: 13 }}>
              <FluentSpinner size={13} />
            </View>
          </If>
          <If when={!expanded() && entry().status === "error"}>
            {/* The collapsed error hint is a convenience, not a necessity —
                the full error lives one expand away in the body. Container
                query, calibrated against the measured chrome: card content
                is the panel width − 34pt (scroll padding 28, card border 2,
                row padding 18, minus what the border box gives back), so
                below a panel width of ~434pt the row is too crowded for it
                (icon, name, spinner, copy, chevron ≈ 200pt fixed) and the
                hint hides, leaving the header its essential elements. The
                panel minimum is 360pt, so the query's whole 360–434 range
                is reachable — verified live and in cq_probe.test.tsx, where
                a hidden-by-query node leaves the layout tree entirely. */}
            <Text class="@max-[400px]:hidden" style={{ fontFamily: FLUENT_FONT, fontSize: 11, color: colors.systemError, marginLeft: 8, flexShrink: 1, numberOfLines: 1 }}>
              {(entry().error ?? "翻译失败").split("\n")[0]}
            </Text>
          </If>
          <View class="flex-1" />
          <If when={Boolean(entry().text)}>
            <CopyAction iconOnly text={() => entry().text} />
          </If>
          <ExpanderChevron up={() => expanded()} hovered={hovered} pressed={pressed} />
        </View>
        <View style={{ height: clipH() < 0 ? undefined : clipH() === 0 ? 0 : clipH(), overflow: "hidden" }}>
          <View
            onLayout={(event: any) => {
              const height = event?.bounds?.size?.height;
              if (height) contentH = height;
            }}
            style={{ transform: [{ translateY: slideY }], paddingLeft: 12, paddingRight: 12, paddingBottom: 12, paddingTop: 4 }}
          >
            {/* Everything structural in this body is If/Each: ternaries and
                function calls rebuild their whole subtree on every streamed
                chunk — the flicker this layout exists to kill. The text
                nodes inside update in place as the entry changes. */}
            <If
              when={entry().status === "error" && !entry().text}
              else={
                <View>
                  <If
                    when={Boolean(showPairs())}
                    else={
                      <Text style={{ fontFamily: FLUENT_FONT, fontSize: 14, color: colors.textPrimary, lineHeight: 21, userSelect: "text" }}>{entry().text}</Text>
                    }
                  >
                    {/* The sentence-aligned view: source over target, the
                        target dimmer — the eye scans the source it knows and
                        drops to the translation when it needs it. */}
                    <View style={{ marginTop: 4 }}>
                      <Each of={pairs() ?? []} key={(pair: { source: string; target: string }) => pair.source + "" + pair.target}>
                        {(pair: () => { source: string; target: string }) => (
                          <View style={{ marginBottom: 12 }}>
                            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13.5, color: colors.textPrimary, lineHeight: 20, userSelect: "text" }}>{pair().source}</Text>
                            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textSecondary, lineHeight: 19, marginTop: 1, userSelect: "text" }}>{pair().target}</Text>
                          </View>
                        )}
                      </Each>
                    </View>
                  </If>
                  <If when={Boolean(entry().romanization)}>
                    <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12.5, color: colors.textSecondary, lineHeight: 18, marginTop: 8, userSelect: "text" }}>{entry().romanization ?? ""}</Text>
                  </If>
                  <If when={Boolean(entry().sourceRomanization)}>
                    <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textTertiary, lineHeight: 17, marginTop: 4, userSelect: "text" }}>{`原文读音 ${entry().sourceRomanization ?? ""}`}</Text>
                  </If>
                  {/* The row's own actions: speak its words, flip to the
                      sentence-by-sentence reading when segments aligned. */}
                  <View class="flex-row items-center" style={{ marginTop: 6, marginLeft: -6, gap: 2 }}>
                    <SpeakerButton small label="朗读译文" text={() => entry().text} tag={() => handle()?.target() ?? "en"} />
                    <If when={Boolean(pairs() && pairs()!.length > 1)}>
                    <View
                      role="button"
                      accessibilityLabel="逐句对照"
                      accessibilityState={pairsOn() ? { pressed: true } : undefined}
                      onPress={() => pairsOn.set(!pairsOn())}
                      class="flex-row items-center justify-center"
                      style={{
                        height: 22,
                        paddingHorizontal: 7,
                        borderRadius: 4,
                        backgroundColor: pairsOn() ? colors.subtleFillSecondary : "transparent",
                        transitionProperty: "background-color",
                        transitionDuration: "83ms",
                      }}
                      hoverStyle={{ backgroundColor: colors.subtleFillSecondary }}
                      activeStyle={{ backgroundColor: colors.subtleFillTertiary }}
                    >
                      <IconImage name="columns" size={13} color={pairsOn() ? accentColors().defaultFill : colors.textSecondary} />
                      <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: pairsOn() ? accentColors().defaultFill : colors.textSecondary, marginLeft: 4 }}>对照</Text>
                      </View>
                    </If>
                  </View>
                </View>
              }
            >
              <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.systemError, lineHeight: 17, userSelect: "text" }}>{entry().error ?? "翻译失败"}</Text>
            </If>
          </View>
        </View>
      </View>
    );
  }

  /** Whether the "no channels" error line replaces the card list: a run
   * whose entries never materialized. Kept as a plain closure so the If
   * below re-evaluates it as one small binding. */
  const channelsMissing = () => {
    const h = handle();
    return h != null && h.entries().length === 0 && h.error() != null;
  };

  return (
    <View class="flex-1" style={{ backgroundColor: "transparent" }}>
      {/* Input zone: the chromeless CmdPal search-row shape — transparent
          text on the LayerOnAcrylic surface, no focus border ever (the caret
          is the focus), a hairline at the bottom. Text starts 20px in like
          the palette's search row; the action buttons sit in the row's own
          air, aligned with the first line, never overlapping the text. */}
      <View style={{ backgroundColor: colors.layerOnAcrylic, borderBottomWidth: 1, borderBottomColor: colors.dividerStroke, position: "relative", zIndex: 1, height: inputZoneHeight() }}>
        <Input
          accessibilityLabel="要翻译的文本"
          value={inputText()}
          placeholder="输入或粘贴要翻译的文本…"
          multiline
          autoCorrect={false}
          autoCapitalize="none"
          autoFocus
          submitBehavior="newline"
          onChange={(e: { value: string }) => {
            inputText.set(e.value);
            schedule(e.value);
          }}
          onPaste={() => {
            setTimeout(() => run(inputText()), 60);
          }}
          style={{
            position: "absolute",
            left: 20,
            right: 0,
            top: 12,
            height: inputZoneHeight() - 24,
            fontFamily: FLUENT_FONT,
            fontSize: metrics.fontBody,
            lineHeight: 20,
            paddingLeft: 0,
            paddingRight: 42,
            paddingTop: 0,
            paddingBottom: 0,
            color: colors.textPrimary,
            placeholderColor: colors.textSecondary,
            backgroundColor: "transparent",
            borderWidth: 0,
          }}
        />
        {/* The actions live in the bottom-right corner, stacked vertically:
            the corner a horizontal top-right pair used to waste. The input's
            right padding always reserves their column, so text never flows
            beneath them and nothing jumps when they appear. */}
        <If when={Boolean(inputText())}>
          <View style={{ position: "absolute", right: 8, bottom: 8, gap: 2 }}>
            <SpeakerButton label="朗读原文" text={() => inputText()} tag={() => effectiveSource()} />
            <IconButton
              name="close"
              size={13}
              box={26}
              accessibilityLabel="清空"
              onPress={() => {
                inputText.set("");
                cancelCurrent();
                stopAll();
                handle.set(null);
              }}
            />
          </View>
        </If>
        <If when={loading()}>
          <View style={{ position: "absolute", left: 0, right: 0, bottom: -1 }}>
            <FluentProgressBar />
          </View>
        </If>
        {/* The splitter: a 9px-tall grab strip straddling the bottom
            hairline, like the sidebar divider of every multi-pane Windows
            app. It claims vertical drags and resizes the input zone between
            64 and 300 points; the centered grip pill appears on hover so the
            affordance reads before the first click. */}
        <SplitterInputHeight />
      </View>

      {/* The language row: quiet text pickers with the swap between them.
          The subtle picker's own 8px inset plus the row's 12px puts the
          label text at x=20 — the same edge the input text starts at. */}
      <View class="flex-row items-center" style={{ height: 36, paddingHorizontal: 12 }}>
        <LanguagePicker
          includeAuto
          subtle
          value={() => effectiveSource()}
          onSelect={(tag) => {
            fromTag.set(tag);
            if (inputText().trim()) run(inputText());
          }}
        />
        <View class="flex-1" />
        <IconButton
          name="swap"
          accessibilityLabel="交换语言"
          onPress={() => {
            const source = effectiveSource();
            const targetValue = effectiveTarget();
            if (source === "auto") return;
            fromTag.set(targetValue);
            toTag.set(source);
            if (inputText().trim()) run(inputText());
          }}
        />
        <View class="flex-1" />
        <LanguagePicker
          subtle
          value={() => effectiveTarget()}
          onSelect={(tag) => {
            toTag.set(tag);
            if (inputText().trim()) run(inputText());
          }}
        />
      </View>

      {/* The result fills everything else. GRANULARITY IS LOAD-BEARING:
          this area is structured with If/Each, never a ternary or function
          call reading entries() — those JSX scopes re-run whole on every
          streaming chunk, rebuilding the scroll view, replaying the
          entrance and remounting every channel card several times a second
          (measured: the whole result zone flickered while text streamed).
          Each keeps rows keyed by channel id, so a streaming update touches
          exactly the one text node that changed. */}
      <If
        when={handle() === null}
        else={
          <Entrance distance={6} duration={180} style={{ flex: 1 }}>
            <Scroll class="flex-1" accessibilityLabel="翻译结果" role="region" accessibilityLiveRegion="polite">
              {/* Cards insets 14px: their left edge lands under the language
                  labels at x=20 (12 row padding + 8 subtle-picker inset −
                  the picker's own glyph offset), one continuous margin line
                  down the surface. */}
              <View style={{ paddingHorizontal: 14, paddingTop: 10, paddingBottom: 12 }}>
                <If when={channelsMissing()}>
                  <Text style={{ fontFamily: FLUENT_FONT, fontSize: metrics.fontBody, color: colors.systemError, lineHeight: 22, userSelect: "text", marginTop: 10 }}>
                    {handle()?.error() ?? "没有可用的翻译渠道"}
                  </Text>
                </If>
                <Each of={handle()?.entries() ?? []} key={(entry: ChannelEntry) => entry.id}>
                  {(entry: () => ChannelEntry) => <ChannelRow entry={entry} />}
                </Each>
              </View>
            </Scroll>
          </Entrance>
        }
      >
        <View class="flex-1 items-center justify-center" style={{ paddingBottom: 32 }}>
          <IconImage name="translate" size={28} color={colors.textTertiary} />
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: metrics.fontBody, color: colors.textTertiary, marginTop: 12 }}>
            输入或粘贴文本即译
          </Text>
        </View>
      </If>

    </View>
  );
}
