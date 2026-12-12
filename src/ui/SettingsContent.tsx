import { ReadingPage } from "./settings/ReadingPage";
import { Scroll, Text, View, keymap, signal } from "nsh";
import { createAnimatedValue, createMotion, effect } from "nsh";
import { useDropdownKeys } from "./DropdownWindow";
import { settings } from "../settings";
import { capturingHotkey } from "../state";
import { FLUENT_FONT, FluentTextBox, IconImage, accentColors, colors, motionTokens, radii } from "./common";
import { icon } from "./icons";
import { GeneralPage } from "./settings/GeneralPage";
import { ChannelsPage } from "./settings/ChannelsPage";
import { addChannelOpen, AddChannelDialogContent } from "./settings/AddChannelDialog";
import { HotkeyCaptureDialog } from "./settings/HotkeyDialog";
export { validateHotkey, keystrokeKeys } from "./settings/HotkeyDialog";

// ---------- Frame ----------

type PageId = "general" | "channels" | "reading";

function NavItem(props: { page: PageId; current: () => PageId; icon: string; label: string; compact?: boolean; onSelect: (page: PageId) => void }) {
  // The closure must read the signal inside the reactive style/text
  // evaluation — capturing `current() === page` once here freezes it.
  const selected = () => props.current() === props.page;
  const hovered = signal(false);
  const pressed = signal(false);
  // XAML's state map: unselected rides transparent → secondary (hover) →
  // tertiary (pressed); selected rests at secondary and inverts the ramp —
  // tertiary on hover, back to secondary pressed. SubtleFill alphas, dark:
  // secondary 0.059, tertiary 0.039.
  const fill = () => {
    const secondary = colors.subtleFillSecondary;
    const tertiary = colors.subtleFillTertiary;
    if (selected()) {
      if (pressed()) return secondary;
      if (hovered()) return tertiary;
      return secondary;
    }
    if (pressed()) return tertiary;
    if (hovered()) return secondary;
    return "transparent";
  };
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={{ selected: selected() }}
      onPress={() => props.onSelect(props.page)}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => {
        hovered.set(false);
        pressed.set(false);
      }}
      onPressDown={() => pressed.set(true)}
      onPressUp={() => pressed.set(false)}
      class="flex-row items-center"
      style={{
        height: 36,
        borderRadius: radii.control,
        // NavigationViewItemButtonMargin = 4,2 verbatim (themeresources
        // line 228): the fill starts 4px in from the pane's edge — pixel-
        // confirmed on PowerToys where the gap scans 12px total only
        // because the raw capture includes 8px of invisible window frame.
        // The rows stride 40px (36 + 2 + 2).
        marginHorizontal: 4,
        marginVertical: 2,
        backgroundColor: fill(),
        transitionProperty: "colors",
        transitionDuration: motionTokens.colorDuration,
        transitionTimingFunction: motionTokens.colorEase,
      }}
    >
      {/* The 40px icon box of the XAML template, the glyph centered in it;
          the label follows the box with no extra margin. */}
      <View class="items-center justify-center" style={{ width: 40, height: 36 }}>
        <IconImage name={props.icon} size={16} color={colors.textPrimary} />
      </View>
      {props.compact ? null : (
        <Text
          style={{
            fontFamily: FLUENT_FONT,
            fontSize: 14,
            // NavigationViewItemPresenter verbatim: every state — Selected
            // included — keeps FontWeight Normal; only the foreground brush
            // changes (NavigationView_themeresources.xaml, the Selected
            // visual state sets no FontWeight). The pill and the fill carry
            // the emphasis, not the type.
            fontWeight: "normal",
            color: colors.textPrimary,
          }}
        >
          {props.label}
        </Text>
      )}
    </View>
  );
}

const PAGE_TITLES: Record<PageId, string> = {
  general: "通用",
  channels: "翻译渠道",
  reading: "阅读与 AI",
};
const PAGE_ORDER: PageId[] = ["general", "channels", "reading"];

/** The settings search index: every searchable row with its page and a
 * few keywords, mirroring what PowerToys' AutoSuggestBox surfaces. */
