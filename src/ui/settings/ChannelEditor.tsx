import { ModelBadges } from "../ModelBadges";
import { catalogFor } from "../../providers/models";
import { instanceProvider } from "../../providers";
import { requestOnce } from "../../core/scheduler";
import { Easing, Text, View, createAnimatedValue, effect, keymap, signal } from "nsh";
import { availableReasoningEfforts, fetchModelList, inferCapabilities, reasoningEffortLabel, resolveReasoningEffort } from "../../providers/ai";
import { pluginSchemaOf, schemaOf } from "../../providers/catalog";
import { uninstallPlugin } from "../../plugins/runtime";
import { patchProvider, patchProviderField, setProviderEnabled, settings, type ProviderInstance } from "../../settings";
import { ExpanderChevron, FLUENT_FONT, FluentButton, FluentTextBox, FluentToggle, IconImage, WinUISelect, colors, motionTokens, radii } from "../common";
import { isMac } from "../platform";
import { providerWebsite, ProviderIcon, invalidateProviderIcon, pickIconFile } from "../providerIcons";
import { GroupLabel, SettingsGroup } from "./Rows";
// ---------- 渠道 ----------

function fieldRow(label: string, value: () => string, onChange: (value: string) => void, placeholder?: string, masked?: boolean, multiline?: boolean) {
  return (
    // Aligned cleanly with the header title anchor (10 + 16 + 6 + 20 + 14 = 66px)
    // and generous 320px input width for full API base URLs and keys.
    <View
      class="flex-row items-center justify-between"
      style={{ paddingLeft: 66, paddingRight: 44, paddingVertical: 8, minHeight: 52, borderTopWidth: 1, borderTopColor: colors.expanderDivider }}
    >
      <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary, marginRight: 16 }}>{label}</Text>
      <FluentTextBox width={320} masked={masked} multiline={multiline} height={multiline ? 56 : undefined} placeholder={placeholder} value={value} onChange={onChange} />
    </View>
  );
}

function captionRow(label: string, caption: () => string) {
  return (
    <View
      class="flex-row items-center justify-between"
      style={{ paddingLeft: 66, paddingRight: 44, paddingVertical: 8, minHeight: 44, borderTopWidth: 1, borderTopColor: colors.expanderDivider }}
    >
      <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary, marginRight: 16 }}>{label}</Text>
      <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary }}>{caption()}</Text>
    </View>
  );
}

function macRow(label: string, control: any, opts?: { first?: boolean; subtitle?: string; alignStart?: boolean }) {
  return (
    <View class="w-full">
      {!opts?.first ? (
        <View style={{ height: 0.5, marginHorizontal: 14, backgroundColor: colors.expanderDivider }} />
      ) : null}
      <View
        class="flex-row justify-between"
        style={{
          alignItems: opts?.alignStart ? "flex-start" : "center",
          paddingHorizontal: 14,
          paddingVertical: 10,
          minHeight: 44,
          gap: 16,
        }}
      >
        <View class="flex-1" style={{ minWidth: 0, paddingTop: opts?.alignStart ? 4 : 0 }}>
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13.5, color: colors.textPrimary }}>{label}</Text>
          {opts?.subtitle ? (
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 11.5, color: colors.textSecondary, marginTop: 2, lineHeight: 16 }}>
              {opts.subtitle}
            </Text>
          ) : null}
        </View>
        {control}
      </View>
    </View>
  );
}

const AI_FORMAT_NAMES: Record<string, string> = { openai: "OpenAI", anthropic: "Anthropic", google: "Google AI" };

/** Native macOS System Settings drill-in detail page for one translation channel
 * (Apple HIG `Form(.grouped)` + `< 翻译渠道` back bar, replacing WinUI's inline
 * accordion expander on macOS). */
