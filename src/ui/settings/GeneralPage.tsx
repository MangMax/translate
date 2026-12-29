import { ocrLanguages } from "../../native";
import { signal, effect, Text, View } from "nsh";
import { colors, fluentTooltip, FluentButton, FluentInfoBar, FluentProgressBar, WinUISelect, FLUENT_FONT } from "../common";
import { storageWarning, patchSettings, settings, type Settings } from "../../settings";
import { taskModels, type Purpose } from "../../providers/models";
import { stopAll } from "../../tts";
import { handle, resetSession } from "../../core/session";
import { smallModel } from "../../core/ocrModels";
import {
  applyUpdateNow,
  applyUpdateOnQuit,
  cancelAppDownload,
  checkAppUpdate,
  currentAppVersion,
  downloadAppUpdate,
  formatBytes,
  openReleasesPage,
  skipAvailableUpdate,
  updaterState,
} from "../../core/updater";
import { SettingsGroup, SettingsCardRow, ToggleCard, GroupLabel, LanguageMenu, SETTING_CONTROL_WIDTH } from "./Rows";
import { HotkeyCard } from "./HotkeyDialog";
import { isMac } from "../platform";

export function Choice(props: {
  label: string;
  description?: string;
  icon?: string;
  first?: boolean;
  value: () => string;
  choose: (value: string) => void;
  items: string[][];
}) {
  return (
    <SettingsCardRow first={props.first} icon={props.icon} title={props.label} description={props.description}>
      <WinUISelect
        accessibilityLabel={props.label}
        minWidth={SETTING_CONTROL_WIDTH}
        items={props.items.map(([value, title]) => ({ value, title }))}
        value={props.value}
        onChange={props.choose}
      />
    </SettingsCardRow>
  );
}

function TaskPicker(props: { use: Purpose; label: string; description?: string; icon?: string }) {
  const speech = props.use === "speech";
  const key = speech ? "speechId" : props.use === "vision" ? "visionId" : "phoneticId";
  const list = () => taskModels(settings().providers, props.use, settings().localOnly);
  const defaults = speech
    ? [
        ["", isMac() ? "macOS 系统语音" : "Windows 系统语音"],
        ["google", "Google 在线语音"],
      ]
    : props.use === "vision"
      ? [["", "使用本机 OCR"]]
      : [
          ["", "关闭"],
          ["auto", "首个启用的文本 AI"],
        ];
  const choices = () => [...defaults, ...list().map((m) => [m.value, m.label])];
  const current = () => {
    const id = settings()[key];
    if (!id && speech && !settings().localVoice) return "google";
    return list().find((m) => m.item.id === id && m.info.id === m.item.fields.model)?.value ?? id;
  };
  const title = () => {
    const label = choices().find((row) => row[0] === current())?.[1] ?? "模型不可用，请重选";
    return label.length > 26 ? label.slice(0, 23) + "…" : label;
  };
  return (
    <SettingsCardRow icon={props.icon} title={props.label} description={props.description}>
      <If
        when={choices().length === 1 && choices()[0][0] === current()}
        else={
          <WinUISelect
            accessibilityLabel={props.label}
            minWidth={SETTING_CONTROL_WIDTH}
            popupWidth={420}
            maxPopupHeight={320}
            items={choices().map(([value, label]) => ({ value, title: label }))}
            value={current}
            triggerValue={title}
            onChange={(value) => {
              if (speech) {
                stopAll();
                patchSettings({ speechId: value === "google" ? "" : value, localVoice: value === "" });
              } else patchSettings({ [key]: value });
            }}
          />
        }
      >
        <Text
          style={{ fontFamily: FLUENT_FONT, fontSize: 13.5, color: colors.textSecondary }}
          accessibilityLabel={props.label + "，" + title()}
          tooltip={fluentTooltip("在翻译渠道中启用支持图片的模型后可切换")}
        >
          {title()}
        </Text>
      </If>
    </SettingsCardRow>
  );
}

