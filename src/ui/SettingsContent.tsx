import { ReadingPage } from "./settings/ReadingPage";
import { Scroll, Text, View, keymap, signal } from "nsh";
import { createAnimatedValue, createMotion, effect } from "nsh";
import { currentWindow } from "nsh/desktop";
import { closeDropdown, dismissDropdownOnOwnerPress, useDropdownKeys } from "./DropdownWindow";
import { currentAppVersion, updaterState } from "../core/updater";
import { settings } from "../settings";
import { capturingHotkey, dropdownRequest, settingsFocusUpdate } from "../state";
import { FLUENT_FONT, FluentTextBox, IconButton, IconImage, accentColors, colors, fluentTooltip, motionTokens, radii } from "./common";
import { isMac, macGlassStyle, macWindowBackdrop } from "./platform";
import { GeneralPage } from "./settings/GeneralPage";
import { ChannelsPage, selectedChannelId } from "./settings/ChannelsPage";
import { addChannelOpen, AddChannelDialogContent } from "./settings/AddChannelDialog";
import { HotkeyCaptureDialog } from "./settings/HotkeyDialog";
export { validateHotkey, keystrokeKeys } from "./settings/HotkeyDialog";

// ---------- Frame ----------

type PageId = "general" | "channels" | "reading";

function NavItem(props: {
  page: PageId;
  current: () => PageId;
  icon: string;
  label: string;
  compact: () => boolean;
  onSelect: (page: PageId) => void;
}) {
  const selected = () => props.current() === props.page;
  const hovered = signal(false);
  const pressed = signal(false);
  // XAML NavigationViewItem state map: unselected transparent → secondary (hover) → tertiary (pressed);
  // selected rests at secondary and darkens to tertiary on hover.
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
  const mac = isMac();
  return (
    <View
      role="button"
      tooltip={props.compact() ? fluentTooltip(props.label) : undefined}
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
        height: mac ? 34 : 36,
        borderRadius: mac ? 10 : radii.control,
        ...(mac ? { borderCurve: "continuous" as const } : {}),
        marginHorizontal: props.compact() ? 4 : mac ? 10 : 8,
        marginVertical: 2,
        backgroundColor: fill(),
        ...(mac && selected()
          ? {
              borderWidth: 0.5,
              borderColor: colors.controlStroke,
              borderTopColor: colors.controlElevationTop,
            }
          : {}),
        transitionProperty: "colors",
        transitionDuration: motionTokens.colorDuration,
        transitionTimingFunction: motionTokens.colorEase,
      }}
      focusVisibleStyle={{ borderWidth: 2, borderColor: colors.focusOuter }}
    >
      <View class="items-center justify-center" style={{ width: mac ? 34 : 40, height: mac ? 34 : 36 }}>
        <IconImage name={props.icon} size={16} color={mac && selected() ? accentColors().text : colors.textPrimary} />
      </View>
      <If when={!props.compact()}>
        <Text
          style={{
            fontFamily: FLUENT_FONT,
            fontSize: mac ? 13.5 : 14,
            fontWeight: mac && selected() ? "600" : "normal",
            color: colors.textPrimary,
          }}
        >
          {props.label}
        </Text>
      </If>
    </View>
  );
}

const PAGE_TITLES: Record<PageId, string> = {
  general: "通用",
  channels: "翻译渠道",
  reading: "阅读与 AI",
};
const PAGE_ORDER: PageId[] = ["general", "channels", "reading"];

/** The settings search index: every searchable row with its page, semantic icon,
 * and keywords, mirroring Windows 11 Settings / PowerToys AutoSuggestBox. */
