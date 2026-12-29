import { ocrLanguages } from "../../native";
import { signal, effect, Text, View } from "nsh";
import { colors, fluentTooltip, FluentButton, FluentInfoBar, FluentProgressBar, WinUISelect, FLUENT_FONT } from "../common";
import { storageWarning, patchSettings, settings, type Settings } from "../../settings";
import { taskModels, type Purpose } from "../../providers/models";
import { stopAll } from "../../tts";
import { handle, resetSession } from "../../core/session";
import { smallModel } from "../../core/ocrModels";
import { SettingsGroup, SettingsCardRow, ToggleCard, GroupLabel, LanguageMenu, SETTING_CONTROL_WIDTH } from "./Rows";
import { HotkeyCard } from "./HotkeyDialog";

export function Choice(props: {
  label: string;
  description?: string;
  icon?: string;
  value: () => string;
  choose: (value: string) => void;
  items: string[][];
}) {
  return (
    <SettingsCardRow icon={props.icon} title={props.label} description={props.description}>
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
        ["", "Windows 系统语音"],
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
  return (
    <View style={{ gap: 2 }}>
      <SettingsCardRow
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
            { value: "windows", title: "Windows OCR" },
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
        <SettingsCardRow icon="globe" title="我的语言" description="其他语言的文字翻译成它">
          <LanguageMenu value={() => settings().ownLanguage} onSelect={(tag) => patchSettings({ ownLanguage: tag })} />
        </SettingsCardRow>
        <SettingsCardRow icon="globe" title="外语" description="我的语言的文字翻译成它">
          <LanguageMenu value={() => settings().foreignLanguage} onSelect={(tag) => patchSettings({ foreignLanguage: tag })} />
        </SettingsCardRow>
      </SettingsGroup>

      <GroupLabel text="翻译方式" />
      <SettingsGroup>
        <Choice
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
        <HotkeyCard hotkey="selection" icon="keyboard" label="划词翻译" description="选中文字后按下，弹出跟随光标的翻译窗" />
        <HotkeyCard hotkey="input" icon="keyboard" label="输入翻译" description="呼出主窗口输入文本" />
        <HotkeyCard hotkey="extract" icon="scan-line" label="截图取词" description="仅用本机 OCR 识别并复制，不发送给翻译渠道" />
        <HotkeyCard hotkey="screenshot" icon="camera" label="截图翻译" description="冻结屏幕拖选区域，OCR 后翻译" />
      </SettingsGroup>

      <GroupLabel text="截图识别" />
      <SettingsGroup>
        <OcrPicker />
        <If when={settings().ocrBackend === "windows"}>
          <Choice
            icon="globe"
            label="Windows OCR 语言"
            description="使用系统已安装的 OCR 语言包"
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
        <If when={!!settings().visionId}>
          <FluentInfoBar
            compact
            severity="warning"
            message="已启用视觉 AI。截图仅发送框选部分，粘贴或拖入的图片会整张发给所选模型。截图取词仍只使用本机 OCR。"
            style={{ marginVertical: 4 }}
          />
        </If>
        <ToggleCard
          icon="layout-compact"
          title="保留换行"
          description="关闭时自动合并断行并处理英文连字符断词"
          value={() => settings().ocrLineBreaks}
          onChange={(value) => patchSettings({ ocrLineBreaks: value })}
        />
      </SettingsGroup>

      <GroupLabel text="隐私与朗读" />
      <SettingsGroup>
        <ToggleCard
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
        <FluentInfoBar
          compact
          severity="info"
          message="在「翻译渠道」获取模型列表后可分别指定视觉、语音和音标模型。无痕及纯本地模式下朗读固定使用系统语音。"
          style={{ marginTop: 4 }}
        />
      </SettingsGroup>

      <GroupLabel text="行为" />
      <SettingsGroup>
        <ToggleCard
          icon="power"
          title="开机自动启动"
          description="登录 Windows 后在后台托盘静默待命"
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
    </View>
  );
}
