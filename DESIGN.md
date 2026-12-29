# 翻译设计规范

更新：2026-12-28

## 方向
以 Windows 11 系统设置与 Microsoft PowerToys 设置页（WinUI 3 / Fluent 2）为视觉与交互参照，通过 NSH Direct2D 原生渲染双主题界面，在桌面翻译浮窗与多页设置窗中保持一致的 WinUI 3 层级、触达与反馈（用户确认）。

## 品牌资产（不动）
- 应用图标 `icon.png`、托盘矢量图标 `src/trayIcon.ts` 与产品名「翻译」保持不变（用户确认）。
- 强调色实时读取用户 Windows 注册表主题色板（`Sys.accentColors()`），通过 `src/ui/fluent.ts` 的 `accentColors()` 映射暗色与浅色语义，不写死品牌色（用户确认）。
- 字体栈固定为 `src/ui/fluent.ts` 导出的 `FLUENT_FONT`（Segoe UI Variable Text → Segoe UI → Microsoft YaHei UI），不引入额外 Web 字体（Agent 推断）。

## 语义角色
全部双主题令牌定义在 `src/ui/fluent.ts`，动效与控件尺度定义在 `src/ui/controls/Buttons.tsx`，新代码只引用角色名，不在业务组件里手写色值。
- 窗口与层级表面：`App.tsx` 主窗与设置窗使用系统 Mica（`backdrop="window"`）；输入带用 `colors.layerOnAcrylic` 与底面轻微分层；独立卡片与设置行用 `colors.cardFill` + `colors.cardStroke`，折叠体用 `colors.cardFillSecondary` + `colors.expanderDivider`；浮层与下拉用 `colors.flyoutFill` + `colors.flyoutStroke`；模态 `ContentDialog` 主体用 `colors.solidQuarternary`、底部命令条用 `colors.solidBase`（Agent 推断）。
- 强调色与文本：`accentColors().defaultFill` 与 `accentColors().text` 只用于主操作按钮、当前导航/下拉选中指示条、开启态 `FluentToggle` 轨道、输入框聚焦底线及隐私/非默认动作状态标记；被动快捷键键帽与渠道字母徽标使用中性 `colors.controlFill`（Agent 推断）。文本按 `colors.textPrimary` / `colors.textSecondary` / `colors.textTertiary` / `colors.textDisabled` 四级分层，强调色表面文字固定用 `colors.textOnAccent`（Agent 推断）。
- 控件立体描边与状态：标准按钮与组合框使用 `colors.controlElevationTop` / `colors.controlElevationBottom` 还原暗色顶边受光与浅色底边投影；关闭态开关手柄用 `colors.toggleOffKnob`；提示、成功、警告、错误分别走 `colors.systemAttentionBackground` / `colors.systemSuccessBackground` / `colors.systemCautionBackground` / `colors.systemErrorBackground` 配对应语义前景色；危险按钮用 `colors.destructiveFill` 与 `colors.destructiveStroke`（Agent 推断）。
- 字体层级：设置页主标题 28px Bold（`700`），分组标题 `GroupLabel` 14px SemiBold（`600`），正文与控件 14px，说明/状态副文案 12px（Agent 推断）。
- 形状规则：按钮、输入框、设置卡片、导航胶囊与列表项统一用 `radii.control`（4px）；模态对话框、搜索建议浮层、下拉菜单与大号键帽用 `radii.overlay`（8px）（Agent 推断）。
- 动效规则：悬停与按压色变使用 `motionTokens.fasterDuration` / `motionTokens.colorDuration`（83ms）与 `motionTokens.colorEase`，开关滑动与展开用 `motionTokens.normalDuration`（250ms），卡片入场用 `motionTokens.enterDuration`（220ms）（Agent 推断）。

## 可用组件
- 图标与基础按钮：`src/ui/icons.ts` 提供统一 20×20 Fluent 线框图标，`src/ui/controls/Buttons.tsx` 提供 `IconImage`、`FluentButton`（支持 `accent` / `subtle` / `destructive` / `icon` / `small`）、`IconButton` 与 `fluentTooltip`（Agent 推断）。
- 表单与反馈控件：`src/ui/controls/Toggle.tsx` 提供带「开 / 关」动态标签的 `FluentToggle`；`src/ui/controls/Select.tsx` 与 `src/ui/DropdownWindow.tsx` 提供无裁剪悬浮 `WinUISelect` / `LanguagePicker`；`src/ui/common.tsx` 提供 `FluentCard`、`FluentTextBox`、`FluentInfoBar`、`FluentSpinner`、`FluentProgressBar`、`ExpanderChevron` 与 `Entrance`（Agent 推断）。
- 设置页结构组件：`src/ui/settings/Rows.tsx` 提供 `SettingsGroup`、`SettingsCardRow`、`ToggleCard`、`GroupLabel`、`LanguageMenu` 与 `SETTING_CONTROL_WIDTH`；单行标准卡片均带 20px 前置图标与双行说明，右侧组合框统一 216px 宽，展开区输入框统一左对齐并与行内控件等宽（Agent 推断）。

## 样板页面
- `src/ui/TranslateWindow.tsx`、`src/ui/TranslatePanel.tsx`、`src/ui/translate/ChannelCard.tsx`、`src/ui/translate/History.tsx`：桌面翻译主窗、空态主次操作、渠道译文卡片与历史记录页，已按本规范完成（Agent 推断）。
- `src/ui/SettingsContent.tsx`、`src/ui/settings/GeneralPage.tsx`、`src/ui/settings/ChannelsPage.tsx`、`src/ui/settings/ReadingPage.tsx`：48px 隐藏标题栏、响应式 `AutoSuggestBox` 搜索浮层、宽屏 260px / 窄屏 48px 自适应导航栏与三页设置卡片（Agent 推断）。
- `src/ui/settings/AddChannelDialog.tsx`、`src/ui/settings/HotkeyDialog.tsx`：WinUI 3 `ContentDialog` 模态框与 `solidBase` 底部命令条样板（Agent 推断）。

## 用户取舍
- 2026-12-28：操作流程优先顺手直观（空态提供「粘贴并翻译」与「截图翻译」入口，保留快捷键提示与历史快捷操作），整体布局与控件质感严格向原生 WinUI 3 靠拢（用户确认）。
- 2026-12-28：不改动底层翻译引擎与托盘驻留交互契约，UI 升级同时完整覆盖暗色与浅色两套主题（用户确认）。

## 不要做
- NSH 0.11+ 的 `tooltip` 属性禁止传入裸字符串，必须统一使用 `fluentTooltip(...)` 包装 `<Tooltip>`，否则不会渲染并输出运行时警告（Agent 推断）。
- 禁止为按钮或卡片添加按压缩放、Reveal 聚光灯或脱离 WinUI 3 语言的彩色渐变背景（Agent 推断）。
- 禁止在组件内写死单主题悬停/边框颜色（如暗色透明白），所有状态色必须取自 `colors.*` 以保证浅色主题对比度（Agent 推断）。
- 禁止把强调色大面积铺在被动信息徽标（如设置行内快捷键键帽、渠道默认字母头像）上，避免与主按钮和开启态开关抢夺焦点（Agent 推断）。
- 禁止用零散着色纯文本替代系统提示条；错误、警告、校验与环境提示统一使用 `FluentInfoBar`（Agent 推断）。
- 历史记录 `docs/ui-1.0.md` 仅作 1.0 归档参考，不再作为当前规范来源（Agent 推断）。