export function MacChannelDetailPage(props: {
  item: () => ProviderInstance | undefined;
  onBack: () => void;
  onRemove: (id: string) => void;
}) {
  const initial = props.item();
  if (!initial) return null;
  const item = () => props.item() ?? initial;
  const kind = initial.kind;
  const schema = schemaOf(kind);
  const isPlugin = Boolean(pluginSchemaOf(kind));
  const confirmingUninstall = signal(false);
  const diagnostics = signal<{ state: "idle" | "busy" | "ok" | "error"; text: string }>({ state: "idle", text: "" });
  const fetchState = signal<"idle" | "loading" | "done" | "error">("idle");
  const fetchError = signal("");

  effect(() => {
    try {
      return keymap.bind("escape", () => props.onBack(), { when: "always" });
    } catch {
      return undefined;
    }
  });

  const displayName = () => item().name || schema?.kindName || item().kind;
  const iconWebsite = () => providerWebsite(item());
  const caption = () => {
    if (schema?.type === "ai") {
      const model = (item().fields.model ?? "").trim();
      return model ? `${model} · ${AI_FORMAT_NAMES[item().format ?? "openai"] ?? item().format} 格式` : "未设置模型";
    }
    return schema?.hint ?? "";
  };
  const models = () => (item().fields.modelCatalog ? catalogFor(item()) : []);
  const currentModelInfo = () => {
    const model = (item().fields.model ?? "").trim();
    if (!model) return undefined;
    return catalogFor(item()).find((entry) => entry.id === model) ?? inferCapabilities(model);
  };
  const reasoningEfforts = () => availableReasoningEfforts(item(), currentModelInfo());
  const activeReasoningEffort = () => resolveReasoningEffort(item(), currentModelInfo()) ?? "";
  const selectModel = (modelId: string) => {
    const prev = (item().fields.model ?? "").trim();
    patchProviderField(item().id, "model", modelId);
    const trimmed = modelId.trim();
    const info = catalogFor(item()).find((entry) => entry.id === trimmed) ?? (trimmed ? inferCapabilities(trimmed) : undefined);
    const efforts = availableReasoningEfforts(item(), info);
    const saved = (item().reasoningEffort ?? "").trim();
    if (efforts.length === 0) {
      if (saved) patchProvider(item().id, { reasoningEffort: undefined });
    } else if (trimmed !== prev || !saved || !efforts.includes(saved)) {
      patchProvider(item().id, { reasoningEffort: efforts[0] });
    }
  };
  const loadModels = async () => {
    fetchState.set("loading");
    fetchError.set("");
    try {
      const before = item();
      const list = await fetchModelList(before);
      if (item().fields.endpoint !== before.fields.endpoint || item().fields.apiKey !== before.fields.apiKey || item().format !== before.format) {
        fetchState.set("idle");
        return;
      }
      if (list.length) {
        patchProviderField(item().id, "modelCatalog", JSON.stringify(list));
        const selected = list.find((entry) => entry.id === (item().fields.model ?? "").trim());
        if (selected) {
          const efforts = availableReasoningEfforts(item(), selected);
          const saved = (item().reasoningEffort ?? "").trim();
          if (efforts.length === 0 && saved) patchProvider(item().id, { reasoningEffort: undefined });
          else if (efforts.length > 0 && (!saved || !efforts.includes(saved))) patchProvider(item().id, { reasoningEffort: efforts[0] });
        }
      }
      fetchState.set(list.length ? "done" : "error");
      if (!list.length) fetchError.set("接口返回空列表");
    } catch (cause) {
      fetchState.set("error");
      fetchError.set(cause instanceof Error ? cause.message.slice(0, 90) : String(cause));
    }
  };
  const capabilityText = () => {
    if (schema?.type !== "ai") return "";
    const known = currentModelInfo();
    if (!known) return "";
    const parts: string[] = [];
    if (known.contextTokens) parts.push(`上下文 ${Math.round(known.contextTokens / 1024)}K tokens`);
    if (known.reasoning === true) parts.push("推理模型");
    else if (known.reasoning === "optional") parts.push("可调推理");
    return parts.join(" · ");
  };
  const check = async () => {
    const provider = instanceProvider({ ...item(), enabled: true });
    if (!provider?.ready()) {
      diagnostics.set({ state: "error", text: "请先填写必要配置" });
      return;
    }
    const start = Date.now();
    diagnostics.set({ state: "busy", text: "测试中…" });
    try {
      await requestOnce(provider, { text: "Hello", from: "en", to: "zh-Hans" }, settings().timeoutSeconds * 1000);
      diagnostics.set({ state: "ok", text: "连接成功 · " + (Date.now() - start) + " ms" });
    } catch (e) {
      diagnostics.set({ state: "error", text: String(e).slice(0, 120) });
    }
  };
  const pickUpload = async () => {
    const dataUri = await pickIconFile();
    if (dataUri) patchProvider(item().id, { icon: dataUri });
  };
  const refetchIcon = async () => {
    const website = iconWebsite();
    if (!website) return;
    await invalidateProviderIcon(website);
    const currentIcon = item().icon;
    patchProvider(item().id, { icon: "" });
    setTimeout(() => patchProvider(item().id, { icon: currentIcon ?? "" }), 30);
  };

  const nonModelFields = (schema?.fields ?? []).filter((field) => field.key !== "model");
  const hasConfigSection = (schema?.type === "ai" && schema?.deletable) || nonModelFields.length > 0 || schema?.type === "ai";
  let configIdx = 0;
  const nextFirst = () => configIdx++ === 0;

  return (
    <View style={{ paddingBottom: 36 }}>
      {/* Native macOS System Settings navigation bar: `< 翻译渠道` back button + detail title */}
      <View class="flex-row items-center" style={{ marginBottom: 16, gap: 10 }}>
        <View
          role="button"
          accessibilityLabel="返回翻译渠道列表"
          onPress={props.onBack}
          class="flex-row items-center"
          style={[
            {
              height: 28,
              paddingLeft: 8,
              paddingRight: 11,
              gap: 4,
              borderRadius: 9999,
              borderCurve: "continuous",
              backgroundColor: colors.subtleFillSecondary,
              borderWidth: 0.5,
              borderColor: colors.controlStroke,
            },
            { transitionProperty: "colors", transitionDuration: motionTokens.fasterDuration, transitionTimingFunction: motionTokens.colorEase },
          ]}
          hoverStyle={{ backgroundColor: colors.controlFillHover }}
          activeStyle={{ backgroundColor: colors.controlFillPressed }}
        >
          <IconImage name="chevron-left" size={12} color={colors.textPrimary} />
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, fontWeight: "500", color: colors.textPrimary }}>翻译渠道</Text>
        </View>
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 20, fontWeight: "700", color: colors.textPrimary }}>
          {displayName()}
        </Text>
      </View>

      {/* Hero header grouped card */}
      <SettingsGroup>
        <View class="flex-row items-center" style={{ paddingHorizontal: 16, paddingVertical: 14, gap: 14 }}>
          <ProviderIcon size={32} explicit={() => item().icon} website={iconWebsite()} name={() => displayName()} />
          <View class="flex-1" style={{ minWidth: 0 }}>
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 15, fontWeight: "600", color: colors.textPrimary }}>{displayName()}</Text>
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary, marginTop: 2 }}>{caption()}</Text>
          </View>
          <FluentToggle label="启用" value={() => item().enabled} onChange={(value) => setProviderEnabled(item().id, value)} />
        </View>
      </SettingsGroup>

      {/* Grouped configuration fields */}
      {hasConfigSection ? (
        <View>
          <GroupLabel text="配置" />
          <SettingsGroup>
            {schema?.type === "ai" && schema?.deletable
              ? macRow(
                  "名称",
                  <FluentTextBox width={300} placeholder={schema?.kindName} value={() => item().name} onChange={(value) => patchProvider(item().id, { name: value })} />,
                  { first: nextFirst() },
                )
              : null}
            {nonModelFields.map((field) =>
              macRow(
                field.label,
                <FluentTextBox
                  width={300}
                  masked={field.masked}
                  placeholder={field.placeholder}
                  value={() => item().fields[field.key] ?? ""}
                  onChange={(value) => patchProviderField(item().id, field.key, value)}
                />,
                { first: nextFirst() },
              ),
            )}
            {schema?.type === "ai"
              ? macRow(
                  "模型",
                  <FluentTextBox
                    width={300}
                    placeholder={schema?.fields.find((field) => field.key === "model")?.placeholder}
                    value={() => item().fields.model ?? ""}
                    onChange={(value) => selectModel(value)}
                  />,
                  { first: nextFirst() },
                )
              : null}
            {schema?.type === "ai"
              ? macRow(
                  "模型列表",
                  <FluentButton
                    small
                    disabled={fetchState() === "loading"}
                    label={fetchState() === "loading" ? "获取中…" : "获取模型列表"}
                    accessibilityLabel="获取模型列表"
                    onPress={() => void loadModels()}
                  />,
                  {
                    first: nextFirst(),
                    subtitle: fetchState() === "error" ? fetchError() : fetchState() === "done" ? `已获取 ${models().length} 个模型` : undefined,
                  },
                )
              : null}
            <If when={schema?.type === "ai" && models().length > 0}>
              {macRow(
                "选择模型",
                <WinUISelect
                  minWidth={300}
                  popupWidth={460}
                  maxPopupHeight={320}
                  accessibilityLabel="选择模型"
                  triggerValue={() => {
                    const id = item().fields.model || "选择模型";
                    return id.length > 32 ? id.slice(0, 29) + "…" : id;
                  }}
                  items={models().map((entry) => ({ value: entry.id, title: entry.id, capability: entry }))}
                  value={() => item().fields.model ?? ""}
                  onChange={(value) => selectModel(value)}
                />,
              )}
            </If>
            <If when={schema?.type === "ai" && !!item().fields.model}>
              {macRow(
                "模型能力",
                <View class="flex-row items-center" style={{ gap: 10 }}>
                  <ModelBadges info={currentModelInfo() ?? inferCapabilities(item().fields.model ?? "")} />
                  <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary }}>{capabilityText()}</Text>
                </View>,
              )}
            </If>
            <If when={schema?.type === "ai" && reasoningEfforts().length > 0}>
              {macRow(
                "思考程度",
                <WinUISelect
                  minWidth={240}
                  accessibilityLabel="思考程度"
                  items={reasoningEfforts().map((level) => ({ value: level, title: reasoningEffortLabel(level) }))}
                  value={activeReasoningEffort}
                  onChange={(value) => patchProvider(item().id, { reasoningEffort: value })}
                />,
                { subtitle: "按当前模型可用档位读取，默认最低档以加快翻译速度" },
              )}
            </If>
            {schema?.type === "ai"
              ? macRow(
                  "接口格式",
                  <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textSecondary }}>
                    {AI_FORMAT_NAMES[item().format ?? "openai"] ?? (item().format ?? "openai")}
                  </Text>,
                )
              : null}
            {schema?.type === "ai"
              ? macRow(
                  "温度",
                  <FluentTextBox
                    width={120}
                    placeholder="0.3"
                    value={() => String(item().temperature ?? 0.3)}
                    onChange={(value) => {
                      const parsed = parseFloat(value);
                      if (!Number.isNaN(parsed)) patchProvider(item().id, { temperature: Math.max(0, Math.min(2, parsed)) });
                    }}
                  />,
                )
              : null}
            {schema?.type === "ai"
              ? macRow(
                  "流式输出",
                  <FluentToggle label="流式输出" value={() => item().stream !== false} onChange={(value) => patchProvider(item().id, { stream: value })} />,
                )
              : null}
            {schema?.type === "ai"
              ? macRow(
                  "附加系统提示",
                  <FluentTextBox
                    width={300}
                    multiline
                    height={56}
                    placeholder="追加在默认翻译要求之后"
                    value={() => item().systemPrompt ?? ""}
                    onChange={(value) => patchProvider(item().id, { systemPrompt: value })}
                  />,
                  { alignStart: true },
                )
              : null}
            {schema?.type === "ai"
              ? macRow(
                  "提示词模板",
                  <FluentTextBox
                    width={300}
                    multiline
                    height={56}
                    placeholder="留空使用默认；可用 {text} {targetName} {target} {source}"
                    value={() => item().promptTemplate ?? ""}
                    onChange={(value) => patchProvider(item().id, { promptTemplate: value })}
                  />,
                  { alignStart: true },
                )
              : null}
          </SettingsGroup>
        </View>
      ) : null}

      {/* Connection test group */}
      <GroupLabel text="连接测试" />
      <SettingsGroup>
        <View class="flex-row items-center justify-between" style={{ paddingHorizontal: 14, paddingVertical: 11, minHeight: 46, gap: 12 }}>
          <View class="flex-row items-center flex-1" style={{ gap: 8, minWidth: 0 }}>
            <If when={diagnostics().state === "ok"}>
              <IconImage name="check-circle" size={14} color={colors.systemSuccess} />
            </If>
            <If when={diagnostics().state === "error"}>
              <IconImage name="error-circle" size={14} color={colors.systemError} />
            </If>
            <Text
              style={{
                fontFamily: FLUENT_FONT,
                color: diagnostics().state === "ok" ? colors.systemSuccess : diagnostics().state === "error" ? colors.systemError : colors.textSecondary,
                fontSize: 12.5,
                flexShrink: 1,
              }}
            >
              {diagnostics().text || "发送 Hello 测试翻译，可能消耗额度"}
            </Text>
          </View>
          <FluentButton small label={diagnostics().state === "busy" ? "测试中…" : "测试连接"} disabled={diagnostics().state === "busy"} onPress={() => void check()} />
        </View>
      </SettingsGroup>

      {/* Icon customization group */}
      <GroupLabel text="外观与图标" />
      <SettingsGroup>
        {macRow(
          "图标",
          <View class="flex-row items-center" style={{ gap: 8 }}>
            <ProviderIcon size={20} explicit={() => item().icon} website={iconWebsite()} name={() => displayName()} />
            <FluentButton small label="重新获取" accessibilityLabel="重新获取图标" onPress={() => void refetchIcon()} />
            <FluentButton small label="上传" accessibilityLabel="上传图标" onPress={() => void pickUpload()} />
          </View>,
          { first: true },
        )}
        {macRow(
          "图标链接",
          <FluentTextBox
            width={300}
            placeholder="图片直链或官网地址，留空自动获取"
            value={() => item().icon ?? ""}
            onChange={(value) => patchProvider(item().id, { icon: value })}
          />,
        )}
      </SettingsGroup>

      {/* Destructive actions */}
      {schema?.deletable || isPlugin ? (
        <View>
          <GroupLabel text="管理" />
          <SettingsGroup>
            {schema?.deletable ? (
              <View class="flex-row items-center justify-between" style={{ paddingHorizontal: 14, paddingVertical: 11, minHeight: 46 }}>
                <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13.5, color: colors.textPrimary }}>移除此自定义渠道</Text>
                <FluentButton
                  small
                  destructive
                  icon="trash"
                  label="删除此渠道"
                  accessibilityLabel="删除此渠道"
                  onPress={() => {
                    const id = item().id;
                    props.onBack();
                    props.onRemove(id);
                  }}
                />
              </View>
            ) : null}
            {isPlugin ? (
              macRow(
                "卸载插件",
                <FluentButton
                  small
                  destructive
                  label={confirmingUninstall() ? "确认卸载？" : "卸载插件"}
                  accessibilityLabel="卸载插件"
                  onPress={() => {
                    if (confirmingUninstall()) {
                      const id = item().id;
                      const k = item().kind;
                      props.onBack();
                      props.onRemove(id);
                      void uninstallPlugin(k);
                    } else {
                      confirmingUninstall.set(true);
                      setTimeout(() => confirmingUninstall.set(false), 3000);
                    }
                  }}
                />,
                { first: !schema?.deletable, subtitle: "删除插件文件与渠道实例，不可恢复" },
              )
            ) : null}
          </SettingsGroup>
        </View>
      ) : null}
    </View>
  );
}

