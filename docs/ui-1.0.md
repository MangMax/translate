# 翻译 1.0 界面实现笔记

下文保留旧版调试记录和测量条件，供回归时参考。1.1 的模块路径、主题和布局已有调整，旧数据不能当作新版实测值。

## UI 设计（WinUI 3 复刻）

界面按 WinUI 3 / Fluent Design 逐像素复刻——所有数值对照 `microsoft-ui-xaml` 官方主题资源
（`Common_themeresources_any.xaml` 及各控件模板）与真实 Windows 11 设置应用的屏幕实测双重核验，
而不是"看起来像"的近似：

- **材质**：主窗口用 NSH `backdrop` 的系统 Mica；浮层表面为 #2C2C2C + 1px FlyoutStroke（黑 0.2）
  hairline + OverlayCornerRadius 8px + 双层投影。亚克力采样混合无法在 NSH 浮层内复刻（无背景采样能力），
  如实用纯色近似而非伪造
- **控件**（全部精确到 XAML 数值）：
  - Button：32px 高、padding 8,4,8,5、4px 圆角、1px 描边；描边用 ControlElevationBorderBrush 的
    上下渐变（顶部 0.094 亮边 → 底部 0.071），按压时压平为统一描边，accent 变体上下分别是
    onAccent 亮边/黑边；hover/pressed 走 ControlFill 0.059/0.082/0.031 梯度
  - ToggleSwitch：40×20 轨道；关态为 ControlAltFill（黑 0.098）+ ControlStrongStroke 白环，
    开态为强调色填充；手柄静止 12px（实测回归值）、悬停膨胀到 14、按压拉伸为 17px 宽药丸并贴向近端，
    手柄颜色开态纯黑/关态 textSecondary 白灰，83ms（ControlFasterAnimationDuration）快出慢入曲线；
    开/关文字标签在轨道左侧，与 Windows 11 设置一致
  - TextBox：padding 10,5,6,6、静息态底边为 ControlStrongStroke 1px 强调线、聚焦态填充加深至
    inputActive（30,30,30,0.702）+ 2px 强调色底线，占位文字 textSecondary
  - 下拉选择器：基于无头 Select 完全按 ComboBox/MenuFlyout 重绘。弹层 padding 0,2,0,2、
    8px 圆角、黑色 hairline、主题投影；弹层背景 #2C2C2C（无 acrylic 可用，实测纯色命中像素）。
    选择器弹层为 item-aligned（cover）模式——实测 Windows 11 设置电源页 ComboBox：选中行正中精确
    覆盖触发器，列表向上下延伸，与 macOS 弹出按钮一致（NSH 的 cover 属性即为此行为）；动作菜单
    （快捷键预设）则为 MenuFlyout 语义，在触发器下方展开。行规格按组件区分：ComboBox 行 padding
    11,5,11,7、圆角 3、选中行带 3×16px 半径 1.5 的强调色 pill（pill 叠在 padding 区、紧贴项左缘，
    文本不缩进——修复过一度错误添加的 16px 文本缩进）；MenuFlyout 行 padding 11,8,11,9、圆角 4、
    无 pill。行 margin 均 4,2；悬停与选中同为 SubtleFillColorSecondary（0.059）、按压落
    tertiary（0.039）。行距实测 37px（对实物 Windows 11 弹层做行投影测量得出）：XAML 里
    ContentPresenter 未设行高，37 = margin 4 + padding 12 + Segoe UI 14px 在 XAML 的 21px 行盒；
    Skia 的默认行盒只有 ~16px，故行内容高度用 minHeight 21 在布局层钉住，逐像素复现
  - SettingsExpander：头部卡片 8px 圆角独立成行（实测行高约 64px）、左 padding 16、chevron 为裸
    12px 字形（实物验证：无芯片背景，XAML 模板的 32px 芯片在 Windows 11 设置中并不存在）；展开内容
    区为 CardFillSecondary + 顶部 hairline
  - ProgressBar：不定态 3px 轨道（ControlStrongStroke）+ 三颗强调色药丸错峰横扫