function OcrPicker() {
  const model = smallModel;
  effect(() => {
    void model.inspect();
  });
  const download = () => model.ready() === false && !settings().localOnly;
  const title = () =>
    model.ready() === null
      ? "检查中…"
      : model.ready()
        ? "均衡"
        : settings().localOnly
          ? "纯本地模式下未安装"
          : "下载 31.2 MB";
  function choose(value: string) {
    if (value === "tiny" || value === "windows") {
      model.cancel();
      patchSettings({ ocrBackend: value });
    } else if (value === "small" || value === "download") {
      void model.select(value === "download", () => settings().localOnly, () => patchSettings({ ocrBackend: "small" }));
    }
  }
  if (isMac()) {
    return (
      <SettingsCardRow
        first
        icon="scan-line"
        title="本机 OCR 引擎"
        description="使用 macOS 原生 Apple Vision 离线识别中英文及多语种文字"
      >
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textSecondary }}>
          Apple Vision（内置）
        </Text>
      </SettingsCardRow>
    );
  }
  return (
    <View style={{ gap: 2 }}>
      <SettingsCardRow
        first
        icon="scan-line"
        title="本机 OCR 引擎"
        description="离线识别截屏与图片中的中英文文字"
      >
        <WinUISelect
          accessibilityLabel="本机 OCR 引擎"
          minWidth={SETTING_CONTROL_WIDTH}
          popupWidth={300}
          value={() => settings().ocrBackend}
          onChange={choose}
          items={[
            { value: "tiny", title: "PP-OCRv6 Tiny · 轻量" },
            {
              value: download() ? "download" : "small",
              title: "PP-OCRv6 Small · " + title(),
              disabled: model.busy() || model.ready() === null || (!model.ready() && settings().localOnly),
            },
            { value: "windows", title: isMac() ? "macOS 系统 OCR (Vision)" : "Windows OCR" },
          ]}
        />
      </SettingsCardRow>
      <If when={model.progress() !== null}>
        <SettingsCardRow
          icon="clock"
          title={model.cancelling() ? "正在取消下载…" : "正在下载 Small · " + model.progress() + "%"}
          description="来源为 ModelScope，SHA-256 校验通过后自动启用"
        >
          <View class="flex-row items-center" style={{ gap: 12 }}>
            <View style={{ width: 96 }}>
              <FluentProgressBar />
            </View>
            <FluentButton small label="取消" accessibilityLabel="取消下载 Small" disabled={model.cancelling()} onPress={model.cancel} />
          </View>
        </SettingsCardRow>
      </If>
      <If when={!!model.error()}>
        <FluentInfoBar
          compact
          severity="error"
          message={model.error()}
          action={
            download() ? (
              <FluentButton small label="下载 Small" accessibilityLabel="重新下载 Small，31.2 MB" onPress={() => choose("download")} />
            ) : null
          }
          style={{ marginTop: 4 }}
        />
      </If>
    </View>
  );
}

function UpdateCard() {
  const state = () => updaterState();
  const description = () => {
    const s = state();
    switch (s.status) {
      case "checking":
        return "正在向 GitHub Releases 查询最新版本…";
      case "up-to-date":
        return "当前已是最新版本";
      case "available":
        return s.update
          ? `发现新版本 v${s.update.version}${s.update.canInstall ? "，支持应用内签名验证并自动更新" : "，可前往发布页下载"}`
          : "发现新版本";
      case "downloading": {
        const progress = s.total && s.total > 0
          ? `${formatBytes(s.received)} / ${formatBytes(s.total)}（${Math.min(100, Math.round((s.received / s.total) * 100))}%）`
          : formatBytes(s.received);
        return `正在下载 v${s.update?.version ?? ""} · ${progress}`;
      }
      case "ready":
        return `v${s.update?.version ?? ""} 已通过签名与校验，重启应用即可生效`;
      case "staged-on-quit":
        return `v${s.update?.version ?? ""} 已准备就绪，下次退出应用时自动完成更新`;
      case "installing":
        return "正在准备更新文件…";
      case "unsupported":
        return "当前为开发运行环境，打包版本支持应用内签名校验自动更新";
      case "error":
        return "来源为 GitHub Releases，Ed25519 签名校验";
      default:
        return "来源为 GitHub Releases，Ed25519 签名校验";
    }
  };
  const notesPreview = () => {
    const raw = state().update?.notes?.trim() ?? "";
    if (!raw) return "";
    return raw.length > 260 ? raw.slice(0, 260) + "…" : raw;
  };
  return (
    <View style={{ gap: isMac() ? 0 : 2 }}>
      <SettingsCardRow
        first
        icon="refresh-ccw"
        title={`翻译 v${currentAppVersion()}`}
        description={description()}
      >
        <View class="flex-row items-center" style={{ gap: 8 }}>
          <If when={state().status === "checking" || state().status === "installing"}>
            <FluentButton
              small
              label={state().status === "installing" ? "准备中…" : "检查中…"}
              disabled
              onPress={() => {}}
            />
          </If>
          <If when={state().status === "idle" || state().status === "up-to-date" || state().status === "error" || state().status === "unsupported"}>
            <View class="flex-row items-center" style={{ gap: 8 }}>
              <FluentButton
                small
                label="发布页"
                accessibilityLabel="打开 GitHub Releases 发布页"
                onPress={() => void openReleasesPage()}
              />
              <FluentButton
                small
                accent={state().status === "idle"}
                label="检查更新"
                accessibilityLabel="检查应用更新"
                onPress={() => void checkAppUpdate({ quiet: false })}
              />
            </View>
          </If>
          <If when={state().status === "available" && Boolean(state().update)}>
            <View class="flex-row items-center" style={{ gap: 8 }}>
              <FluentButton
                small
                label="跳过此版"
                accessibilityLabel="跳过此版本更新"
                onPress={() => skipAvailableUpdate()}
              />
              <FluentButton
                small
                accent
                label={state().update?.canInstall ? "下载更新" : "前往下载"}
                accessibilityLabel="下载新版本"
                onPress={() => void downloadAppUpdate()}
              />
            </View>
          </If>
          <If when={state().status === "downloading"}>
            <View class="flex-row items-center" style={{ gap: 10 }}>
              <View style={{ width: 96 }}>
                <FluentProgressBar />
              </View>
              <FluentButton
                small
                label="取消"
                accessibilityLabel="取消下载更新"
                onPress={() => cancelAppDownload()}
              />
            </View>
          </If>
          <If when={state().status === "ready"}>
            <View class="flex-row items-center" style={{ gap: 8 }}>
              <FluentButton
                small
                label="退出时安装"
                accessibilityLabel="退出应用时自动安装更新"
                onPress={() => void applyUpdateOnQuit()}
              />
              <FluentButton
                small
                accent
                label="立即重启更新"
                accessibilityLabel="立即重启并安装更新"
                onPress={() => void applyUpdateNow()}
              />
            </View>
          </If>
          <If when={state().status === "staged-on-quit"}>
            <FluentButton
              small
              accent
              label="立即重启"
              accessibilityLabel="立即重启以完成更新"
              onPress={() => void applyUpdateNow()}
            />
          </If>
        </View>
      </SettingsCardRow>
      <If when={Boolean(notesPreview()) && (state().status === "available" || state().status === "downloading" || state().status === "ready")}>
        <FluentInfoBar
          compact
          severity="info"
          title={`v${state().update?.version ?? ""} 更新说明`}
          message={notesPreview()}
          style={{ marginTop: 4 }}
        />
      </If>
      <If when={state().status === "error" && Boolean(state().error)}>
        <FluentInfoBar
          compact
          severity="error"
          message={state().error}
          action={
            <FluentButton
              small
              label="打开发布页"
              accessibilityLabel="前往 GitHub Releases 页面"
              onPress={() => void openReleasesPage()}
            />
          }
          style={{ marginTop: 4 }}
        />
      </If>
    </View>
  );
}

