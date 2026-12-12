import { phoneticControl, PhoneticButton } from "./translate/Phonetics";
import { alignmentSource } from "./translate/Alignment";
import { playback } from "../tts";
import { importImage, invalidateImage } from "../core/images";
import { replacementSource, transNotice, transSeed } from "../state";
import { Sys } from "app-native";
import { actions } from "../core/actions";
import { action } from "../core/session";
import { Clipboard, Scroll, Text, View, effect, keymap, signal, untracked } from "nsh";
import { Input } from "nsh/base";
import { translate, type ChannelEntry } from "../engine";
import { resolveTarget } from "../languages";
import { settings } from "../settings";
import { WinUISelect, FluentButton, Entrance, FluentProgressBar, IconButton, IconImage, LanguagePicker, accentColors, colors, metrics, FLUENT_FONT } from "./common";
import { fromTag, toTag, inputText, handle, run, schedule, clearDraft, seedDraft } from "../core/session";
import { storageWarning } from "../settings";
import { ChannelRow, SpeakerButton } from "./translate/ChannelCard";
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
  const comparison=alignmentSource();
  const contextVisible=()=>comparison.sourceStart()>=0 && comparison.fits((settings().compact ? 64 : inputZoneHeight())-20);
  const phonetics=phoneticControl();
  const replacePending=signal<{original:string;output:string}|null>(null);
  effect(() => { replacementSource(); replacePending.set(null); });
  const answer=()=>handle()?.entries().find(row=>row.status==="done")?.text;
  const canReplace=()=>Boolean(answer() && replacementSource() && replacementSource()===inputText());
  const replace = async () => {
    const original=inputText(),output=answer();
    if(!output || !canReplace()) return;
    const pending=replacePending();
    if(!pending || pending.original!==original || pending.output!==output) {
      const next={original,output};
      replacePending.set(next);
      setTimeout(()=>{if(replacePending()===next)replacePending.set(null);},3500);
      return;
    }
    replacePending.set(null);
    replacementSource.set("");
    try { await Sys.replaceSelection(original,output); }
    catch (e) { transNotice.set(String(e)); }
  };
  effect(()=>keymap.bind("ctrl+shift+enter",()=>void replace(),{when:"always",overFocused:true}));
  effect(() => keymap.bind("shift+enter", () => run(inputText()), { when: "always", overFocused: true }));

  effect(() => {
    const off = Array.from({length:9}, (_,i) => keymap.bind("ctrl+"+(i+1), () => {
      const row=handle()?.entries()[i];
      if (row?.status==="done") void Clipboard.writeText(row.text);
    }, { when:"always", overFocused:true }));
    return () => off.forEach(remove=>remove());
  });
  // Ctrl+Enter copies the highest-priority completed result.
  effect(() => {
    try {
      return keymap.bind("ctrl+enter", () => {
        const h = untracked(() => handle());
        const out = h?.entries().find(row => row.status === "done")?.text;
        if (out) void Clipboard.writeText(out);
      }, {when:"always",overFocused:true});
    } catch {
      return undefined;
    }
  });

  effect(() => {
    const value = props.seed?.() ?? "";
    if (value) untracked(() => {seedDraft(value); transSeed.set("");});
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

  /** Whether the "no channels" error line replaces the card list: a run
   * whose entries never materialized. Kept as a plain closure so the If
   * below re-evaluates it as one small binding. */
  const channelsMissing = () => {
    const h = handle();
    return h != null && h.entries().length === 0 && h.error() != null;
  };

  return (
    <View class="flex-1" style={{ backgroundColor: "transparent" }} onFileDrop={event=>{
      replacementSource.set("");
      void importImage(event.files[0]?.file ?? undefined,event.uris[0]);
    }}>
      {/* Input zone: the chromeless CmdPal search-row shape — transparent
          text on the LayerOnAcrylic surface, no focus border ever (the caret
          is the focus), a hairline at the bottom. Text starts 20px in like
          the palette's search row; the action buttons sit in the row's own
          air, aligned with the first line, never overlapping the text. */}
      <View onMouseMove={comparison.move} onMouseLeave={comparison.leave} style={{ backgroundColor: colors.layerOnAcrylic, borderBottomWidth: 1, borderBottomColor: colors.dividerStroke, position: "relative", zIndex: 1, height: settings().compact ? 64 : inputZoneHeight() }}>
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
            invalidateImage();
            replacementSource.set("");
            inputText.set(e.value);
            schedule(e.value);
          }}
          pasteMaxSize={12*1024*1024}
          onPaste={event => {
            if (event.tooLarge.length) {transNotice.set("图片超过 12 MB");return;}
            if (event.files.length || event.uris.length) {
              replacementSource.set("");
              void importImage(event.files[0],event.uris[0]);
            }
          }}
          style={{
            position: "absolute",
            left: 20,
            right: 0,
            top: 12,
            height: (settings().compact ? 64 : inputZoneHeight()) - 24,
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
        <View style={{pointerEvents:"none",position:"absolute",left:20,top:12,right:42,bottom:9,overflow:"hidden"}}>
          <Text onTextLayout={comparison.layout} style={{position:"absolute",left:0,right:0,opacity:0.005,
            fontFamily:FLUENT_FONT,fontSize:metrics.fontBody,lineHeight:20}}>{inputText()}</Text>
          <If when={comparison.hovering()}>
            <Text style={{fontFamily:FLUENT_FONT,fontSize:metrics.fontBody,lineHeight:20,color:colors.textSecondary}}>{contextVisible()?inputText().slice(0,comparison.sourceStart()):""}<Text style={{color:accentColors().text,backgroundColor:colors.subtleFillTertiary}}>{comparison.sentence()}</Text>{contextVisible()?inputText().slice(comparison.sourceStart()+comparison.sentence().length):""}</Text>
          </If>
        </View>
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
                replacementSource.set("");
                invalidateImage();
                clearDraft();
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
        <If when={!settings().compact}><SplitterInputHeight /></If>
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
        <PhoneticButton control={phonetics}/>
        <View class="flex-1" />
        <WinUISelect subtle accessibilityLabel="翻译动作" minWidth={64} popupWidth={152} items={actions} value={action}
          onChange={next=>{ action.set(next); if (inputText().trim()) run(inputText()); }} />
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
          includeAuto
          subtle
          value={() => effectiveTarget()}
          onSelect={(tag) => {
            toTag.set(tag);
            if (inputText().trim()) run(inputText());
          }}
        />
      </View>

      <If when={!!phonetics.answer()}>
        <View class="flex-row items-center" style={{paddingHorizontal:18,paddingBottom:6,gap:8}}>
          <Text style={{fontSize:11,color:colors.textTertiary}}>AI · IPA</Text>
          <Text class="flex-1" style={{fontSize:14,color:phonetics.failed()?colors.systemError:colors.textPrimary,userSelect:"text"}}>{phonetics.answer()}</Text>
          <IconButton name="close" size={12} box={22} accessibilityLabel="关闭音标" onPress={phonetics.close}/>
        </View>
      </If>
      <If when={playback()?.state==="error"}>
        <Text accessibilityLiveRegion="polite" style={{color:colors.systemError,fontSize:12,marginHorizontal:14}}>{playback()?.detail}</Text>
      </If>
      <If when={Boolean(storageWarning())}>
        <Text style={{ color: colors.systemError, marginHorizontal: 14 }}>{storageWarning()}</Text>
      </If>
      <If when={canReplace()}>
        <View class="flex-row items-center" style={{paddingHorizontal:14,gap:8}}>
          <FluentButton small label={replacePending()?"确认替换":"替换选区"} onPress={()=>void replace()}/>
          <Text style={{fontSize:11,color:colors.textSecondary}}>Ctrl+Shift+Enter · 首个完整译文</Text>
        </View>
      </If>
      <If when={!settings().incremental}>
        <View style={{ marginHorizontal: 14 }}><FluentButton small accent label="翻译  Shift+Enter" onPress={() => run(inputText())} /></View>
      </If>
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
