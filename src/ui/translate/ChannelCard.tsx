import { AlignedText } from "./Alignment";
import { Clipboard, Easing, Text, View, createAnimatedValue, effect, signal } from "nsh";
import { type ChannelEntry } from "../../engine";
import { settings, patchSettings } from "../../settings";
import { speak, stopAll, playback } from "../../tts";
import { ExpanderChevron, FluentSpinner, IconImage, accentColors, colors, metrics, FLUENT_FONT } from "../common";
import { providerWebsite, ProviderIcon } from "../providerIcons";
import { handle, inputText, run } from "../../core/session";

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

let nextSpeaker = 0;
export function SpeakerButton(props: { text: () => string; tag: () => string; label: string; small?: boolean }) {
  const owner = ++nextSpeaker;
  const size = props.small ? 22 : 26;
  const active = () => playback()?.owner===owner && playback()?.state!=="error";
  const loading = () => active() && playback()?.state==="loading";
  const title = () => active() ? (loading() ? "正在合成，点击取消" : "正在"+props.label+"，点击停止") : props.label;
  return <View role="button" accessibilityLabel={title()} tooltip={active() ? title()+" · "+playback()?.detail : title()}
      onPress={() => {
        if (active()) { stopAll(); return; }
        const tag = props.tag();
        void speak(props.text().trim(), tag === "auto" ? "en" : tag, owner);
      }}
      class="flex-row items-center justify-center"
      style={{ minWidth:size, height:size, borderRadius:4, gap:4,
        backgroundColor:active()?colors.subtleFillSecondary:"transparent" }}
      hoverStyle={{backgroundColor:colors.subtleFillSecondary}}
      activeStyle={{backgroundColor:colors.subtleFillTertiary}}>
      <If when={active()} else={<IconImage name="speaker" size={props.small?14:15} color={colors.textSecondary}/>}>
        <If when={loading()} else={<View style={{width:10,height:10,borderRadius:2,backgroundColor:accentColors().text}}/>}>
          <FluentSpinner size={13}/>
        </If>
        <If when={props.small}>
          <Text style={{color:accentColors().text,fontSize:12,paddingRight:4}}>{loading()?"合成中":"朗读中"}</Text>
        </If>
      </If>
    </View>;
}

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
export function ChannelRow(props: { entry: () => ChannelEntry }) {
  const entry = props.entry;
  const hovered = signal(false);
  const pressed = signal(false);
  const more = signal(false);
  const bilingual = () => inputText() + "\n\n" + entry().text;
  const instance = () => settings().providers.find((item) => item.id === entry().id);
  const iconWebsite = () => providerWebsite(instance());

  // The automation watches whether the row has text: text streaming in
  // opens the body; a channel that fails never opens on its own — its
  // error stays a one-line header hint until the row is unfolded by hand.
  const busy = () => entry().status === "loading" || entry().status === "streaming";
  const autoOpen = () => entry().status !== "error" && Boolean(entry().text) && !settings().collapsed.includes(entry().id);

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
    const id=entry().id;
    if (entry().status==="done" && instance()) {
      const rest=settings().collapsed.filter(x=>x!==id);
      patchSettings({collapsed:expanded()?[...rest,id]:rest});
    } else if (expanded()) collapse();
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

  return (
    <View
      class="@container"
      style={{
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.cardStroke,
        backgroundColor: colors.cardFill,
        marginBottom: settings().compact ? 3 : 8,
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
        <If when={settings().showTiming && entry().elapsed !== undefined}>
          <Text class="@max-[400px]:hidden" style={{color:colors.textTertiary,fontSize:11}}>{entry().cached ? "缓存" : entry().elapsed+" ms"}</Text>
        </If>
        <If when={entry().id !== "original"}>
          <View role="button" accessibilityLabel={entry().name+(busy()?"停止":"请求")} style={{paddingHorizontal:8,paddingVertical:6}}
              onPress={() => busy() ? handle()?.cancel(entry().id) : entry().id === "history" ? run(inputText()) : handle()?.start(entry().id)}>
            <Text style={{fontSize:12,color:accentColors().text}}>{busy()?"停止":entry().status==="idle"?"加载":entry().status==="done"?"重译":"重试"}</Text>
          </View>
        </If>
        <If when={entry().status === "done"}>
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
            when={entry().status === "error"}
            else={
              <View>
                <AlignedText entry={entry}/>
                <If when={Boolean(entry().romanization)}>
                  <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12.5, color: colors.textSecondary, lineHeight: 18, marginTop: 8, userSelect: "text" }}>{entry().romanization ?? ""}</Text>
                </If>
                <If when={Boolean(entry().sourceRomanization)}>
                  <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textTertiary, lineHeight: 17, marginTop: 4, userSelect: "text" }}>{`原文读音 ${entry().sourceRomanization ?? ""}`}</Text>
                </If>
                {/* Only completed results can be spoken or copied. */}
                <If when={entry().status === "done"}>
                <View class="flex-row items-center" style={{ marginTop: 6, marginLeft: -6, gap: 2 }}>
                  <SpeakerButton small label="朗读译文" text={() => entry().text} tag={() => handle()?.target() ?? "en"} />
                  <View role="button" accessibilityLabel={entry().name+"更多操作"} accessibilityState={{expanded:more()}}
                    onPress={()=>more.set(!more())} style={{paddingHorizontal:8,paddingVertical:4}}>
                    <Text style={{fontSize:12,color:colors.textSecondary}}>更多</Text>
                  </View>
                </View>
                <If when={more()}>
                  <View class="flex-row items-center" style={{gap:12,paddingTop:6}}>
                    <View role="button" accessibilityLabel="复制双语" onPress={()=>{void Clipboard.writeText(bilingual());more.set(false);}}>
                      <Text style={{fontSize:12,color:accentColors().text}}>复制双语</Text>
                    </View>
                    <View role="button" accessibilityLabel="复制原文" onPress={()=>{void Clipboard.writeText(inputText());more.set(false);}}>
                      <Text style={{fontSize:12,color:accentColors().text}}>复制原文</Text>
                    </View>
                  </View>
                </If>
                </If>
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
