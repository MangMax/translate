<p align="center">
  <img src="assets/readme/hero.svg" alt="翻译 — Windows 11 与 macOS 双平台原生桌面翻译与截图识别工具" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/MangMax/translate/releases/latest">下载发布版</a> ·
  <a href="#双平台原生体验">双平台原生体验</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#核心能力">核心能力</a> ·
  <a href="#隐私与离线">隐私与离线</a> ·
  <a href="docs/plugins.md">插件说明</a> ·
  <a href="LICENSE">MIT License</a>
</p>

<p align="center">
  <img src="assets/readme/showcase-translate.png" alt="Windows 11 WinUI 3 主窗口暗色与浅色主题并行翻译效果" width="100%" />
</p>

## 双平台原生体验

同一套核心代码在两个系统上各自呈现纯正的原生视觉与交互规范，不做跨平台拼接：

| 维度 | Windows 10 / 11 | macOS (Apple Silicon) |
| --- | --- | --- |
| 窗口材质与视觉语言 | **WinUI 3 / Fluent 2**（Mica 云母材质、Fluent 动效） | **Liquid Glass 液态玻璃**（macOS 26+ 原生 `NSGlassEffectView`，macOS 15 自动回退 `NSVisualEffectView`） |
| 图标体系 | **Fluent System Icons** | 运行时 AppKit 原生 **SF Symbols**（@2x Retina，仓库零 Apple 版权资产） |
| 设置与折叠交互 | WinUI `NavigationView` + `SettingsExpander` | 系统设置式悬浮玻璃侧栏 + `Form(.grouped)` 分组列表 + 渠道二级详情页 + 主窗原生 `DisclosureGroup` |
| 截图与离线 OCR | 全屏冻结遮罩 + 内置 **PP-OCRv6** / Windows OCR | 系统原生交互截图（`screencapture -i`）+ 进程内 **Apple Vision OCR**（~45 ms） |
| 系统语音与凭据保护 | Windows 系统语音 + **DPAPI** 本机加密 | macOS 系统语音（`say`）+ **Login Keychain** + HMAC-SHA256 |

<p align="center">
  <img src="assets/readme/macos-translate.png" alt="macOS Liquid Glass 主窗口与原生 DisclosureGroup 并行翻译效果" width="48%" />
  &nbsp;
  <img src="assets/readme/macos-settings.png" alt="macOS 系统设置风格悬浮液态玻璃侧栏与合并分组渠道列表" width="48%" />
</p>

## 快速开始

### Windows

