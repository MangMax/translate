import { Text, View, signal } from "nsh";
import { pluginSchemaOf } from "../../providers/catalog";
import { pluginScan } from "../../plugins/runtime";
import { removeProvider, settings } from "../../settings";
import { FLUENT_FONT, FluentButton, FluentInfoBar, colors, radii } from "../common";
import { closeDropdown } from "../DropdownWindow";
import { isMac } from "../platform";
import { MacChannelDetailPage } from "./ChannelEditor";
import { SortableChannelList } from "./SortableList";
import { addChannelOpen } from "./AddChannelDialog";

/** Selected channel id for macOS System Settings drill-in detail navigation.
 * Unused on Windows (which uses inline WinUI SettingsExpander cards). */
export const selectedChannelId = signal<string | null>(null);

export function ChannelsPage(props: { scrollRefBox: { current: any } }) {
  const scanErrors = () => pluginScan().entries.filter((entry) => !entry.ok);
  const hasPlugins = () => settings().providers.some((instance) => pluginSchemaOf(instance.kind) != null);
  const enabledCount = () => settings().providers.filter((item) => item.enabled).length;
  const totalCount = () => settings().providers.length;
  const mac = isMac();

  const openDetail = (id: string) => {
    closeDropdown();
    selectedChannelId.set(id);
    try {
      props.scrollRefBox.current?.scrollTo({ y: 0, animated: false });
    } catch {
      // Scroll view may not be mounted.
    }
  };
  const closeDetail = () => {
    closeDropdown();
    selectedChannelId.set(null);
    try {
      props.scrollRefBox.current?.scrollTo({ y: 0, animated: false });
    } catch {
      // Scroll view may not be mounted.
    }
  };

  const detailItem = () => {
    const id = selectedChannelId();
    if (!id) return undefined;
    return settings().providers.find((entry) => entry.id === id);
  };

  if (mac) {
    return (
      <If
        when={Boolean(detailItem())}
        else={
          <View style={{ paddingBottom: 32 }}>
            <View class="flex-row items-center justify-between" style={{ marginBottom: 12, gap: 12 }}>
              <View class="flex-1" style={{ minWidth: 0 }}>
                <View class="flex-row items-center" style={{ gap: 8 }}>
                  <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13.5, fontWeight: "600", color: colors.textSecondary }}>
                    优先级列表
                  </Text>
                  <View
                    style={{
                      paddingHorizontal: 7,
                      paddingVertical: 2,
                      borderRadius: 9999,
                      backgroundColor: colors.subtleFillSecondary,
                      borderWidth: 0.5,
                      borderColor: colors.controlStroke,
                    }}
                  >
                    <Text style={{ fontFamily: FLUENT_FONT, fontSize: 11.5, color: colors.textSecondary }}>
                      {`已启用 ${enabledCount()} / ${totalCount()}`}
                    </Text>
                  </View>
                </View>
                <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary, marginTop: 3 }}>
                  点击渠道进入详情配置 · 拖动左侧手柄调整优先级
                </Text>
              </View>
              <FluentButton
                accent
                label="＋ 添加渠道"
                accessibilityLabel="添加渠道"
                onPress={() => addChannelOpen.set(true)}
              />
            </View>

            <SortableChannelList scrollRefBox={props.scrollRefBox} onInspect={openDetail} />

            {scanErrors().map((entry) => (
              <FluentInfoBar
                compact
                severity="error"
                message={`${entry.file} 加载失败：${entry.error ?? "未知错误"}`}
                style={{ marginTop: 8 }}
              />
            ))}

            <FluentInfoBar
              compact
              severity="info"
              message={
                !hasPlugins() && scanErrors().length === 0
                  ? "点击右上角「＋ 添加渠道」可添加自定义 AI 渠道（兼容 OpenAI、DeepSeek、智谱、Moonshot、OpenRouter、Ollama / LM Studio）或安装 .plugin.js 外部插件。"
                  : "渠道即插件：字段与能力由其声明式描述驱动，外部插件在隔离沙箱中运行。"
              }
              style={{ marginTop: 14 }}
            />
          </View>
        }
      >
        <MacChannelDetailPage
          item={detailItem}
          onBack={closeDetail}
          onRemove={(id) => removeProvider(id)}
        />
      </If>
    );
  }

  return (
    <View style={{ paddingBottom: 32 }}>
      {/* Top summary & primary action row: keeps "+ 添加渠道" immediately reachable
          without scrolling past every channel card. */}
      <View class="flex-row items-center justify-between" style={{ marginBottom: 12, gap: 12 }}>
        <View class="flex-1" style={{ minWidth: 0 }}>
          <View class="flex-row items-center" style={{ gap: 8 }}>
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 14, fontWeight: "600", color: colors.textPrimary }}>
              优先级列表
            </Text>
            <View
              style={{
                paddingHorizontal: 7,
                paddingVertical: 2,
                borderRadius: radii.control,
                backgroundColor: colors.subtleFillSecondary,
                borderWidth: 1,
                borderColor: colors.controlStroke,
              }}
            >
              <Text style={{ fontFamily: FLUENT_FONT, fontSize: 11.5, color: colors.textSecondary }}>
                {`已启用 ${enabledCount()} / ${totalCount()}`}
              </Text>
            </View>
          </View>
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary, marginTop: 3 }}>
            拖动左侧手柄调整顺序 · 调度方式见「通用 → 翻译方式」
          </Text>
        </View>
        <FluentButton
          accent
          label="＋ 添加渠道"
          accessibilityLabel="添加渠道"
          onPress={() => addChannelOpen.set(true)}
        />
      </View>

      <SortableChannelList scrollRefBox={props.scrollRefBox} />

      {scanErrors().map((entry) => (
        <FluentInfoBar
          compact
          severity="error"
          message={`${entry.file} 加载失败：${entry.error ?? "未知错误"}`}
          style={{ marginTop: 8 }}
        />
      ))}

      <FluentInfoBar
        compact
        severity="info"
        message={
          !hasPlugins() && scanErrors().length === 0
            ? "点击右上角「＋ 添加渠道」可添加自定义 AI 渠道（兼容 OpenAI、DeepSeek、智谱、Moonshot、OpenRouter、Ollama / LM Studio）或安装 .plugin.js 外部插件。"
            : "渠道即插件：字段与能力由其声明式描述驱动，外部插件在隔离沙箱中运行。"
        }
        style={{ marginTop: 14 }}
      />
    </View>
  );
}