export function GeneralPage() {
  const langs = signal<string[]>([]);
  effect(() => {
    void ocrLanguages().then((items) => langs.set(items));
  });
  function privacy(update: Partial<Settings>) {
    resetSession();
    handle.set(null);
    patchSettings(update);
  }
  return (
    <View style={{ paddingBottom: 32 }}>
      <If when={Boolean(storageWarning())}>
        <FluentInfoBar severity="error" message={storageWarning()} style={{ marginBottom: 16 }} />
      </If>

      <GroupLabel first text="翻译语言" />
      <SettingsGroup>
        <SettingsCardRow first icon="globe" title="我的语言" description="其他语言的文字翻译成它">
          <LanguageMenu value={() => settings().ownLanguage} onSelect={(tag) => patchSettings({ ownLanguage: tag })} />
        </SettingsCardRow>
        <SettingsCardRow icon="globe" title="外语" description="我的语言的文字翻译成它">
          <LanguageMenu value={() => settings().foreignLanguage} onSelect={(tag) => patchSettings({ foreignLanguage: tag })} />
        </SettingsCardRow>
      </SettingsGroup>

      <GroupLabel text="翻译方式" />
      <SettingsGroup>
        <Choice
          first
          icon="routing"
          label="渠道调度"
          description="决定多个已启用渠道是同时查询、顺序回退还是按需加载"
          items={[
            ["parallel", "并行翻译"],
            ["priority", "按顺序回退"],
            ["demand", "其他渠道按需加载"],
          ]}
          value={() => settings().mode}
          choose={(mode) => patchSettings({ mode: mode as Settings["mode"] })}
        />
        <Choice
          icon="clock"
          label="单次请求超时"
          description="超过该时间仍未返回时中止本次请求"
          items={["10", "20", "30", "60", "120"].map((x) => [x, x + " 秒"])}
          value={() => String(settings().timeoutSeconds)}
          choose={(x) => patchSettings({ timeoutSeconds: Number(x) })}
        />
        <ToggleCard
          icon="timer"
          title="显示渠道耗时"
          description="在译文卡片标题栏显示响应毫秒数或缓存命中"
          value={() => settings().showTiming}
          onChange={(showTiming) => patchSettings({ showTiming })}
        />
      </SettingsGroup>

      <GroupLabel text="快捷键" />
      <SettingsGroup>
        <HotkeyCard first hotkey="selection" icon="keyboard" label="划词翻译" description="选中文字后按下，弹出跟随光标的翻译窗" />
        <HotkeyCard hotkey="input" icon="keyboard" label="输入翻译" description="呼出主窗口输入文本" />
        <HotkeyCard hotkey="extract" icon="scan-line" label="截图取词" description="仅用本机 OCR 识别并复制，不发送给翻译渠道" />
        <HotkeyCard hotkey="screenshot" icon="camera" label="截图翻译" description="冻结屏幕拖选区域，OCR 后翻译" />
      </SettingsGroup>

      <GroupLabel text="截图识别" />
      <SettingsGroup>
        <OcrPicker />
        <If when={isMac() || settings().ocrBackend === "windows"}>
          <Choice
            icon="globe"
            label={isMac() ? "系统 OCR 语言" : "Windows OCR 语言"}
            description={isMac() ? "使用 macOS Vision 文字识别语言" : "使用系统已安装的 OCR 语言包"}
            items={[["auto", "系统自动"], ...langs().map((tag) => [tag, tag])]}
            value={() => settings().ocrLanguage}
            choose={(ocrLanguage) => patchSettings({ ocrLanguage })}
          />
        </If>
        <TaskPicker
          icon="image"
          use="vision"
          label="图片文字识别"
          description="可选择已启用的视觉 AI 替代本机 OCR 识别图片"
        />
        <ToggleCard
          icon="layout-compact"
          title="保留换行"
          description="关闭时自动合并断行并处理英文连字符断词"
          value={() => settings().ocrLineBreaks}
          onChange={(value) => patchSettings({ ocrLineBreaks: value })}
        />
      </SettingsGroup>
      <If when={!!settings().visionId}>
        <FluentInfoBar
          compact
          severity="warning"
          message="已启用视觉 AI。截图仅发送框选部分，粘贴或拖入的图片会整张发给所选模型。截图取词仍只使用本机 OCR。"
          style={{ marginTop: 8 }}
        />
      </If>

      <GroupLabel text="隐私与朗读" />
      <SettingsGroup>
        <ToggleCard
          first
          icon="shield"
          title="纯本地模式"
          description="仅允许回环地址上的 AI 和 LibreTranslate，使用本地语音并禁用联网图标。请自行确认本机服务不会转发到云端。"
          value={() => settings().localOnly}
          onChange={(localOnly) => privacy({ localOnly })}
        />
        <ToggleCard
          icon="eye-off"
          title="无痕模式"
          description="不保存新历史、不复用译文缓存、不获取网络图标。翻译仍会使用已启用的渠道。"
          value={() => settings().privateMode}
          onChange={(privateMode) => privacy({ privateMode })}
        />
        <ToggleCard
          icon="image"
          title="自动获取网络图标"
          description="向 Google 查询渠道域名的图标。无痕及纯本地模式下自动停用。"
          value={() => settings().onlineIcons}
          onChange={(onlineIcons) => patchSettings({ onlineIcons })}
        />
        <TaskPicker
          icon="speaker"
          use="speech"
          label="朗读声音"
          description={
            taskModels(settings().providers, "speech", settings().localOnly).length
              ? "选择本地系统语音、在线语音或支持音频输出的 AI 模型"
              : "当前暂无支持文本转音频的 AI 模型，仅支持音频输入的模型不可用于朗读"
          }
        />
        <TaskPicker
          icon="book-letter"
          use="phonetic"
          label="AI 音标"
          description="点击原文下方「音标」按钮时按需生成国际音标 IPA"
        />
      </SettingsGroup>
      <FluentInfoBar
        compact
        severity="info"
        message="在「翻译渠道」获取模型列表后可分别指定视觉、语音和音标模型。无痕及纯本地模式下朗读固定使用系统语音。"
        style={{ marginTop: 8 }}
      />

      <GroupLabel text="行为" />
      <SettingsGroup>
        <ToggleCard
          first
          icon="power"
          title="开机自动启动"
          description={isMac() ? "登录 macOS 后在顶部菜单栏静默待命" : "登录 Windows 后在后台托盘静默待命"}
          value={() => settings().launchAtLogin}
          onChange={(value) => patchSettings({ launchAtLogin: value })}
        />
        <ToggleCard
          icon="zap"
          title="输入时实时翻译"
          description="输入停顿后自动触发翻译；关闭后按 Shift+Enter 或点击翻译按钮提交"
          value={() => settings().incremental}
          onChange={(value) => patchSettings({ incremental: value })}
        />
      </SettingsGroup>

      <GroupLabel text="关于与更新" />
      <SettingsGroup>
        <UpdateCard />
        <ToggleCard
          icon="clock"
          title="启动时自动检查更新"
          description="启动后静默检查 GitHub Releases 新版本。无痕及纯本地模式下自动停用。"
          value={() => settings().autoCheckUpdate}
          onChange={(value) => patchSettings({ autoCheckUpdate: value })}
        />
      </SettingsGroup>
    </View>
  );
}