1. 从 [Releases](https://github.com/MangMax/translate/releases/latest) 下载便携包 `translate-<版本号>-windows-x86_64.zip`。
2. 完整解压，保留同级 `nsh` 与 `ocr` 目录后直接运行 `翻译.exe`；后续版本可在托盘菜单或 **设置 → 通用 → 关于与更新** 中一键签名校验并自动更新。
3. 默认启用 **Google 翻译** 与 **MyMemory** 并行对照，开箱即用。

### macOS（Apple Silicon）

1. 可从源码打包（见 [从源码构建](#从源码构建)）生成 `翻译.app` 并拖入 `/Applications`，或下载对应 macOS 归档包解压使用。
2. 启动后常驻顶部菜单栏（黑白模板图标，自动适配浅色/深色菜单栏），点击图标或使用快捷键唤起。
3. **首次权限授权**：
   - 划词翻译需在 **系统设置 → 隐私与安全性 → 辅助功能** 中允许「翻译」；
   - 截图翻译 / 截图取词需在 **系统设置 → 隐私与安全性 → 录屏与系统录音** 中允许「翻译」（勾选后按提示重启一次应用生效）。

### 常用快捷键

| 功能 | Windows 默认 | macOS 默认 | 说明 |
| --- | --- | --- | --- |
| 划词翻译 | `Ctrl+Alt+C` | `⌃⌥C` | 选中文字后在光标附近弹出翻译窗 |
| 输入翻译 | `Ctrl+Alt+A` | `⌃⌥A` | 唤起居中翻译窗，支持直接粘贴文本或图片 |
| 截图翻译 | `Ctrl+Alt+S` | `⌃⌥S` | 框选屏幕区域后识别并翻译，`Esc` 取消（macOS 支持按空格抓单窗口） |
| 截图取词 | 托盘菜单 | 菜单栏菜单 | 仅用本机 OCR 识别并复制，可在设置中绑定快捷键 |
| 复制译文 | `Ctrl+Enter` / `Ctrl+1..9` | `⌃↩` / `⌃1..9` | 复制首选译文或按卡片顺序复制 |
| 替换选区 | `Ctrl+Shift+Enter` ×2 | — | Windows 划词后 3.5 秒内确认替换（支持可校验的 Edit / RichEdit 控件） |

## 核心能力

### 多渠道并行与 AI 扩展

支持 **Google、MyMemory、DeepL、百度翻译、LibreTranslate** 等传统渠道，以及 **OpenAI 兼容、Anthropic、Gemini** 协议的自定义 AI 模型与外部 `.plugin.js` 插件。可在设置页拖拽调整渠道优先级，并自由切换 **并行翻译 / 顺序回退 / 按需加载** 三种调度方式。

<p align="center">
  <img src="assets/readme/settings-channels.png" alt="Windows 翻译设置窗口中的渠道优先级与多渠道管理" width="100%" />
</p>

- **AI 写作与阅读动作**：除普通翻译外，支持润色、解释、词典、总结、技术翻译与自定义提示词（支持 `{targetName}` / `{target}` 占位符）。
- **模型思考程度读取**：自动解析支持推理档位的模型（如 OpenAI / Anthropic / Gemini 思考级别），默认选用最低档以保证翻译响应速度，可在渠道参数中自由切换。
- **术语表**：支持按行配置 `原文=译文` 或保留原词，可导入/导出 UTF-8 TXT / TSV，请求 AI 时自动附加匹配术语。
- **能力探测**：获取模型列表并自动标注输入/输出模态，独立指定文本翻译、视觉识别、AI 音标与语音合成模型。

### 逐句对照、朗读与音标

- **双向逐句对照**：鼠标悬停任意译句即可高亮对应原句，悬停原文也会同步高亮各渠道译句。
- **按需朗读与音标**：支持 Windows / macOS 本机系统语音、Google 在线语音及 AI PCM 语音合成；点击原文旁「音标」可原位生成国际音标。
- **翻译历史（默认关闭）**：开启后最多保留 500 条记录，收藏优先保留，支持搜索、筛选与离线回看。

### 离线 OCR 与图片翻译

- **Windows**：便携包内置 **PP-OCRv6 Tiny**（约 6.3 MB）独立 CPU 推理进程，空闲约 90 秒自动退出释放内存，也可在 **设置 → 通用 → 截图识别** 按需下载 **PP-OCRv6 Small**（31.2 MB，带 SHA-256 校验，缓存跨版本复用）或切换系统 Windows OCR。
- **macOS**：直接通过进程内 Objective-C FFI 调用系统原生 **Apple Vision**（`VNRecognizeTextRequest`，热态约 45 ms，无需额外模型包或 Xcode CLT），支持中、英、日、韩及多语种离线精准识别，并搭配系统原生 `screencapture -i` 交互框选与空格抓窗。
- **图片与视觉 AI**：输入框支持直接粘贴或拖入 12 MB 以内的 PNG / JPEG / BMP；也可选配支持视觉的 AI 模型进行截图/整图翻译。

### 应用内签名自动更新

- 内置基于 NSH Updater 的 **Ed25519 签名校验自动更新**，启动后按设置静默检查 GitHub Releases（无痕模式与纯本地模式下自动停用），支持应用内下载进度显示、取消下载、跳过版本以及立即重启或退出时安装。

## 隐私与离线

- **无痕模式**：停用新历史记录、译文缓存、联网图标与自动检查更新，强制使用系统本地语音。
- **纯本地模式**：仅允许回环地址（如 `http://127.0.0.1:11434/v1`）上的本机 AI 与 LibreTranslate，禁用插件翻译、网络图标与在线更新检查。
- **本机凭据保护**：渠道密钥与历史记录在 Windows 上通过当前用户的 **DPAPI** 加密存储，在 macOS 上通过 **Login Keychain** 主密钥配合 **HMAC-SHA256** 校验保护。

<details>
<summary>划词、剪贴板恢复与术语表格式细节</summary>

- **安全划词与剪贴板保护**：Windows 优先通过 UIA 读取选区，Chromium / Electron 窗口优先通过 `Ctrl+Insert` 读取并暂存可恢复的剪贴板数据（上限 64 MiB，自动识别独立终端避免误发按键）；macOS 优先通过 `AXUIElement` 读取选区，回退时模拟 `⌘C` 并恢复剪贴板。
- **术语表格式**：每行一条，支持 `=` 或制表符分隔，单独写原词表示保持原样，单文件上限 256 KB，每次最多附加 100 个匹配项：

```text
Middleware=中间件
Dependency Injection=依赖注入
Native Shell
```

- **插件安装**：安装第三方 `.plugin.js` 插件前会弹出权限确认，编写方式见 [插件说明](docs/plugins.md)。

</details>

## 从源码构建

需要 **NSH 0.11** 与 **Rust 工具链**：

### Windows（Windows 10/11 + Rust MSVC）

```powershell
nsh check
nsh test
./tools/Package-Windows.ps1
```

### macOS（Apple Silicon + Xcode Command Line Tools + Rust）

```bash
nsh check
nsh test
bash ./tools/package-macos.sh
```

更多参考：[插件说明](docs/plugins.md) · [设计规范](DESIGN.md) · [验证记录](docs/verification.md)

## License

基于 [MIT License](LICENSE) 开源。