const SEARCH_INDEX: Array<{ page: PageId; icon: string; title: string; caption: string; keywords: string }> = [
  { page: "general", icon: "globe", title: "我的语言", caption: "翻译语言", keywords: "语言 翻译 language own" },
  { page: "general", icon: "globe", title: "外语", caption: "翻译语言", keywords: "语言 外语 foreign" },
  { page: "general", icon: "routing", title: "渠道调度", caption: "翻译方式", keywords: "并行 优先 按需 调度 mode" },
  { page: "general", icon: "clock", title: "单次请求超时", caption: "翻译方式", keywords: "超时 timeout 秒" },
  { page: "general", icon: "clock", title: "显示渠道耗时", caption: "翻译方式", keywords: "耗时 timing ms" },
  { page: "general", icon: "keyboard", title: "划词翻译", caption: "快捷键", keywords: "划词 选中 快捷键 hotkey selection" },
  { page: "general", icon: "keyboard", title: "输入翻译", caption: "快捷键", keywords: "输入 快捷键 hotkey input" },
  { page: "general", icon: "scan-line", title: "截图取词", caption: "快捷键", keywords: "截图 取词 复制 快捷键 hotkey extract" },
  { page: "general", icon: "camera", title: "截图翻译", caption: "快捷键", keywords: "截图 ocr 快捷键 hotkey screenshot" },
  { page: "general", icon: "scan-line", title: "本机 OCR 引擎", caption: "截图识别", keywords: "模型 下载 文字识别 图像 paddle small tiny windows ocr" },
  { page: "general", icon: "image", title: "图片文字识别", caption: "截图识别", keywords: "视觉模型 vision ocr 图片" },
  { page: "general", icon: "layout-compact", title: "保留换行", caption: "截图识别", keywords: "ocr 换行 linebreak" },
  { page: "general", icon: "shield", title: "纯本地模式", caption: "隐私与朗读", keywords: "本地 local 回环 隐私" },
  { page: "general", icon: "eye-off", title: "无痕模式", caption: "隐私与朗读", keywords: "无痕 隐私 private 缓存" },
  { page: "general", icon: "speaker", title: "朗读声音", caption: "隐私与朗读", keywords: "模型 tts ai 发音 语音 合成" },
  { page: "general", icon: "book-letter", title: "AI 音标", caption: "隐私与朗读", keywords: "音标 ipa 发音 ai" },
  { page: "general", icon: "power", title: "开机自动启动", caption: "行为", keywords: "启动 开机 launch startup" },
  { page: "general", icon: "zap", title: "输入时实时翻译", caption: "行为", keywords: "实时 增量 incremental" },
  { page: "general", icon: "refresh-ccw", title: "检查更新", caption: "关于与更新", keywords: "更新 升级 版本 update release github" },
  { page: "general", icon: "clock", title: "启动时自动检查更新", caption: "关于与更新", keywords: "自动更新 检查更新 auto update" },
  { page: "channels", icon: "plug", title: "Google 翻译", caption: "翻译渠道", keywords: "谷歌 google 免费 channel" },
  { page: "channels", icon: "plug", title: "DeepL", caption: "翻译渠道", keywords: "deepl key 密钥" },
  { page: "channels", icon: "plug", title: "百度翻译", caption: "翻译渠道", keywords: "baidu 百度 appid 密钥" },
  { page: "channels", icon: "sparkle", title: "AI 渠道", caption: "翻译渠道", keywords: "ai openai anthropic gemini deepseek ollama 模型 自定义" },
  { page: "reading", icon: "dark-theme", title: "应用主题", caption: "阅读外观", keywords: "主题 浅色 深色 跟随系统 theme" },
  { page: "reading", icon: "text-font", title: "译文字号", caption: "阅读外观", keywords: "字号 字体 大小 font" },
  { page: "reading", icon: "layout-compact", title: "紧凑模式", caption: "阅读外观", keywords: "紧凑 间距 compact" },
  { page: "reading", icon: "history", title: "翻译历史", caption: "历史", keywords: "收藏 保留 清理 history" },
  { page: "reading", icon: "sparkle", title: "自定义 AI 动作", caption: "AI 定制", keywords: "提示词 指令 custom action" },
  { page: "reading", icon: "book-letter", title: "AI 术语表", caption: "AI 定制", keywords: "术语 词表 导入 导出 glossary" },
];

/** PowerToys' TitleBar AutoSuggestBox with clear button + Find glyph. */
function SettingsSearch(props: { query: () => string; width: () => number; onQuery: (value: string) => void }) {
  const mac = isMac();
  if (mac) {
    // Native macOS NSSearchField: pill capsule with leading magnifier on the left and clear button on the right.
    return (
      <View style={{ width: props.width(), position: "relative" }}>
        <FluentTextBox
          pill
          width={props.width()}
          height={28}
          value={props.query}
          placeholder="搜索设置"
          onChange={props.onQuery}
          paddingLeft={30}
          paddingRight={props.query() ? 30 : 12}
        />
        <View class="items-center justify-center" style={{ position: "absolute", left: 6, top: 1, width: 24, height: 26, pointerEvents: "none" }}>
          <IconImage name="search" size={13} color={colors.textTertiary} />
        </View>
        <If when={Boolean(props.query())}>
          <View class="items-center justify-center" style={{ position: "absolute", right: 3, top: 2, height: 24 }}>
            <IconButton
              name="close"
              size={11}
              box={22}
              color={colors.textSecondary}
              accessibilityLabel="清除搜索"
              onPress={() => props.onQuery("")}
            />
          </View>
        </If>
      </View>
    );
  }
  return (
    <View style={{ width: props.width(), position: "relative" }}>
      <FluentTextBox
        width={props.width()}
        value={props.query}
        placeholder="搜索设置"
        onChange={props.onQuery}
        paddingRight={props.query() ? 58 : 34}
      />
      <View class="flex-row items-center" style={{ position: "absolute", right: 3, top: 2, height: 28, gap: 2 }}>
        <If when={Boolean(props.query())}>
          <IconButton
            name="close"
            size={11}
            box={24}
            color={colors.textSecondary}
            accessibilityLabel="清除搜索"
            onPress={() => props.onQuery("")}
          />
        </If>
        <View class="items-center justify-center" style={{ width: 26, height: 26, pointerEvents: "none" }}>
          <IconImage name="search" size={14} color={colors.textSecondary} />
        </View>
      </View>
    </View>
  );
}

