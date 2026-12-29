import { Clipboard, Picker, Text, View, signal } from "nsh";
import { patchSettings, settings } from "../../settings";
import { records, retained, saveRecords } from "../../core/history";
import { FLUENT_FONT, FluentButton, FluentCard, FluentTextBox, IconImage, colors, radii } from "../common";
import { isMac } from "../platform";
import { SettingsGroup, GroupLabel, ToggleCard } from "./Rows";
import { Choice } from "./GeneralPage";

export function ReadingPage() {
  const notice = signal("");
  const glossaryCount = () =>
    settings()
      .glossary.split(/\r?\n/)
      .filter((line) => line.trim().length > 0).length;

  async function importGlossary() {
    try {
      const files = await Picker.pickFiles({
        multiple: false,
        filters: [{ name: "术语表", extensions: ["txt", "tsv"] }],
        maxSize: 256 * 1024,
      });
      if (!files.length) return;
      if (!files[0].file) throw new Error("文件过大");
      const value = new TextDecoder().decode(new Uint8Array(await files[0].file.arrayBuffer()));
      patchSettings({ glossary: [settings().glossary, value].filter(Boolean).join("\n") });
      notice.set("已追加到术语表");
    } catch {
      notice.set("无法导入，请选择 256 KB 以内的 UTF-8 文本");
    }
  }

  return (
    <View style={{ paddingBottom: 32 }}>
      <GroupLabel first text="阅读外观" />
      <SettingsGroup>
        <Choice
          first
          icon="dark-theme"
          label="应用主题"
          description={isMac() ? "切换浅色、深色或跟随 macOS 系统外观" : "切换浅色、深色或跟随 Windows 系统外观"}
          items={[
            ["system", "跟随系统"],
            ["light", "浅色"],
            ["dark", "深色"],
          ]}
          value={() => settings().theme}
          choose={(theme) => patchSettings({ theme: theme as "light" | "dark" | "system" })}
        />
        <Choice
          icon="text-font"
          label="译文字号"
          description="调整译文卡片正文的阅读大小"
          items={[12, 14, 16, 18, 20, 24].map((v) => [String(v), `${v} px`])}
          value={() => String(settings().fontSize)}
          choose={(v) => patchSettings({ fontSize: Number(v) })}
        />
        <ToggleCard
          icon="layout-compact"
          title="紧凑模式"
          description="缩小输入区高度和卡片间距，同屏显示更多译文"
          value={() => settings().compact}
          onChange={(compact) => patchSettings({ compact })}
        />
      </SettingsGroup>

      <GroupLabel text="翻译历史" />
      <SettingsGroup>
        <ToggleCard
          first
          icon="history"
          title="保留历史"
          description="本机加密保存最近 500 条记录，关闭后可在历史页清空已有记录"
          value={() => settings().historyEnabled}
          onChange={(historyEnabled) => patchSettings({ historyEnabled })}
        />
        <Choice
          icon="clock"
          label="自动清理未收藏的记录"
          description="已收藏的记录不受过期清理影响"
          items={["1", "7", "30", "90", "365"].map((v) => [v, v + " 天"])}
          value={() => String(settings().historyDays)}
          choose={(v) => {
            patchSettings({ historyDays: Number(v) });
            saveRecords(retained(records(), Number(v)));
          }}
        />
      </SettingsGroup>

      <GroupLabel text="AI 定制" />
      <SettingsGroup ungroupedOnMac>
        <FluentCard>
          <View style={{ padding: 16 }}>
            <View class="flex-row items-center" style={{ marginBottom: 12 }}>
              <View class="items-center justify-center" style={{ width: 20, height: 20, marginRight: 16 }}>
                <IconImage name="sparkle" size={20} color={colors.textPrimary} />
              </View>
              <View class="flex-1">
                <Text style={{ fontFamily: FLUENT_FONT, fontSize: 14, color: colors.textPrimary }}>自定义 AI 动作</Text>
                <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary, marginTop: 2 }}>
                  在主窗口选择「自定义」动作时生效，可用 {"{targetName}"} 和 {"{target}"} 变量，原文将自动附上
                </Text>
              </View>
            </View>
            <FluentTextBox
              value={() => settings().customAction}
              multiline
              height={84}
              placeholder="输入任务指令，例如：用 {targetName} 解释选中的代码逻辑与潜在边界情况。"
              onChange={(customAction) => patchSettings({ customAction })}
            />
          </View>
        </FluentCard>

        <FluentCard>
          <View style={{ padding: 16 }}>
            <View class="flex-row items-center" style={{ marginBottom: 12, gap: 12 }}>
              <View class="items-center justify-center" style={{ width: 20, height: 20, marginRight: 4 }}>
                <IconImage name="book-letter" size={20} color={colors.textPrimary} />
              </View>
              <View class="flex-1">
                <View class="flex-row items-center" style={{ gap: 8 }}>
                  <Text style={{ fontFamily: FLUENT_FONT, fontSize: 14, color: colors.textPrimary }}>AI 术语表</Text>
                  <If when={glossaryCount() > 0}>
                    <View
                      style={{
                        paddingHorizontal: 6,
                        paddingVertical: 1,
                        borderRadius: radii.control,
                        backgroundColor: colors.subtleFillSecondary,
                        borderWidth: 1,
                        borderColor: colors.controlStroke,
                      }}
                    >
                      <Text style={{ fontFamily: FLUENT_FONT, fontSize: 11, color: colors.textSecondary }}>
                        {`${glossaryCount()} 条`}
                      </Text>
                    </View>
                  </If>
                </View>
                <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary, marginTop: 2 }}>
                  每行一条，原词与译法用等号或制表符分隔；只写原词表示保持原文。仅将匹配项发送给 AI。
                </Text>
              </View>
              <View class="flex-row items-center" style={{ gap: 8 }}>
                <FluentButton small label="导入文本" onPress={() => void importGlossary()} />
                <FluentButton
                  small
                  label="导出到剪贴板"
                  disabled={!settings().glossary}
                  onPress={() =>
                    void Clipboard.writeText(settings().glossary).then((r) =>
                      notice.set(r === "failed" ? "复制失败" : "已复制术语表"),
                    )
                  }
                />
              </View>
            </View>
            <FluentTextBox
              multiline
              height={144}
              value={() => settings().glossary}
              onChange={(glossary) => patchSettings({ glossary })}
              placeholder={"Middleware=中间件\nDependency Injection=依赖注入\nNative Shell"}
            />
            <If when={Boolean(notice())}>
              <Text style={{ fontFamily: FLUENT_FONT, color: colors.textSecondary, fontSize: 12, marginTop: 8 }}>
                {notice()}
              </Text>
            </If>
          </View>
        </FluentCard>
      </SettingsGroup>
    </View>
  );
}
