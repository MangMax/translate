import { ModelBadges } from "../ModelBadges";
import { catalogFor } from "../../providers/models";
import { instanceProvider } from "../../providers";
import { requestOnce } from "../../core/scheduler";
import { Easing, Text, View, signal } from "nsh";
import { createAnimatedValue, effect } from "nsh";
import { fetchModelList, inferCapabilities, type ModelInfo } from "../../providers/ai";
import { pluginSchemaOf, schemaOf } from "../../providers/catalog";
import { uninstallPlugin } from "../../plugins/runtime";
import { moveProvider, patchProvider, patchProviderField, setProviderEnabled, settings, type ProviderInstance } from "../../settings";
import { ExpanderChevron, FLUENT_FONT, FluentButton, FluentToggle, WinUISelect, colors, motionTokens, radii } from "../common";
import { icon } from "../icons";
import { providerWebsite, ProviderIcon, invalidateProviderIcon, pickIconFile } from "../providerIcons";
import { TextBox } from "./Rows";
// ---------- 渠道 ----------

// The expander row divider, pixel-measured on the real PowerToys settings:
// every hairline — the one under the header and the ones between rows alike —
// is the single CardStroke composite at black alpha ~0.32 over the content
// fill. XAML's literal #19000000 renders nearly invisible in a straight
// alpha composite because the real control solidifies its transparent
// strokes over the opaque window surface.
const EXPANDER_DIVIDER = "rgba(0,0,0,0.32)";

function fieldRow(label: string, value: () => string, onChange: (value: string) => void, placeholder?: string, masked?: boolean, multiline?: boolean) {
  return (
    // Toolkit SettingsExpanderItemPadding 58,8,44,8 with MinHeight 52; the
    // hairline divides the rows.
    <View
      class="flex-row items-center justify-between"
      style={{ paddingLeft: 58, paddingRight: 44, paddingVertical: 8, minHeight: 52, borderTopWidth: 1, borderTopColor: EXPANDER_DIVIDER }}
    >
      <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary, marginRight: 12 }}>{label}</Text>
      <TextBox width={230} masked={masked} multiline={multiline} height={multiline ? 56 : undefined} placeholder={placeholder} value={value} onChange={onChange} />
    </View>
  );
}

function captionRow(label: string, caption: () => string) {
  return (
    <View
      class="flex-row items-center justify-between"
      style={{ paddingLeft: 58, paddingRight: 44, paddingVertical: 8, minHeight: 44, borderTopWidth: 1, borderTopColor: EXPANDER_DIVIDER }}
    >
      <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary, marginRight: 12 }}>{label}</Text>
      <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary }}>{caption()}</Text>
    </View>
  );
}

const AI_FORMAT_NAMES: Record<string, string> = { openai: "OpenAI", anthropic: "Anthropic", google: "Google AI" };

/** One channel instance as a SettingsExpander: the header carries the brand
 * icon, the display name with its configuration caption, the comparison and
 * fallback-chain toggles and the chevron; the body is the channel's
 * declarative field list plus the AI-only tuning rows, the icon management
 * rows, the chain ordering row and the delete action. Traditional and AI
 * channels share everything — what differs is only which rows the schema
 * declares. */
