import { Text, View } from "nsh";
import { pluginSchemaOf } from "../../providers/catalog";
import { pluginScan } from "../../plugins/runtime";
import { settings } from "../../settings";
import { FLUENT_FONT, FluentButton, IconImage, colors } from "../common";
import { SortableChannelList } from "./SortableList";
import { addChannelOpen } from "./AddChannelDialog";
import { GroupLabel } from "./Rows";
export function ChannelsPage(props: { scrollRefBox: { current: any } }) {
  // Every channel in one flat priority list — no type groups: grouping
  // read tidy but made cross-type priority physically unreachable, and an
  // AI channel at the very top is exactly what the array order is for.
  // Enabled channels query in parallel; the array order is the priority.
  // Rows drag to reorder anywhere in the list — the insertion line tracks
  // the drop slot, WinUI ListView reorder style. The up/down buttons
  // inside each expander remain as the keyboard-accessible path.
  const scanErrors = () => pluginScan().entries.filter((entry) => !entry.ok);
  const hasPlugins = () => settings().providers.some((instance) => pluginSchemaOf(instance.kind) != null);
  return (
    <View style={{ paddingBottom: 24 }}>
      <GroupLabel text="翻译渠道（拖动调整优先级，查询方式在通用中设置）" />
      <SortableChannelList scrollRefBox={props.scrollRefBox} />
      {!hasPlugins() && scanErrors().length === 0 ? (
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textTertiary, marginTop: 4, marginLeft: 1 }}>
          尚未安装插件——通过下方「添加渠道」安装 .ygtplugin.js 插件包。
        </Text>
      ) : null}
      {scanErrors().map((entry) => (
        <View class="flex-row items-center" style={{ marginTop: 6, marginLeft: 1, gap: 6 }}>
          <IconImage name="warning" size={12} color={colors.systemError} />
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.systemError, flexShrink: 1 }}>
            {`${entry.file} 加载失败：${entry.error ?? "未知错误"}`}
          </Text>
        </View>
      ))}
      {/* Adding a channel is a two-step choice, never an AI default: the
          dialog offers exactly the two things a user can add — an AI
          channel configured by hand, or a plugin package installed from
          disk. The built-in traditional channels are always present. */}
      <View style={{ marginTop: 16 }}>
        <FluentButton
          label="＋ 添加渠道"
          accessibilityLabel="添加渠道"
          onPress={() => addChannelOpen.set(true)}
        />
      </View>
      <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textTertiary, marginTop: 10, lineHeight: 17 }}>
        渠道即插件：字段与能力由其声明式描述驱动，外部插件在隔离沙箱中运行。OpenAI 格式兼容 OpenAI、DeepSeek、智谱、Moonshot、OpenRouter 与本地 Ollama / LM Studio。
      </Text>
    </View>
  );
}