/** One channel instance as a SettingsExpander: the header carries the brand
 * icon, the display name with its configuration caption, the comparison and
 * fallback-chain toggles and the chevron; the body is the channel's
 * declarative field list plus the AI-only tuning rows, the icon management
 * rows, the chain ordering row and the delete action. Traditional and AI
 * channels share everything — what differs is only which rows the schema
 * declares. */
export function ProviderExpander(props: {
  item: () => ProviderInstance;
  armDrag?: (e: any) => void;
  isPressSuppressed?: () => boolean;
  startOpen?: boolean;
  remove?: (id: string) => void;
  onInspect?: (id: string) => void;
  first?: () => boolean;
  dragging?: () => boolean;
}) {
  // startOpen: the removal ghost renders the row exactly as the user left
  // it — expanded — without playing the expand animation. clipH -1 means
  // "unrestricted", the same resting state an opened row settles into.
  const expanded = signal(Boolean(props.startOpen));
  const headerHovered = signal(false);
  const headerPressed = signal(false);
  // Two-tap confirmation for plugin uninstall: the first press arms the
  // button for three seconds, the second executes. A confirmation dialog
  // for a destructive-but-rare action would be heavier than the action.
  const confirmingUninstall = signal(false);
  const item = props.item;
  // The kind and its schema are immutable for the instance's lifetime:
  // nothing in the app re-kinds an instance, and reading them through
  // item() inside JSX child expressions makes those expressions REACTIVE —
  // every keystroke into a settings field writes settings, re-evaluates
  // the expression, and nsh replaces the whole subtree it produced. That
  // is the focus-loss mechanism: the TextBox's native input is destroyed
  // and rebuilt on every character. Read once, outside any reactive scope,
  // and the field rows become write-once elements whose only reactive
  // parts are the value bindings inside them.
  const kind = item().kind;
  const schema = schemaOf(kind);
  const isPlugin = Boolean(pluginSchemaOf(kind));
  const diagnostics = signal<{ state: "idle" | "busy" | "ok" | "error"; text: string }>({ state: "idle", text: "" });
  const check = async () => {
    const provider = instanceProvider({ ...item(), enabled: true });
    if (!provider?.ready()) {
      diagnostics.set({ state: "error", text: "请先填写必要配置" });
      return;
    }
    const start = Date.now();
    diagnostics.set({ state: "busy", text: "测试中…" });
    try {
      await requestOnce(provider, { text: "Hello", from: "en", to: "zh-Hans" }, settings().timeoutSeconds * 1000);
      diagnostics.set({ state: "ok", text: "连接成功 · " + (Date.now() - start) + " ms" });
    } catch (e) {
      diagnostics.set({ state: "error", text: String(e).slice(0, 120) });
    }
  };
  const displayName = () => item().name || schema?.kindName || item().kind;

  // AI model listing, fetched on demand into this row's own signals — the
  // keyed row lives as long as the instance does, so the list survives
  // configuration patches.
  const models = () => item().fields.modelCatalog ? catalogFor(item()) : [];
  const fetchState = signal<"idle" | "loading" | "done" | "error">("idle");
  const fetchError = signal("");
  const loadModels = async () => {
    fetchState.set("loading");
    fetchError.set("");
    try {
      const before = item();
      const list = await fetchModelList(before);
      if (item().fields.endpoint !== before.fields.endpoint || item().fields.apiKey !== before.fields.apiKey ||
          item().format !== before.format) { fetchState.set("idle"); return; }
      if (list.length) {
        patchProviderField(item().id, "modelCatalog", JSON.stringify(list));
        const selected = list.find((entry) => entry.id === (item().fields.model ?? "").trim());
        if (selected) {
          const efforts = availableReasoningEfforts(item(), selected);
          const saved = (item().reasoningEffort ?? "").trim();
          if (efforts.length === 0 && saved) patchProvider(item().id, { reasoningEffort: undefined });
          else if (efforts.length > 0 && (!saved || !efforts.includes(saved))) patchProvider(item().id, { reasoningEffort: efforts[0] });
        }
      }
      fetchState.set("done");
      if (list.length === 0) {
        fetchState.set("error");
        fetchError.set("接口返回空列表");
      }
    } catch (cause) {
      fetchState.set("error");
      fetchError.set(cause instanceof Error ? cause.message.slice(0, 90) : String(cause));
    }
  };

  const currentModelInfo = () => {
    const model = (item().fields.model ?? "").trim();
    if (!model) return undefined;
    return catalogFor(item()).find((entry) => entry.id === model) ?? inferCapabilities(model);
  };
  const reasoningEfforts = () => availableReasoningEfforts(item(), currentModelInfo());
  const activeReasoningEffort = () => resolveReasoningEffort(item(), currentModelInfo()) ?? "";
  const selectModel = (modelId: string) => {
    const prev = (item().fields.model ?? "").trim();
    patchProviderField(item().id, "model", modelId);
    const trimmed = modelId.trim();
    const info = catalogFor(item()).find((entry) => entry.id === trimmed) ?? (trimmed ? inferCapabilities(trimmed) : undefined);
    const efforts = availableReasoningEfforts(item(), info);
    const saved = (item().reasoningEffort ?? "").trim();
    if (efforts.length === 0) {
      if (saved) patchProvider(item().id, { reasoningEffort: undefined });
    } else if (trimmed !== prev || !saved || !efforts.includes(saved)) {
      patchProvider(item().id, { reasoningEffort: efforts[0] });
    }
  };

  const capabilityText = () => {
    if (schema?.type !== "ai") return "";
    const known = currentModelInfo();
    if (!known) return "";
    const parts: string[] = [];
    if (known.contextTokens) parts.push(`上下文 ${Math.round(known.contextTokens / 1024)}K tokens`);

    if (known.reasoning === true) parts.push("推理模型");
    else if (known.reasoning === "optional") parts.push("可调推理");
    return parts.join(" · ");
  };

  // The expand/collapse animation, reverse-engineered frame by frame from
  // muxc's Expander.xaml visual states (ExpandDown / CollapseDown):
  //
  // - the header never moves;
  // - EXPAND makes room instantly — the rows below jump, they do not glide
  //   (XAML's content row is a stretch star-row whose height changes in the
  //   same frame the ToggleButton flips) — while the content slides DOWN
  //   from -ContentHeight to 0 over 333ms on KeySpline "0,0 0,1"
  //   (fast-out-slow-in), revealed by a composition InsetClip so the top
  //   edge of the content uncovers line by line;
  // - COLLAPSE slides the content DOWN AND OUT over the first 167ms on
  //   KeySpline "1,1 0,1" (the fast-in-ish collapse spline), holds it
  //   hidden for the remaining 33ms, and collapses the row at 200ms — the
  //   rows below jump up exactly when the content is already gone;
  // - interrupting mid-flight restarts the transition from the position
  //   the slide had reached, which is what the first keyframe's current
  //   value reproduces.
  //
  // NSH has no percentage keyframes, so the slide needs the pixel height:
  // the content stays mounted inside a zero-height clip and reports its
  // natural height through onLayout.
  const slideY = createAnimatedValue(0);
  const clipH = signal(props.startOpen ? -1 : 0);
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
    if (expanded()) {
      collapse();
    } else {
      expand();
    }
  };

  const iconWebsite = () => providerWebsite(item());
  const caption = () => {
    if (schema?.type === "ai") {
      const model = (item().fields.model ?? "").trim();
      return model ? `${model} · ${AI_FORMAT_NAMES[item().format ?? "openai"] ?? item().format} 格式` : "未设置模型";
    }
    return schema?.hint ?? "";
  };

  const pickUpload = async () => {
    const dataUri = await pickIconFile();
    if (dataUri) patchProvider(item().id, { icon: dataUri });
  };
  const refetchIcon = async () => {
    const website = iconWebsite();
    if (!website) return;
    await invalidateProviderIcon(website);
    // Clearing and restoring the explicit field re-runs the icon effect.
    const currentIcon = item().icon;
    patchProvider(item().id, { icon: "" });
    setTimeout(() => patchProvider(item().id, { icon: currentIcon ?? "" }), 30);
  };

  // On macOS, System Settings uses grouped navigation rows (`Form(.grouped)` + trailing `›`
  // drilling into `MacChannelDetailPage`) instead of WinUI's inline SettingsExpander accordion.
  if (isMac() && props.onInspect) {
    const isFirst = () => props.first?.() ?? false;
    const isDragging = () => props.dragging?.() ?? false;
    return (
      <View
        class="w-full"
        style={{
          backgroundColor: isDragging() ? colors.flyoutFill : "transparent",
          borderRadius: isDragging() ? 10 : 0,
          overflow: "hidden",
        }}
      >
        <If when={!isFirst() && !isDragging()}>
          <View style={{ height: 0.5, marginLeft: 62, marginRight: 14, backgroundColor: colors.expanderDivider }} />
        </If>
        <View
          role="button"
          accessibilityLabel={`${displayName()}设置`}
          class="flex-row items-center"
          style={{
            paddingLeft: 10,
            paddingRight: 12,
            paddingVertical: 11,
            minHeight: 54,
            transitionProperty: "colors",
            transitionDuration: motionTokens.colorDuration,
            transitionTimingFunction: motionTokens.colorEase,
          }}
          hoverStyle={{ backgroundColor: colors.subtleHover }}
          activeStyle={{ backgroundColor: colors.subtlePressed }}
          onMouseEnter={() => headerHovered.set(true)}
          onMouseLeave={() => {
            headerHovered.set(false);
            headerPressed.set(false);
          }}
          onPressDown={(e: any) => {
            headerPressed.set(true);
            props.armDrag?.(e);
          }}
          onPressUp={() => headerPressed.set(false)}
          onPress={() => {
            if (props.isPressSuppressed?.()) return;
            props.onInspect?.(item().id);
          }}
        >
          <View class="items-center justify-center" style={{ width: 16, height: 20, marginRight: 6, opacity: headerHovered() ? 0.92 : 0.44 }}>
            <IconImage name="drag-handle" size={14} color={colors.textSecondary} />
          </View>
          <View style={{ marginRight: 12, opacity: item().enabled ? 1 : 0.56 }}>
            <ProviderIcon size={22} explicit={() => item().icon} website={iconWebsite()} name={() => displayName()} />
          </View>
          <View class="flex-1" style={{ opacity: item().enabled ? 1 : 0.72, paddingRight: 12 }}>
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13.5, fontWeight: "500", color: colors.textPrimary }}>{displayName()}</Text>
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 11.5, color: colors.textSecondary, marginTop: 1 }}>{caption()}</Text>
          </View>
          <FluentToggle label="启用" value={() => item().enabled} onChange={(value) => setProviderEnabled(item().id, value)} />
          <View class="items-center justify-center" style={{ width: 20, height: 20, marginLeft: 10 }}>
            <IconImage name="chevron-right" size={12} color={colors.textTertiary} />
          </View>
        </View>
      </View>
    );
  }

  return (
    <View
      style={{
        width: "100%",
        borderWidth: 1,
        borderColor: colors.cardStroke,
        backgroundColor: colors.cardFill,
        borderRadius: radii.control,
        overflow: "hidden",
      }}
    >
      {/* The header row: toolkit SettingsExpanderHeaderPadding 16,16,4,16,
          MinHeight 68 (SettingsCardMinHeight). */}
      <View
        role="button"
        accessibilityLabel={`${displayName()}设置`}
        accessibilityState={{ expanded: expanded() }}
        class="flex-row items-center"
        style={{
          paddingLeft: 10,
          paddingRight: 4,
          paddingVertical: 14,
          minHeight: 66,
          transitionProperty: "colors",
          transitionDuration: motionTokens.colorDuration,
          transitionTimingFunction: motionTokens.colorEase,
        }}
        hoverStyle={{ backgroundColor: colors.subtleHover }}
        activeStyle={{ backgroundColor: colors.subtlePressed }}
        onMouseEnter={() => headerHovered.set(true)}
        onMouseLeave={() => {
          headerHovered.set(false);
          headerPressed.set(false);
        }}
        onPressDown={(e: any) => {
          headerPressed.set(true);
          props.armDrag?.(e);
        }}
        onPressUp={() => headerPressed.set(false)}
        onPress={() => {
          if (props.isPressSuppressed?.()) return;
          toggleExpanded();
        }}
      >
        <View class="items-center justify-center" style={{ width: 16, height: 20, marginRight: 6, opacity: headerHovered() ? 0.92 : 0.54 }}>
          <IconImage name="drag-handle" size={14} color={colors.textSecondary} />
        </View>
        <View style={{ marginRight: 14, opacity: item().enabled ? 1 : 0.58 }}>
          <ProviderIcon size={20} explicit={() => item().icon} website={iconWebsite()} name={() => displayName()} />
        </View>
        <View class="flex-1" style={{ opacity: item().enabled ? 1 : 0.72 }}>
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 14, color: colors.textPrimary }}>{displayName()}</Text>
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary, marginTop: 2 }}>{caption()}</Text>
        </View>
        <FluentToggle label="启用" value={() => item().enabled} onChange={(value) => setProviderEnabled(item().id, value)} />
        <View style={{ marginLeft: 16, marginRight: 8 }}>
          <ExpanderChevron up={() => expanded()} hovered={() => headerHovered()} pressed={() => headerPressed()} />
        </View>
      </View>
      {/* ExpanderContentClip: the composition InsetClip of the XAML template. */}
      <View
        style={{
          height: clipH() < 0 ? undefined : clipH() === 0 ? 0 : clipH(),
          overflow: "hidden",
        }}
      >
        <View
          onLayout={(event: any) => {
            const height = event?.bounds?.size?.height;
            if (height) contentH = height;
          }}
          style={{
            backgroundColor: colors.cardFillSecondary,
            transform: [{ translateY: slideY }],
          }}
        >
          {schema?.type === "ai" && schema?.deletable
            ? fieldRow("名称", () => item().name, (value) => patchProvider(item().id, { name: value }), schema?.kindName)
            : null}
          {(schema?.fields ?? [])
            .filter((field) => field.key !== "model")
            .map((field) => fieldRow(field.label, () => item().fields[field.key] ?? "", (value) => patchProviderField(item().id, field.key, value), field.placeholder, field.masked))}
          {schema?.type === "ai"
            ? fieldRow("模型", () => item().fields.model ?? "", (value) => selectModel(value), schema?.fields.find((field) => field.key === "model")?.placeholder)
            : null}
          {schema?.type === "ai" ? (
            <View
              class="flex-row items-center justify-between"
              style={{ paddingLeft: 66, paddingRight: 44, paddingVertical: 8, minHeight: 52, borderTopWidth: 1, borderTopColor: colors.expanderDivider }}
            >
              <View class="flex-1" style={{ marginRight: 12 }}>
                <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary }}>模型列表</Text>
                {fetchState() === "error" ? (
                  <Text style={{ fontFamily: FLUENT_FONT, fontSize: 11, color: colors.systemError, marginTop: 2 }}>{fetchError()}</Text>
                ) : fetchState() === "done" ? (
                  <Text style={{ fontFamily: FLUENT_FONT, fontSize: 11, color: colors.textSecondary, marginTop: 2 }}>{`${models().length} 个模型`}</Text>
                ) : null}
              </View>
              <FluentButton small disabled={fetchState() === "loading"} label={fetchState() === "loading" ? "获取中…" : "获取模型列表"} accessibilityLabel="获取模型列表" onPress={() => void loadModels()} />
            </View>
          ) : null}
          <If when={schema?.type === "ai" && models().length > 0}>
            <View
              class="flex-row items-center justify-between"
              style={{ paddingLeft: 66, paddingRight: 44, paddingVertical: 8, minHeight: 52, borderTopWidth: 1, borderTopColor: colors.expanderDivider }}
            >
              <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary, marginRight: 12 }}>选择模型</Text>
              <WinUISelect
                minWidth={320}
                popupWidth={490}
                maxPopupHeight={320}
                accessibilityLabel="选择模型"
                triggerValue={() => {
                  const id = item().fields.model || "选择模型";
                  return id.length > 34 ? id.slice(0, 31) + "…" : id;
                }}
                items={models().map((entry) => ({ value: entry.id, title: entry.id, capability: entry }))}
                value={() => item().fields.model ?? ""}
                onChange={(value) => selectModel(value)}
              />
            </View>
          </If>
          <If when={schema?.type === "ai" && !!item().fields.model}>
            <View
              class="flex-row items-center justify-between"
              style={{ paddingLeft: 66, paddingRight: 44, paddingVertical: 8, minHeight: 48, borderTopWidth: 1, borderTopColor: colors.expanderDivider }}
            >
              <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary }}>模型能力</Text>
              <View class="flex-row items-center" style={{ gap: 12 }}>
                <ModelBadges info={currentModelInfo() ?? inferCapabilities(item().fields.model ?? "")} />
                <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary }}>{capabilityText()}</Text>
              </View>
            </View>
          </If>
          <If when={schema?.type === "ai" && reasoningEfforts().length > 0}>
            <View
              class="flex-row items-center justify-between"
              style={{ paddingLeft: 66, paddingRight: 44, paddingVertical: 8, minHeight: 52, borderTopWidth: 1, borderTopColor: colors.expanderDivider }}
            >
              <View class="flex-1" style={{ marginRight: 12 }}>
                <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary }}>思考程度</Text>
                <Text style={{ fontFamily: FLUENT_FONT, fontSize: 11, color: colors.textSecondary, marginTop: 2 }}>
                  按当前模型可用档位读取，默认最低档以加快翻译速度
                </Text>
              </View>
              <WinUISelect
                minWidth={320}
                accessibilityLabel="思考程度"
                items={reasoningEfforts().map((level) => ({ value: level, title: reasoningEffortLabel(level) }))}
                value={activeReasoningEffort}
                onChange={(value) => patchProvider(item().id, { reasoningEffort: value })}
              />
            </View>
          </If>
          {schema?.type === "ai"
            ? captionRow("接口格式", () => AI_FORMAT_NAMES[item().format ?? "openai"] ?? (item().format ?? "openai"))
            : null}
          {schema?.type === "ai"
            ? fieldRow("温度", () => String(item().temperature ?? 0.3), (value) => {
                const parsed = parseFloat(value);
                if (!Number.isNaN(parsed)) patchProvider(item().id, { temperature: Math.max(0, Math.min(2, parsed)) });
              }, "0.3")
            : null}
          {schema?.type === "ai" ? (
            <View
              class="flex-row items-center justify-between"
              style={{ paddingLeft: 66, paddingRight: 44, paddingVertical: 8, minHeight: 52, borderTopWidth: 1, borderTopColor: colors.expanderDivider }}
            >
              <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary }}>流式输出</Text>
              <FluentToggle label="流式输出" value={() => item().stream !== false} onChange={(value) => patchProvider(item().id, { stream: value })} />
            </View>
          ) : null}
          {schema?.type === "ai"
            ? fieldRow("附加系统提示", () => item().systemPrompt ?? "", (value) => patchProvider(item().id, { systemPrompt: value }), "追加在默认翻译要求之后", false, true)
            : null}
          {schema?.type === "ai"
            ? fieldRow("提示词模板", () => item().promptTemplate ?? "", (value) => patchProvider(item().id, { promptTemplate: value }), "留空使用默认；可用 {text} {targetName} {target} {source}", false, true)
            : null}
          <View
            class="flex-row items-center justify-between"
            style={{ paddingLeft: 66, paddingRight: 44, paddingVertical: 8, minHeight: 52, gap: 12, borderTopWidth: 1, borderTopColor: colors.expanderDivider }}
          >
            <View class="flex-row items-center flex-1" style={{ gap: 8, minWidth: 0 }}>
              <If when={diagnostics().state === "ok"}>
                <IconImage name="check-circle" size={14} color={colors.systemSuccess} />
              </If>
              <If when={diagnostics().state === "error"}>
                <IconImage name="error-circle" size={14} color={colors.systemError} />
              </If>
              <Text
                style={{
                  fontFamily: FLUENT_FONT,
                  color:
                    diagnostics().state === "ok"
                      ? colors.systemSuccess
                      : diagnostics().state === "error"
                        ? colors.systemError
                        : colors.textSecondary,
                  fontSize: 12,
                  flexShrink: 1,
                }}
              >
                {diagnostics().text || "发送 Hello 测试翻译，可能消耗额度"}
              </Text>
            </View>
            <FluentButton small label={diagnostics().state === "busy" ? "测试中…" : "测试连接"} disabled={diagnostics().state === "busy"} onPress={() => void check()} />
          </View>
          {/* Icon management rows */}
          <View
            class="flex-row items-center justify-between"
            style={{ paddingLeft: 66, paddingRight: 44, paddingVertical: 8, minHeight: 52, borderTopWidth: 1, borderTopColor: colors.expanderDivider }}
          >
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary, marginRight: 12 }}>图标</Text>
            <View class="flex-row items-center" style={{ gap: 8 }}>
              <ProviderIcon size={20} explicit={() => item().icon} website={iconWebsite()} name={() => displayName()} />
              <FluentButton small label="重新获取" accessibilityLabel="重新获取图标" onPress={() => void refetchIcon()} />
              <FluentButton small label="上传" accessibilityLabel="上传图标" onPress={() => void pickUpload()} />
            </View>
          </View>
          {fieldRow("图标链接", () => item().icon ?? "", (value) => patchProvider(item().id, { icon: value }), "图片直链或官网地址，留空自动获取")}
          {schema?.deletable ? (
            <View class="flex-row items-center justify-end" style={{ paddingLeft: 66, paddingRight: 44, paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.expanderDivider }}>
              <FluentButton
                small
                destructive
                icon="trash"
                label="删除此渠道"
                accessibilityLabel="删除此渠道"
                onPress={() => {
                  props.remove?.(item().id);
                }}
              />
            </View>
          ) : null}
          {isPlugin ? (
            <View
              class="flex-row items-center justify-between"
              style={{ paddingLeft: 66, paddingRight: 44, paddingVertical: 10, minHeight: 52, borderTopWidth: 1, borderTopColor: colors.expanderDivider }}
            >
              <View class="flex-1" style={{ marginRight: 12 }}>
                <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary }}>卸载插件</Text>
                <Text style={{ fontFamily: FLUENT_FONT, fontSize: 11, color: colors.textSecondary, marginTop: 2 }}>删除插件文件与渠道实例，不可恢复</Text>
              </View>
              <FluentButton
                small
                destructive
                label={confirmingUninstall() ? "确认卸载？" : "卸载插件"}
                accessibilityLabel="卸载插件"
                onPress={() => {
                  if (confirmingUninstall()) {
                    props.remove?.(item().id);
                    void uninstallPlugin(item().kind);
                  } else {
                    confirmingUninstall.set(true);
                    setTimeout(() => confirmingUninstall.set(false), 3000);
                  }
                }}
              />
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}