/** NavigationView's selection indicator, frame-exact from microsoft-ui-xaml
 * NavigationView.cpp PlayIndicatorAnimations (600ms two-phase stretch). */
function indicatorKeyframes(fromPos: number, toPos: number): { ty: any[]; scale: any[] } {
  const distance = Math.abs(toPos - fromPos);
  const stretch = 1 + distance / 16;
  const frame1 = [0.9, 0.1, 1.0, 0.2];
  const frame2 = [0.1, 0.9, 0.2, 1.0];
  const step = 200 / 600;
  const scale = [
    { offset: 0, value: 1, easing: frame1 },
    { offset: step, value: stretch, easing: frame2 },
    { offset: 1, value: 1 },
  ];
  const ty =
    toPos > fromPos
      ? [
          { offset: 0, value: fromPos, easing: "linear" },
          { offset: step, value: fromPos, easing: frame2 },
          { offset: 1, value: toPos },
        ]
      : [
          { offset: 0, value: fromPos, easing: frame1 },
          { offset: step, value: toPos, easing: "linear" },
          { offset: 1, value: toPos },
        ];
  return { ty, scale };
}

export function SettingsContent() {
  const win = currentWindow();
  useDropdownKeys("settings");
  const page = signal<PageId>("general");
  const scrollRefBox = { current: null as any, offsetY: 0 as number | undefined };
  const pillTop = createAnimatedValue(0);
  const pillScale = createAnimatedValue(1);
  let restIndex = 0;
  effect(() => {
    const next = PAGE_ORDER.indexOf(page());
    if (next === restIndex) return;
    const frames = indicatorKeyframes(restIndex * 40, next * 40);
    restIndex = next;
    setTimeout(() => {
      pillTop.keyframes(frames.ty, { duration: 600 });
      pillScale.keyframes(frames.scale, { duration: 600 });
    }, 0);
  });
  const motion = createMotion({ initial: { opacity: 1, translateY: 0 } });
  const selectPage = (next: PageId) => {
    closeDropdown();
    if (next === "channels" && page() === "channels" && selectedChannelId()) {
      selectedChannelId.set(null);
      return;
    }
    if (next === page()) return;
    selectedChannelId.set(null);
    page.set(next);
    // Reset scroll position to the top whenever switching settings pages so the
    // new page title and top group are always immediately visible.
    scrollRefBox.offsetY = 0;
    try {
      scrollRefBox.current?.scrollTo({ y: 0, animated: false });
    } catch {
      // Scroll view may not be mounted yet.
    }
    motion.reset();
    void motion.play({
      keyframes: { opacity: [0, 1], translateY: [10, 0] },
      duration: 240,
      easing: "easeOut",
    });
  };

  const mac = isMac();
  // Adaptive NavigationView pane: expanded 260px on Windows (232px macOS floating glass sidebar), compact rail below 960px.
  const winWidth = signal(1100);
  const compact = () => winWidth() < 960;
  const paneWidth = () => (compact() ? (mac ? 56 : 48) : (mac ? 236 : 260));
  const captionInsetRight = () => (mac ? 20 : Math.max(138, (win.titleBar?.().right ?? 0) + 4));
  const captionInsetLeft = () => (mac ? Math.max(82, (win.titleBar?.().left ?? 0) + 12) : 20);
  // Responsive search width: 440px when wide, smoothly shrinking on narrow windows (640-960px).
  const searchWidth = () => Math.min(mac ? 360 : 440, Math.max(200, winWidth() - 340));
  const searchLeft = () => {
    const w = searchWidth();
    const centered = (winWidth() - w) / 2;
    const minLeft = mac ? paneWidth() + 24 : 108;
    const maxLeft = Math.max(minLeft, winWidth() - captionInsetRight() - w - 12);
    return Math.round(Math.max(minLeft, Math.min(centered, maxLeft)));
  };

  const searchQuery = signal("");
  const searchActive = signal(0);
  const searchMatches = () => {
    const text = searchQuery().trim().toLowerCase();
    if (!text) return [];
    return SEARCH_INDEX.filter((entry) => `${entry.title} ${entry.caption} ${entry.keywords}`.toLowerCase().includes(text)).slice(0, 8);
  };
  const showSearchFlyout = () => searchQuery().trim().length > 0;

  effect(() => {
    const matches = searchMatches();
    if (!showSearchFlyout()) return;
    const removers: Array<() => void> = [];
    const bind = (key: string, fn: () => void) => {
      try {
        removers.push(keymap.bind(key, fn, { overFocused: true, when: "always" }));
      } catch {
        // Ignore platform-reserved keys.
      }
    };
    bind("down", () => {
      if (matches.length) searchActive.set((searchActive() + 1) % matches.length);
    });
    bind("up", () => {
      if (matches.length) searchActive.set((searchActive() - 1 + matches.length) % matches.length);
    });
    bind("enter", () => {
      const picked = matches[searchActive()];
      if (picked) {
        selectPage(picked.page);
        searchQuery.set("");
      }
    });
    bind("escape", () => searchQuery.set(""));
    return () => removers.forEach((off) => off());
  });

  let handledFocusUpdate = settingsFocusUpdate();
  effect(() => {
    const token = settingsFocusUpdate();
    if (token === handledFocusUpdate) return;
    handledFocusUpdate = token;
    selectPage("general");
    setTimeout(() => {
      try {
        scrollRefBox.current?.scrollTo({ y: 99999, animated: true });
      } catch {
        // Ignore if scroll ref is not ready.
      }
    }, 60);
  });

  const privacyLabel = () =>
    settings().localOnly ? "纯本地模式" : settings().privateMode ? "无痕模式" : "";
  const updateBadge = () => {
    const u = updaterState();
    if (u.status === "available" && u.update) return `发现新版本 v${u.update.version}`;
    if (u.status === "downloading") return "正在下载更新…";
    if (u.status === "ready" || u.status === "staged-on-quit") return "更新已就绪";
    return "";
  };

  return (
    <View
      class="flex-1"
      macos={macWindowBackdrop("underWindowBackground")}
      style={[
        { backgroundColor: "transparent", position: "relative" },
        mac ? macGlassStyle("window") : undefined,
      ]}
      onPressDown={() => dismissDropdownOnOwnerPress("settings")}
      onLayout={(e: any) => {
        const width = e?.bounds?.size?.width;
        if (width && Math.abs(width - winWidth()) > 1) winWidth.set(width);
      }}
    >
      {/* TitleBar strip: Windows clears right caption buttons; macOS clears left traffic lights. */}
      <View
        class="flex-row items-center"
        desktop={{ windowDrag: true }}
        style={{ height: mac ? 52 : 48, paddingLeft: captionInsetLeft(), paddingRight: captionInsetRight(), position: "relative" }}
      >
        <View class="flex-row items-center">
          <If when={!mac}>
            <IconImage name="logo" size={16} />
          </If>
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, fontWeight: mac ? "600" : "normal", color: colors.textPrimary, marginLeft: mac ? 0 : 10 }}>翻译设置</Text>
        </View>
        <View
          desktop={{ windowDrag: false }}
          style={{
            position: "absolute",
            left: searchLeft(),
            top: mac ? 10 : 8,
          }}
        >
          <SettingsSearch
            query={() => searchQuery()}
            width={searchWidth}
            onQuery={(value) => {
              if (dropdownRequest()?.ownerId === "settings") closeDropdown();
              searchQuery.set(value);
              searchActive.set(0);
            }}
          />
        </View>
      </View>

      <View class="flex-1 flex-row">
        {/* Left Navigation pane: Windows uses WinUI 3 NavigationView with animated
            vertical accent pill; macOS uses a floating Liquid Glass sidebar container. */}
        <View
          style={[
            { width: paneWidth(), paddingBottom: 12 },
            mac
              ? {
                  ...macGlassStyle("sidebar", 16),
                  marginLeft: 10,
                  marginBottom: 10,
                  paddingTop: 8,
                }
              : undefined,
          ]}
        >
          <View style={{ marginTop: 4, position: "relative" }}>
            <If when={!mac}>
              <View
                style={{
                  position: "absolute",
                  left: compact() ? 4 : 8,
                  top: 12,
                  width: 3,
                  height: 16,
                  borderRadius: 2,
                  backgroundColor: accentColors().defaultFill,
                  transformOrigin: "top",
                  transform: [{ translateY: pillTop }, { scaleY: pillScale }],
                }}
              />
            </If>
            <NavItem page="general" current={() => page()} icon="settings" label="通用" compact={compact} onSelect={selectPage} />
            <NavItem page="channels" current={() => page()} icon="plug" label="翻译渠道" compact={compact} onSelect={selectPage} />
            <NavItem page="reading" current={() => page()} icon="sparkle" label="阅读与 AI" compact={compact} onSelect={selectPage} />
          </View>
          <View class="flex-1" />
          <If when={!compact()}>
            <View style={{ paddingLeft: 12, paddingRight: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.dividerStroke, marginHorizontal: 8 }}>
              <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textTertiary }}>{`翻译 ${currentAppVersion()}`}</Text>
              <If when={Boolean(updateBadge())}>
                <View
                  role="button"
                  accessibilityLabel={updateBadge()}
                  onPress={() => settingsFocusUpdate.set(settingsFocusUpdate() + 1)}
                  style={{ marginTop: 3 }}
                >
                  <Text style={{ fontFamily: FLUENT_FONT, fontSize: 11.5, color: accentColors().text }}>{updateBadge()}</Text>
                </View>
              </If>
              <If when={Boolean(privacyLabel())}>
                <Text style={{ fontFamily: FLUENT_FONT, fontSize: 11, color: colors.textSecondary, marginTop: 2 }}>{privacyLabel()}</Text>
              </If>
            </View>
          </If>
        </View>

        {/* Content area: continuous Mica surface with 10px top breathing clearance
            below the TitleBar so scrolled cards never butt against the search box. */}
        <View class="flex-1" style={{ marginTop: 6 }}>
          <Scroll
            class="flex-1"
            ref={(ref: any) => (scrollRefBox.current = ref)}
            onScroll={(e: any) => {
              if (dropdownRequest()?.ownerId === "settings") closeDropdown();
              scrollRefBox.offsetY = e.offset.y;
            }}
          >
            <View style={[motion.style, { paddingHorizontal: 24, paddingTop: 6, alignItems: "center" }]}>
              <View style={{ width: "100%", maxWidth: 960 }}>
                <If when={!(mac && page() === "channels" && Boolean(selectedChannelId()))}>
                  <Text style={{ fontFamily: FLUENT_FONT, fontSize: 28, fontWeight: "700", color: colors.textPrimary, marginBottom: 18 }}>
                    {PAGE_TITLES[page()]}
                  </Text>
                </If>
                {page() === "general" ? <GeneralPage /> : page() === "reading" ? <ReadingPage /> : <ChannelsPage scrollRefBox={scrollRefBox} />}
              </View>
            </View>
          </Scroll>
        </View>
      </View>

      {/* Modal overlays painted above everything */}
      {capturingHotkey() ? (
        <HotkeyCaptureDialog
          hotkey={capturingHotkey()!}
          label={{ selection: "划词翻译", input: "输入翻译", screenshot: "截图翻译", extract: "截图取词" }[capturingHotkey()!]}
        />
      ) : null}
      {addChannelOpen() ? <AddChannelDialogContent /> : null}

      {/* AutoSuggestBox results flyout */}
      {showSearchFlyout() ? (
        <View
          style={{
            position: "absolute",
            top: 44,
            left: searchLeft(),
            width: searchWidth(),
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
          {searchMatches().length > 0 ? (
            searchMatches().map((entry, idx) => (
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
                  backgroundColor: searchActive() === idx ? colors.subtleFillSecondary : "transparent",
                  transitionProperty: "colors",
                  transitionDuration: motionTokens.fasterDuration,
                  transitionTimingFunction: motionTokens.colorEase,
                }}
                hoverStyle={{ backgroundColor: colors.subtleFillSecondary }}
                activeStyle={{ backgroundColor: colors.subtleFillTertiary }}
                onMouseEnter={() => searchActive.set(idx)}
                onPress={() => {
                  selectPage(entry.page);
                  searchQuery.set("");
                }}
              >
                <IconImage name={entry.icon} size={16} color={colors.textSecondary} />
                <View style={{ marginLeft: 12 }}>
                  <Text style={{ fontFamily: FLUENT_FONT, fontSize: 14, color: colors.textPrimary }}>{entry.title}</Text>
                  <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary }}>{`${PAGE_TITLES[entry.page]} · ${entry.caption}`}</Text>
                </View>
              </View>
            ))
          ) : (
            <View style={{ paddingHorizontal: 14, paddingVertical: 12 }}>
              <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textSecondary }}>未找到匹配的设置项</Text>
            </View>
          )}
        </View>
      ) : null}
    </View>
  );
}