const SEARCH_INDEX: Array<{ page: PageId; title: string; caption: string; keywords: string }> = [
  { page:"general", title:"隐私与朗读", caption:"行为", keywords:"本地 无痕 图标 语音 朗读" },
  { page:"general", title:"截图取词", caption:"截图识别", keywords:"视觉模型 OCR 图片 复制 语言" },
  { page: "general", title: "我的语言", caption: "翻译语言", keywords: "语言 翻译 language own" },
  { page: "general", title: "外语", caption: "翻译语言", keywords: "语言 外语 foreign" },
  { page: "general", title: "划词翻译", caption: "快捷键", keywords: "划词 选中 快捷键 hotkey selection" },
  { page: "general", title: "输入翻译", caption: "快捷键", keywords: "输入 快捷键 hotkey input" },
  { page: "general", title: "截图翻译", caption: "快捷键", keywords: "截图 ocr 快捷键 hotkey screenshot" },
  { page: "general", title: "本机 OCR 引擎", caption: "截图识别", keywords: "模型 下载 文字识别 图像 paddle small tiny windows ocr" },
  { page: "general", title: "朗读声音", caption: "隐私与朗读", keywords: "模型 tts ai 发音 音标 语音 合成" },
  { page: "general", title: "保留换行", caption: "截图识别", keywords: "ocr 换行 linebreak" },
  { page: "general", title: "开机自动启动", caption: "行为", keywords: "启动 开机 launch startup" },
  { page: "general", title: "输入时实时翻译", caption: "行为", keywords: "实时 增量 incremental" },
  { page: "general", title: "渠道调度", caption: "翻译方式", keywords: "并行 优先 按需 超时" },
  { page: "reading", title: "翻译历史", caption: "历史", keywords: "收藏 保留 清理" },
  { page: "reading", title: "阅读外观", caption: "外观", keywords: "主题 浅色 深色 字号 紧凑" },
  { page: "reading", title: "自定义 AI 动作", caption: "术语表", keywords: "提示词 导入 导出" },
  { page: "channels", title: "Google 翻译", caption: "翻译渠道", keywords: "谷歌 google 免费 channel" },
  { page: "channels", title: "DeepL", caption: "翻译渠道", keywords: "deepl key 密钥" },
  { page: "channels", title: "百度翻译", caption: "翻译渠道", keywords: "baidu 百度 appid 密钥" },
  { page: "channels", title: "AI 渠道", caption: "翻译渠道", keywords: "ai openai anthropic gemini deepseek ollama 模型 自定义" },
];

/** PowerToys' TitleBar search: an AutoSuggestBox-styled text box with the
 * Find glyph pinned at its right edge. The results flyout itself renders
 * at the root of the window (SettingsSearchResults) — inside the titlebar
 * row it would paint UNDER the content area, because siblings paint in
 * tree order and no z-index can lift a grandchild past a later cousin. */
function SettingsSearch(props: { query: () => string; onQuery: (value: string) => void }) {
  return (
    <View style={{ width: 460, position: "relative" }}>
      <FluentTextBox
        width={460}
        value={props.query}
        placeholder="搜索设置"
        onChange={props.onQuery}
        paddingRight={32}
      />
      {/* AutoSuggestBox QueryIcon: the Find glyph centered in a 32px cell
          at the box's right edge, in TextFillColorSecondary. */}
      <View class="items-center justify-center" style={{ position: "absolute", right: 1, top: 1, width: 32, height: 30, pointerEvents: "none" }}>
        <IconImage name="search" size={16} color={colors.textSecondary} />
      </View>
    </View>
  );
}

/** NavigationView's selection indicator, reimplemented frame-exact from the
 * microsoft-ui-xaml source (NavigationView.cpp PlayIndicatorAnimations).
 * WinUI plays two composition animations — an outgoing and an incoming
 * indicator — whose math overlaps so precisely that the pair reads as one
 * bar. The per-frame edge positions reduce to three keyframes on a single
 * element with transformOrigin "top":
 *
 * - total duration 600ms, with a StepEasing (IsFinalStepSingleFrame) jump
 *   at exactly 200ms — the centerAnim/posAnim step;
 * - phase 1 (0..200ms): the near edge pins at the old item while the far
 *   edge stretches toward the new one. Scale runs 1 → 1+D/16 on
 *   c_frame1 = bezier(0.9, 0.1, 1.0, 0.2) — a fast-in curve;
 * - phase 2 (200..600ms): the far edge pins at the new item's resting edge
 *   while the near edge slides onto it. Scale runs back 1+D/16 → 1 on
 *   c_frame2 = bezier(0.1, 0.9, 0.2, 1.0) — a fast-out curve;
 * - moving down: translateY holds still in phase 1 and slides in phase 2;
 *   moving up: it slides in phase 1 and holds in phase 2 — the mirror image,
 *   exactly as the centerAnim flips 0↔dimension in the source.
 *
 * The outgoing indicator's opacity fade never becomes visible: the incoming
 * indicator renders the same accent color at the same position beneath it. */
