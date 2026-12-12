import { Easing, Picker, Text, View, keymap, signal } from "nsh";
import { createAnimatedValue, effect } from "nsh";
import { CHANNEL_CATALOG, schemaOf } from "../../providers/catalog";
import { inspectPlugin, installPluginSource } from "../../plugins/runtime";
import { addProviderInstance, settings } from "../../settings";
import { FLUENT_FONT, FluentButton, IconImage, accentColors, colors, radii } from "../common";
import { icon } from "../icons";
import { ProviderIcon } from "../providerIcons";

/** One kind row of the picker: brand icon, name and hint, with the subtle
 * hover ramp of a XAML list item. Singleton kinds grey out while one
 * instance exists — a second Google would answer the same query twice. */
function ChannelKindRow(props: { kind: string; onPick: () => void }) {
  const schema = schemaOf(props.kind);
  if (!schema) return <View />;
  const singletonExists = () => schema.type !== "ai" && settings().providers.some((instance) => instance.kind === props.kind);
  const disabled = singletonExists();
  return (
    <View
      role="button"
      accessibilityLabel={`添加${schema.kindName}`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => {
        if (singletonExists()) return;
        props.onPick();
      }}
      class="flex-row items-center"
      style={{
        minHeight: 60,
        paddingLeft: 16,
        paddingRight: 16,
        borderRadius: radii.control,
        opacity: disabled ? 0.42 : 1,
      }}
      hoverStyle={disabled ? undefined : { backgroundColor: colors.subtleFillSecondary }}
      activeStyle={disabled ? undefined : { backgroundColor: colors.subtleFillTertiary }}
    >
      {/* The provider brand inside the same circular tile the type rows
          carry, so both views of the dialog read as one control. */}
      <View
        class="items-center justify-center"
        style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.cardFill, borderWidth: 1, borderColor: colors.cardStroke }}
      >
        <ProviderIcon size={24} website={schema.website} name={() => schema.kindName} />
      </View>
      <View style={{ marginLeft: 14, flexShrink: 1, flexGrow: 1 }}>
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 14, fontWeight: "600", color: colors.textPrimary, lineHeight: 20 }}>{schema.kindName}</Text>
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary, lineHeight: 16, marginTop: 2 }}>{schema.hint}</Text>
      </View>
      {disabled ? (
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textTertiary }}>已添加</Text>
      ) : (
        <IconImage name="chevron-right" size={12} color={colors.textTertiary} />
      )}
    </View>
  );
}

/** Whether the add-channel picker is up — module scope because the dialog
 * renders at the window root (like the hotkey capture overlay), not inside
 * the channels page's scroll column where it was born. */
export const addChannelOpen = signal(false);

/** One kind row of the picker's dialog. Choosing adds an instance with its
 * endpoint placeholder and field defaults pre-filled, then closes. */
function pickChannelKind(kind: string) {
  const schema = schemaOf(kind);
  const fields: Record<string, string> = {};
  for (const field of schema?.fields ?? []) {
    if (field.default) fields[field.key] = field.default;
    else if (field.key === "endpoint" && field.placeholder) fields.endpoint = field.placeholder;
  }
  addProviderInstance(kind, schema?.kindName ?? kind, fields);
  addChannelOpen.set(false);
}

/** Reads a plugin package with the native picker: a .js (optionally
 * .ygtplugin.js) source file, small by construction — hooks and a manifest
 * never weigh more than a few kilobytes. */
async function pickPluginSource(): Promise<string | null | undefined> {
  try {
    const picked = await Picker.pickFiles({
      multiple: false,
      filters: [{ name: "翻译插件包", extensions: ["js"] }],
      maxSize: 512 * 1024,
    });
    const first = picked?.[0];
    if (!first?.file) return null;
    const bytes = new Uint8Array(await first.file.arrayBuffer());
    return new TextDecoder("utf-8").decode(bytes);
  } catch {
    return null;
  }
}

/** The add-channel dialog: a WinUI ContentDialog in shape and motion. It
 * offers exactly the two things a user can add — an AI channel configured
 * by hand, or a plugin package installed from disk. The built-in
 * traditional channels ship with the app and are always present; listing
 * them here only answered a question nobody asked. The AI choice drills
 * into the three wire formats; the plugin choice opens the file picker
 * directly and reports validation failures inline.
 *
 * The motion is XAML's DialogShowingStates, measured in muxc generic.xaml:
 *
 *   showing   scale 1.05→1.0 over 500ms on KeySpline (0.1,0.9)(0.2,1.0),
 *             opacity 0→1 linearly over 167ms
 *   hiding    scale 1.0→1.05 over the same 500ms spline,
 *             opacity 1→0 linearly over 83ms
 *
 * The smoke layer is SmokeFillColorDefault, 30% black. */