export function ProviderExpander(props: { item: () => ProviderInstance; armDrag?: (e: any) => void; isPressSuppressed?: () => boolean; startOpen?: boolean; remove?: (id: string) => void }) {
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
  const diagnostics = signal("");
  const check = async () => {
    const provider = instanceProvider({...item(), enabled:true});
    if (!provider?.ready()) { diagnostics.set("请先填写必要配置"); return; }
    const start = Date.now();
    diagnostics.set("测试中…");
    try {
      await requestOnce(provider,{text:"Hello",from:"en",to:"zh-Hans"},settings().timeoutSeconds*1000);
      diagnostics.set("连接成功 · "+(Date.now()-start)+" ms");
    } catch (e) {
      diagnostics.set(String(e).slice(0,120));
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
      if (list.length) patchProviderField(item().id, "modelCatalog", JSON.stringify(list));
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

  const capabilityText = () => {
    if (schema?.type !== "ai") return "";
    const model = (item().fields.model ?? "").trim();
    if (!model) return "";
    const known = models().find((entry) => entry.id === model) ?? inferCapabilities(model);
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

  const orderIndex = () => settings().providers.findIndex((entry) => entry.id === item().id);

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
          paddingLeft: 16,
          paddingRight: 4,
          paddingVertical: 16,
          minHeight: 68,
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
        <View style={{ marginRight: 16 }}>
          <ProviderIcon size={20} explicit={() => item().icon} website={iconWebsite()} name={() => displayName()} />
        </View>
        <View class="flex-1">
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 14, color: colors.textPrimary }}>{displayName()}</Text>
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary, marginTop: 2 }}>{caption()}</Text>
        </View>
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary, marginRight: 6 }}>启用</Text>
        <FluentToggle bare label="启用" value={() => item().enabled} onChange={(value) => setProviderEnabled(item().id, value)} />
        {/* XAML ExpandCollapseChevronBorder: a 32x32 box whose Margin is
            0,0,8,0 — the chip's right edge sits 8+4=12px in from the card
            edge because the header padding right is only 4. */}
        <View style={{ marginLeft: 20, marginRight: 8 }}>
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
            ? fieldRow("模型", () => item().fields.model ?? "", (value) => patchProviderField(item().id, "model", value), schema?.fields.find((field) => field.key === "model")?.placeholder)
            : null}
          {schema?.type === "ai" ? (
            <View
              class="flex-row items-center justify-between"
              style={{ paddingLeft: 58, paddingRight: 44, paddingVertical: 8, minHeight: 52, borderTopWidth: 1, borderTopColor: EXPANDER_DIVIDER }}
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
              style={{ paddingLeft: 58, paddingRight: 44, paddingVertical: 8, minHeight: 52, borderTopWidth: 1, borderTopColor: EXPANDER_DIVIDER }}
            >
              <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary, marginRight: 12 }}>选择模型</Text>
              <WinUISelect
                minWidth={230}
                popupWidth={490}
                maxPopupHeight={320}
                accessibilityLabel="选择模型"
                triggerValue={() => {
                  const id = item().fields.model || "选择模型";
                  return id.length > 26 ? id.slice(0,23)+"…" : id;
                }}
                items={models().map((entry) => ({ value: entry.id, title: entry.id, capability:entry }))}
                value={() => item().fields.model ?? ""}
                onChange={(value) => patchProviderField(item().id, "model", value)}
              />
            </View>
          </If>
          <If when={schema?.type==="ai" && !!item().fields.model}>
            <View class="flex-row items-center justify-between" style={{paddingLeft:58,paddingRight:44,minHeight:48}}>
              <Text style={{fontSize:13,color:colors.textPrimary}}>模型能力</Text>
              <View class="flex-row items-center" style={{gap:12}}>
                <ModelBadges info={catalogFor(item()).find(m=>m.id===item().fields.model) ?? inferCapabilities(item().fields.model ?? "")}/>
                <Text style={{fontSize:12,color:colors.textSecondary}}>{capabilityText()}</Text>
              </View>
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
              style={{ paddingLeft: 58, paddingRight: 44, paddingVertical: 8, minHeight: 52, borderTopWidth: 1, borderTopColor: EXPANDER_DIVIDER }}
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
          <View class="flex-row items-center" style={{ paddingLeft:58,paddingRight:44,minHeight:52,gap:10 }}>
            <FluentButton small label="测试连接" disabled={diagnostics()==="测试中…"} onPress={()=>void check()} />
            <Text style={{color:colors.textSecondary, fontSize:12, flexShrink:1}}>{diagnostics() || "发送 Hello 测试翻译，可能消耗额度"}</Text>
          </View>
          {/* The icon rows: preview with the refresh/upload actions, then
              the online-link override field. */}
          <View
            class="flex-row items-center justify-between"
            style={{ paddingLeft: 58, paddingRight: 44, paddingVertical: 8, minHeight: 52, borderTopWidth: 1, borderTopColor: EXPANDER_DIVIDER }}
          >
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary, marginRight: 12 }}>图标</Text>
            <View class="flex-row items-center" style={{ gap: 8 }}>
              <ProviderIcon size={20} explicit={() => item().icon} website={iconWebsite()} name={() => displayName()} />
              <FluentButton small label="重新获取" accessibilityLabel="重新获取图标" onPress={() => void refetchIcon()} />
              <FluentButton small label="上传" accessibilityLabel="上传图标" onPress={() => void pickUpload()} />
            </View>
          </View>
          {fieldRow("图标链接", () => item().icon ?? "", (value) => patchProvider(item().id, { icon: value }), "图片直链或官网地址，留空自动获取")}
          {/* Ordering inside the fallback chain; the row reads as disabled
              context when the instance is not in the chain. */}
          <View
            class="flex-row items-center justify-between"
            style={{ paddingLeft: 58, paddingRight: 44, paddingVertical: 8, minHeight: 52, borderTopWidth: 1, borderTopColor: EXPANDER_DIVIDER }}
          >
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary, marginRight: 12 }}>顺序</Text>
            <View class="flex-row items-center" style={{ gap: 8 }}>
              <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary }}>
                {`第 ${orderIndex() + 1} 位`}
              </Text>
              <FluentButton small disabled={orderIndex() <= 0} label="上移" accessibilityLabel="上移" onPress={() => moveProvider(item().id, -1)} />
              <FluentButton small disabled={orderIndex() >= settings().providers.length - 1} label="下移" accessibilityLabel="下移" onPress={() => moveProvider(item().id, 1)} />
            </View>
          </View>
          {schema?.deletable ? (
            <View class="flex-row items-center justify-end" style={{ paddingLeft: 58, paddingRight: 44, paddingVertical: 8, borderTopWidth: 1, borderTopColor: EXPANDER_DIVIDER }}>
              <FluentButton small label="删除此渠道" accessibilityLabel="删除此渠道" onPress={() => {
                props.remove?.(item().id);
              }} />
            </View>
          ) : null}
          {isPlugin ? (
            <View
              class="flex-row items-center justify-between"
              style={{ paddingLeft: 58, paddingRight: 44, paddingVertical: 8, minHeight: 52, borderTopWidth: 1, borderTopColor: EXPANDER_DIVIDER }}
            >
              <View class="flex-1" style={{ marginRight: 12 }}>
                <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13, color: colors.textPrimary }}>卸载插件</Text>
                <Text style={{ fontFamily: FLUENT_FONT, fontSize: 11, color: colors.textSecondary, marginTop: 2 }}>删除插件文件与渠道实例，不可恢复</Text>
              </View>
              <FluentButton
                small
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