function indicatorKeyframes(fromPos: number, toPos: number): { ty: any[]; scale: any[] } {
  const distance = Math.abs(toPos - fromPos);
  // scaleAnim's peak: |to - from| / dimension + 1, dimension = 16px height.
  const stretch = 1 + distance / 16;
  const frame1 = [0.9, 0.1, 1.0, 0.2]; // c_frame1point1/2, into the step
  const frame2 = [0.1, 0.9, 0.2, 1.0]; // c_frame2point1/2, out of the step
  const step = 200 / 600;
  const scale = [
    { offset: 0, value: 1, easing: frame1 },
    { offset: step, value: stretch, easing: frame2 },
    { offset: 1, value: 1 },
  ];
  const ty =
    toPos > fromPos
      ? [
          // Down: the top edge pins through the stretch, then slides.
          { offset: 0, value: fromPos, easing: "linear" },
          { offset: step, value: fromPos, easing: frame2 },
          { offset: 1, value: toPos },
        ]
      : [
          // Up: the top edge slides with the stretch, then pins.
          { offset: 0, value: fromPos, easing: frame1 },
          { offset: step, value: toPos, easing: "linear" },
          { offset: 1, value: toPos },
        ];
  return { ty, scale };
}

export function SettingsContent() {
  // The dropdown's keyboard navigation lives here, in the owning window:
  // the popup is a non-activating shell that never holds the focus, so
  // the keys land in this keymap — XAML's input-only popup arrangement.
  useDropdownKeys("settings");
  const page = signal<PageId>("general");
  // The content scroll container, handed to the channels page: the drag
  // auto-scroll drives it imperatively while the cursor rests at an edge.
  const scrollRefBox = { current: null as any, offsetY: 0 as number | undefined };
  const pillTop = createAnimatedValue(0);
  const pillScale = createAnimatedValue(1);
  // The rest position the last animation settled at, in item units (0, 1,
  // 2): animations restart from a settled rest - NavigationView itself snaps
  // to the last rest when a new selection interrupts mid-flight.
  let restIndex = 0;
  effect(() => {
    const next = PAGE_ORDER.indexOf(page());
    if (next === restIndex) return;
    // Each item strides 40px (36 of height + 2 of margin on either side).
    const frames = indicatorKeyframes(restIndex * 40, next * 40);
    restIndex = next;
    setTimeout(() => {
      pillTop.keyframes(frames.ty, { duration: 600 });
      pillScale.keyframes(frames.scale, { duration: 600 });
    }, 0);
  });
  const selectPage = (next: PageId) => {
    if (next === page()) return;
    page.set(next);
    motion.reset();
    void motion.play({
      keyframes: { opacity: [0, 1], translateY: [10, 0] },
      duration: 240,
      easing: "easeOut",
    });
  };
  // Content pages enter with a soft rise — recomputed on every switch.
  const motion = createMotion({ initial: { opacity: 1, translateY: 0 } });
  // PowerToys' NavigationView pane is adaptive: ExpandedModeThresholdWidth
  // 1007 (ShellPage.xaml) — wider windows get the full 320px pane, narrower
  // ones the 48px compact strip of icon-only items.
  const winWidth = signal(1100);
  const compact = () => winWidth() < 1007;
  // The search box's text, lifted here so the results flyout can render at
  // the root of the window — above the content area it must overlay.
  const searchQuery = signal("");
  const searchMatches = () => {
    const text = searchQuery().trim().toLowerCase();
    if (!text) return [];
    return SEARCH_INDEX.filter((entry) => `${entry.title} ${entry.caption} ${entry.keywords}`.toLowerCase().includes(text)).slice(0, 8);
  };
  return (
    <View
      class="flex-1"
      style={{ backgroundColor: "transparent", position: "relative" }}
      onLayout={(e: any) => {
        const width = e?.bounds?.size?.width;
        if (width && Math.abs(width - winWidth()) > 1) winWidth.set(width);
      }}
    >
      {/* PowerToys' custom TitleBar control (ShellPage.xaml): a 48px strip
          above everything, the app icon and name at the left inside a 16px
          inset, the settings search box centered in the window. The whole
          strip is the drag region; the host's caption buttons overlay its
          right end. */}
      <View class="flex-row items-center" desktop={{ windowDrag: true }} style={{ height: 48, paddingHorizontal: 16 }}>
        <View class="flex-row items-center" style={{ width: 320 }}>
          <IconImage name="translate" size={16} color={colors.textSecondary} />
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary, marginLeft: 8 }}>翻译</Text>
        </View>
        <View class="flex-1 items-center">
          <View desktop={{ windowDrag: false }}>
            <SettingsSearch query={() => searchQuery()} onQuery={(value) => searchQuery.set(value)} />
          </View>
        </View>
        {/* Balance spacer matching the logo zone so the box centers on the
            window; the caption buttons overlay whatever sits under them. */}
        <View style={{ width: 320 }} />
      </View>
      <View class="flex-1 flex-row">
      {/* NavigationView left pane */}
      <View style={{ width: compact() ? 48 : 320 }}>
        <View style={{ marginTop: 8, position: "relative" }}>
          {/* The shared selection pill: positioned once at the first item,
              driven by the two-phase stretch choreography above. */}
          <View
            style={{
              position: "absolute",
              // 3px wide, 16px tall, hugging the item's own left edge:
              // the XAML indicator sits at the fill's edge inside a
              // zero-offset wrapper grid (NavigationView_themeresources
              // lines 600-603), pixel-confirmed on PowerToys at x12-14
              // under the fill edge x12. Item margin 4 keeps them adjacent.
              left: 4,
              top: 12,
              width: 3,
              height: 16,
              borderRadius: 2,
              backgroundColor: accentColors().defaultFill,
              transformOrigin: "top",
              transform: [{ translateY: pillTop }, { scaleY: pillScale }],
            }}
          />
          <NavItem page="general" current={() => page()} icon="settings" label="通用" compact={compact()} onSelect={selectPage} />
          <NavItem page="channels" current={() => page()} icon="swap" label="翻译渠道" compact={compact()} onSelect={selectPage} />
          <NavItem page="reading" current={()=>page()} icon="history" label="阅读与 AI" compact={compact()} onSelect={selectPage}/>
        </View>
      </View>
      {/* Content area: PowerToys's settings window is one continuous
          Mica surface — no layer fill, no boundary hairline; the cards
          alone carry the elevation. */}
      <View class="flex-1">
        <Scroll
          class="flex-1"
          ref={(ref: any) => (scrollRefBox.current = ref)}
          onScroll={(e: any) => {
            // The drag auto-scroll needs the live offset — measure() does
            // not report it, and scrollTo is absolute.
            scrollRefBox.offsetY = e.offset.y;
          }}
        >
          <View style={[motion.style, { paddingHorizontal: 20, paddingTop: 8, alignItems: "center" }]}>
            {/* PowerToys SettingsPageControl: the page column is capped at
                PageMaxWidth 1000 (App.xaml line 71) and centers inside wide
                windows — measured on the real app, the cards sit 114px in
                from the pane edge at 1220px content width, exactly the
                (1220-1000)/2+20 centering math. */}
            <View style={{ width: "100%", maxWidth: 1000 }}>
              <Text style={{ fontFamily: FLUENT_FONT, fontSize: 28, fontWeight: "600", color: colors.textPrimary, marginBottom: 24 }}>
                {PAGE_TITLES[page()]}
              </Text>
              {page() === "general" ? <GeneralPage /> : page()==="reading" ? <ReadingPage/> : <ChannelsPage scrollRefBox={scrollRefBox} />}
            </View>
          </View>
        </Scroll>
      </View>
      </View>
      {/* The hotkey capture dialog, modal over the whole window — PowerToys'
          ContentDialog idiom: keys are pressed, not typed. */}
      {capturingHotkey() ? (
        <HotkeyCaptureDialog
          hotkey={capturingHotkey()!}
          label={{ selection: "划词翻译", input: "输入翻译", screenshot: "截图翻译", extract: "截图取词" }[capturingHotkey()!]}
        />
      ) : null}
      {/* The add-channel picker, same overlay idiom: rendered at the root so
          its absolute fill covers the window instead of clipping to the
          scroll column it was opened from. */}
      {addChannelOpen() ? <AddChannelDialogContent /> : null}
      {/* The AutoSuggestBox results flyout, painted last so nothing covers
          it: a MenuFlyout-styled surface centered under the search box. */}
      {searchMatches().length > 0 ? (
        <View
          style={{
            position: "absolute",
            top: 42,
            left: Math.max(16, (winWidth() - 460) / 2),
            width: 460,
            borderRadius: radii.overlay,
            borderWidth: 1,
            borderColor: colors.flyoutStroke,
            backgroundColor: colors.flyoutFill,
            paddingVertical: 4,
            boxShadow: [
              { x: 0, y: 8, blur: 24, color: "rgba(0,0,0,0.28)" },
              { x: 0, y: 2, blur: 6, color: "rgba(0,0,0,0.20)" },
            ],
          }}
        >
          {searchMatches().map((entry) => (
            <View
              role="button"
              accessibilityLabel={entry.title}
              class="flex-row items-center"
              style={{
                marginHorizontal: 5,
                marginVertical: 2,
                paddingHorizontal: 11,
                paddingVertical: 8,
                borderRadius: radii.control,
                transitionProperty: "colors",
                transitionDuration: motionTokens.fasterDuration,
                transitionTimingFunction: motionTokens.colorEase,
              }}
              hoverStyle={{ backgroundColor: colors.subtleFillSecondary }}
              onPress={() => {
                selectPage(entry.page);
                searchQuery.set("");
              }}
            >
              <IconImage name="settings" size={16} color={colors.textSecondary} />
              <View style={{ marginLeft: 12 }}>
                <Text style={{ fontFamily: FLUENT_FONT, fontSize: 14, color: colors.textPrimary }}>{entry.title}</Text>
                <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary }}>{`${PAGE_TITLES[entry.page]} · ${entry.caption}`}</Text>
              </View>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}