export function AddChannelDialogContent() {
  const cardScale = createAnimatedValue(1.05);
  const cardOpacity = createAnimatedValue(0);
  const closing = signal(false);
  // "choose" — the two type rows; "ai" — the three wire formats.
  const view = signal<"choose" | "ai">("choose");
  /* Drill-in navigation animates with XAML's SlideNavigationTransitionInfo —
     the exact transition PowerToys drives (ShellPage.xaml.cs,
     LaunchPage.xaml.cs), decoded from muxc ThemeTransitions.cpp
     SlideNavigationTransitionInfo::CreateStoryboards. It is a RELAY, not a
     crossfade, and the pages never share the screen:

       outgoing  translateX 0 → ∓150 over 150ms on the accelerate spline
                 (0.7,0)-(1.0,0.5), then it is simply GONE — its opacity is
                 a discrete snap at 150ms, there is no fade-out at all
       incoming  holds invisible at ±200 for those same 150ms, snaps to
                 full opacity the instant the outgoing vanishes, and only
                 THEN slides home over 300ms on the decelerate spline
                 (0.1,0.9)(0.2,1.0) — the dialog card never shows two pages

     "FromRight" forward: the fresh page enters from the right while the
     old one exits left; going back mirrors every sign. Hit-testing is not
     removed on the animating pages the way XAML does — the outgoing page
     is moving and gone within 150ms, so a pointer race cannot land. */
  const inTx = createAnimatedValue(0);
  const inOp = createAnimatedValue(1);
  const outTx = createAnimatedValue(0);
  const exiting = signal<"choose" | "ai" | null>(null);
  // The engagement-gap guard: a keyframe animation can only begin on an
  // engine tick, so the composite the view switch lands in still carries
  // the pre-animation resting values — the incoming page flashing opaque
  // over the outgoing for exactly one frame. The base style therefore
  // mirrors the animation's frame-one state while a navigation is in
  // flight (invisible, parked at the entrance offset); once the relay
  // pause is over the guard lifts back to the resting values, which the
  // animation is already driving past.
  const inFlight = signal(false);
  const inStartSig = signal(0);
  const navigate = (next: "choose" | "ai") => {
    if (next === view() || exiting() != null) return;
    const forward = next === "ai";
    const outEnd = forward ? -150 : 150;
    const inStart = forward ? 200 : -200;
    // Keyframe animations engage one composite after they are started —
    // the same composite the view switch lands in when everything is
    // queued in this one synchronous tick, animations FIRST. Their
    // offset-0 keyframes are the true start state, so the incoming page
    // composites invisible-and-offset on its very first frame and the
    // outgoing page never overlaps it. (Verified against DRILLPROBE
    // wall-clock samples plus frame-by-frame recordings: the opacity
    // binding itself animates faithfully — a 2000ms test ramp showed the
    // exact linear fade — but anything composited before engagement
    // shows the resting values.)
    outTx.keyframes(
      [
        { offset: 0, value: 0, easing: Easing.bezier(0.7, 0.0, 1.0, 0.5) },
        { offset: 1, value: outEnd },
      ],
      { duration: 150 },
    );
    inTx.keyframes(
      [
        { offset: 0, value: inStart },
        { offset: 150 / 450, value: inStart, easing: Easing.bezier(0.1, 0.9, 0.2, 1.0) },
        { offset: 1, value: 0 },
      ],
      { duration: 450 },
    );
    // The discrete opacity snap: invisible through the relay pause, then
    // fully present the frame the outgoing page dies. The snap keyframe
    // must land AT the 150ms point itself — keyframes interpolate
    // linearly between neighbors, so "0 at 149ms, 1 at 450ms" is a slow
    // 300ms fade-in, not XAML's discrete jump.
    inOp.keyframes(
      [
        { offset: 0, value: 0 },
        { offset: 149 / 450, value: 0 },
        { offset: 153 / 450, value: 1 },
        { offset: 1, value: 1 },
      ],
      { duration: 450, easing: "linear" },
    );
    exiting.set(view());
    view.set(next);
    inStartSig.set(inStart);
    inFlight.set(true);
    setTimeout(() => exiting.set(null), 165);
    // The guard must cover ONLY the engagement gap (a frame or two): lift
    // it well inside the 150ms relay pause, where the animation values
    // still equal the guard values — the handoff is seamless, and the
    // 150ms opacity snap is the animation's own doing, unshadowed.
    setTimeout(() => inFlight.set(false), 40);
  };
  const installError = signal("");
  const pendingPlugin = signal("");
  const installing = signal(false);
  const ai = CHANNEL_CATALOG.filter((entry) => entry.type === "ai");
  effect(() => {
    // XAML DialogShowing: scale 1.05→1.0 over 500ms on KeySpline
    // (0.1,0.9)(0.2,1.0); opacity 0→1 linearly over the first 167ms.
    cardScale.keyframes([1.05, 1], { duration: 500, easing: Easing.bezier(0.1, 0.9, 0.2, 1.0) });
    cardOpacity.keyframes([0, 1], { duration: 167, easing: "linear" });
  });
  effect(() => {
    const remove = keymap.bind("escape", () => closeDialog(), { when: "always" });
    return remove;
  });
  const closeDialog = () => {
    if (closing()) return;
    closing.set(true);
    // XAML DialogHidden: opacity snaps out linearly over 83ms while the
    // scale would drift to 1.05 over 500ms — so fast the scale-out never
    // reads. The unmount rides the 83ms fade.
    cardScale.keyframes([1, 1.05], { duration: 500, easing: Easing.bezier(0.1, 0.9, 0.2, 1.0) });
    cardOpacity.keyframes([1, 0], { duration: 83, easing: "linear" });
    setTimeout(() => {
      addChannelOpen.set(false);
      view.set("choose");
      installError.set("");
    }, 100);
  };
  const installPlugin = async () => {
    if (installing()) return;
    installError.set("");
    installing.set(true);
    try {
      const source = pendingPlugin() || await pickPluginSource();
      if (source == null) return; // cancelled — nothing to report
      if (!pendingPlugin()) {
        const info = await inspectPlugin(source);
        if (!info.ok) throw new Error(info.error);
        pendingPlugin.set(source);
        installError.set("请求地址 " + info.manifest.recipe.url + "。插件可改写请求并读取原文。仅安装可信插件，安装后手动启用。");
        return;
      }
      pendingPlugin.set("");
      const result = await installPluginSource(source);
      if (result.ok) {
        closeDialog();
      } else {
        installError.set(result.error ?? "安装失败");
      }
    } catch (e) { installError.set(String(e)); } finally {
      installing.set(false);
    }
  };
  /** A drill-in row of the type picker: an icon tile, a two-line label and
   * the forward chevron — the NavigationView drill row XAML's Settings
   * pages use for "pick a category" surfaces. Rows rest transparent over
   * the card fill with a hairline between them, hover as a whole card. */
  const typeRow = (iconName: string, label: string, caption: string, action: () => void, busy: () => boolean) => (
    <View
      role="button"
      accessibilityLabel={label}
      onPress={() => action()}
      class="flex-row items-center"
      style={{
        minHeight: 68,
        paddingHorizontal: 16,
        borderRadius: radii.control,
      }}
      hoverStyle={{ backgroundColor: colors.subtleFillSecondary }}
      activeStyle={{ backgroundColor: colors.subtleFillTertiary }}
    >
      {/* The icon tile: card-fill circle, the Fluent affordance PowerToys'
          module rows use to anchor the eye before the label. */}
      <View
        class="items-center justify-center"
        style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.cardFill, borderWidth: 1, borderColor: colors.cardStroke }}
      >
        <IconImage name={iconName} size={20} color={accentColors().defaultFill} />
      </View>
      <View style={{ marginLeft: 14, flexShrink: 1, flexGrow: 1 }}>
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 14, fontWeight: "600", color: colors.textPrimary, lineHeight: 20 }}>{label}</Text>
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary, lineHeight: 16, marginTop: 2 }}>{busy() ? "正在安装…" : caption}</Text>
      </View>
      <IconImage name="chevron-right" size={12} color={colors.textTertiary} />
    </View>
  );
  /** The type-picker page: title header plus the two drill rows. Rendered
   * as a function (not a component) so both the live page and the exiting
   * overlay can stamp it inside one dialog instance. */
  const choosePage = () => (
    <View>
      <View style={{ paddingHorizontal: 24, paddingTop: 20 }}>
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 20, fontWeight: "600", color: colors.textPrimary }}>添加渠道</Text>
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary, marginTop: 4 }}>传统翻译渠道已内置，这里添加 AI 渠道或安装插件</Text>
      </View>
      <View style={{ marginTop: 12, paddingHorizontal: 8 }}>
        {typeRow("zap", "AI 渠道", "配置接口、密钥与模型", () => navigate("ai"), () => false)}
        <View style={{ height: 1, marginHorizontal: 16, backgroundColor: colors.dividerStroke }} />
        {typeRow("puzzle", pendingPlugin() ? "确认安装" : "安装插件", ".ygtplugin.js 插件包", () => void installPlugin(), installing)}
        {installError() ? (
          /* A failure is not whispered in red text: XAML's InfoBar is
             a bordered severity surface — the error background tint,
             the severity glyph, the message — so it reads as state,
             not as a stray caption. */
          <View
            class="flex-row items-center"
            style={{
              marginTop: 6,
              marginBottom: 4,
              marginHorizontal: 12,
              paddingHorizontal: 12,
              paddingVertical: 10,
              borderRadius: radii.control,
              backgroundColor: "rgba(68,35,38,0.75)",
              borderWidth: 1,
              borderColor: "rgba(255,153,164,0.25)",
              gap: 8,
            }}
          >
            <IconImage name="warning" size={14} color={colors.systemError} />
            <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.systemError, flexShrink: 1, lineHeight: 16 }}>{installError()}</Text>
          </View>
        ) : null}
        <View style={{ height: 8 }} />
      </View>
    </View>
  );
  /** The wire-format page: the back affordance leads the title, the
   * breadcrumb header XAML settings pages render instead of a footer
   * button — the way back belongs beside the thing it leaves, not
   * opposite the cancel. */
  const aiPage = () => (
    <View>
      <View class="flex-row items-center" style={{ paddingLeft: 14, paddingRight: 24, paddingTop: 14 }}>
        <View
          role="button"
          accessibilityLabel="返回"
          onPress={() => navigate("choose")}
          class="items-center justify-center"
          style={{ width: 34, height: 34, borderRadius: radii.control }}
          hoverStyle={{ backgroundColor: colors.subtleFillSecondary }}
          activeStyle={{ backgroundColor: colors.subtleFillTertiary }}
        >
          <IconImage name="arrow-back" size={17} color={colors.textPrimary} />
        </View>
        <View style={{ marginLeft: 8 }}>
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 18, fontWeight: "600", color: colors.textPrimary, lineHeight: 24 }}>AI 渠道</Text>
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textSecondary, marginTop: 1, lineHeight: 16 }}>选择接口的协议格式</Text>
        </View>
      </View>
      <View style={{ marginTop: 12, paddingHorizontal: 8 }}>
        {ai.map((entry, index) => (
          <View>
            {index > 0 ? <View style={{ height: 1, marginHorizontal: 16, backgroundColor: colors.dividerStroke }} /> : null}
            <ChannelKindRow kind={entry.kind} onPick={() => pickChannelKind(entry.kind)} />
          </View>
        ))}
        <View style={{ height: 8 }} />
      </View>
    </View>
  );
  return (
    <View
      class="flex-1 items-center justify-center"
      style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
      onPress={() => closeDialog()}
    >
      {/* The smoke layer fades with the card's own opacity channel —
          XAML fades them together inside the LayoutRoot. */}
      <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "#000000", opacity: cardOpacity.interpolate({ inputRange: [0, 1], outputRange: [0, 0.3] }) }} />
      <View
        role="dialog"
        accessibilityLabel="添加渠道"
        onPress={() => {
          // Swallow: the scrim press closes, the card's own presses must not.
        }}
        style={[
          {
            width: 420,
            maxHeight: 560,
            borderRadius: radii.overlay,
            backgroundColor: colors.solidQuarternary,
            borderWidth: 1,
            borderColor: colors.cardStroke,
            boxShadow: [{ x: 0, y: 16, blur: 48, color: "rgba(0,0,0,0.45)" }],
            opacity: cardOpacity,
            transform: [{ scaleX: cardScale }, { scaleY: cardScale }],
          },
        ]}
      >
        {/* Each page — header included — is one sliding surface, the way a
            XAML frame navigates whole pages. The outgoing page rides out
            on an absolutely-positioned overlay so the card never measures
            it for height; the clip container hides whatever overhangs the
            card edge mid-slide. */}
        <View style={{ position: "relative", overflow: "hidden", flexShrink: 1, borderTopLeftRadius: radii.overlay, borderTopRightRadius: radii.overlay }}>
          <View
            style={{
              opacity: inFlight() ? 0 : inOp,
              transform: [{ translateX: inFlight() ? inStartSig() : inTx }],
            }}
          >
            {view() === "choose" ? choosePage() : aiPage()}
          </View>
          {exiting() ? (
            <View style={{ position: "absolute", top: 0, left: 0, right: 0, transform: [{ translateX: outTx }] }}>
              {exiting() === "choose" ? choosePage() : aiPage()}
            </View>
          ) : null}
        </View>
        <View class="flex-row items-center" style={{ paddingHorizontal: 24, paddingVertical: 14, borderTopWidth: 1, borderTopColor: colors.dividerStroke, justifyContent: "flex-end" }}>
          <FluentButton label="取消" accessibilityLabel="取消" onPress={() => closeDialog()} />
        </View>
      </View>
    </View>
  );
}