- **动效**（XAML 精确值）：颜色过渡 167ms（ControlFastAnimationDuration）、快速动画 83ms、
  标准 250ms，缓动 fast-out-slow-in = cubic-bezier(0,0,0,1)；WinUI 3 没有按压缩放、没有 Reveal
  聚光灯（已在 Fluent 2 移除），这些早期误加的效果已全部删除；导航选中 pill 在条目间弹簧滑动、
  结果卡片 170-220ms 淡入上浮、Expander chevron 167ms 旋转
- **设置布局**：以 PowerToys Settings（WinUI 3 开源标杆实现）为主要参照，实物逐像素测量 +
  其 XAML 源码精确值——**每行一张独立卡片**（8px 圆角、2px 间距 = SettingsCardSpacing 实测、
  CardFill 0.051 over 黑色 hairline 描边）；行结构为 20px 图标 + 4px 间距 + 标题/说明双行文本，
  左侧 padding 16、行高约 67px；行内控件 minWidth 240（SettingActionControlMinWidth）；组标题
  BodyStrong 在上一组下方 26-32px、卡片上方 8px；SettingsExpander 展开区为 CardFillSecondary +
  行间 DividerStrokeColor hairline；导航项 36px 高、垂直 stride 40、40px 图标盒、选中 pill 3×16
  紧贴项左缘、选中态 rest=secondary / hover 反转为 tertiary（变暗）；内容层 layerFill + 8px
  左上圆角 + CardStroke hairline；页面标题 28px SemiBold
- **强调色**：从注册表 `AccentPalette` 按 RGBA 字节序实时读取（Rust 扩展 `Sys.accentColors()`），
  暗色映射 Light2=填充（hover 90% 不透明、pressed 80%）/ Light3=文字 / onAccent 文字纯黑，
  跟随用户系统主题色
- **排版**：Segoe UI Variable Text 字体栈；正文 14px、说明文字 12px textSecondary、
  设置组标签 14px SemiBold
- **状态**：所有悬停/按下/焦点视觉走 NSH 原生 state style（`hoverStyle`/`activeStyle`/
  `focusVisibleStyle`）或信号驱动的 167ms 颜色过渡，无逐帧 JS；键盘焦点为 2px FocusStrokeColorOuter
  白框（FocusVisualMargin -3）
- **截图框选**：压暗层在选区内镂空（截图工具式 cutout），选区外 0.35 黑幕，1.5px 强调色描边
- **标题栏**：caption 按钮由宿主原生绘制，悬停/红色关闭按钮/DWM 圆角与系统完全一致（release 验证）

关键设计：

- **划词不污染剪贴板**：复制前快照剪贴板，读取后恢复（pot 同款做法）
- **截图先于覆盖层**：按下快捷键先截屏再打开全屏选框窗，否则框选层会进入截图；覆盖层用 `fullScreen` 模式精确覆盖目标显示器（普通窗口会被任务栏工作区压缩高度，导致画面错位），截图以 `objectFit: fill` 无缩放映射，框选坐标按截图像素/窗口点双轴换算回图像像素，多显示器与混合 DPI 下均对齐
- **小图放大**：窄于 1400px 的裁剪区域放大至多 3 倍再 OCR，提升小字识别率
- **单引擎多窗口**：所有窗口共享 signal，弹窗/主窗口/设置无需 IPC
- **托盘驻留**：`Application.setQuitMode("explicit")` + 单实例；关闭主窗口是真正销毁窗口而非隐藏，托盘菜单与全局快捷键继续可用

## 内存占用

实测 release 版（Windows 11）：主窗口打开约 **94 MB 工作集 / 52 MB 私有**；关闭主窗口驻留托盘后基本持平（±5 MB 内波动）。窗口开关对内存影响很小，说明占用主体是 NSH 运行时基线（QuickJS 引擎 + GPUI/DirectX 合成器 + 字体缓存），应用侧已做的优化：release 构建 thin LTO + strip、无窗口时彻底销毁而非隐藏、截图 PNG 随用随弃。

与 pot-desktop（Tauri）约 30 MB 的差距是架构性的：Tauri 共享系统 WebView2，窗口关闭后渲染内存随之释放；NSH 自带 GPU 渲染器，基线更高。这是选型的固有代价，换取的是真正一致的跨平台原生渲染与单文件分发。
