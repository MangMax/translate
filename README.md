<p align="center">
  <img src="assets/readme/hero.svg" alt="翻译 — 原生 Windows 11 桌面翻译与截图识别工具" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/MangMax/translate/releases/latest">下载便携版</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#核心能力">核心能力</a> ·
  <a href="#隐私与离线">隐私与离线</a> ·
  <a href="docs/plugins.md">插件说明</a> ·
  <a href="LICENSE">MIT License</a>
</p>

<p align="center">
  <img src="assets/readme/showcase-translate.png" alt="翻译主窗口暗色与浅色主题并行翻译效果" width="100%" />
</p>

## 快速开始

1. 从 [Releases](https://github.com/MangMax/translate/releases/latest) 下载便携包 `translate-<版本号>-windows-x86_64.zip`。
2. 完整解压，保留同级 `nsh` 与 `ocr` 目录后直接运行 `翻译.exe`；后续版本可在托盘菜单或 **设置 → 通用 → 关于与更新** 中一键签名校验并自动更新。
3. 默认启用 **Google 翻译** 与 **MyMemory** 并行对照，开箱即用。

### 常用快捷键

| 功能 | 默认操作 | 说明 |
| --- | --- | --- |
| 划词翻译 | `Ctrl+Alt+C` | 选中文字后在光标附近弹出翻译窗 |
| 输入翻译 | `Ctrl+Alt+A` | 唤起居中翻译窗，支持直接粘贴文本或图片 |
| 截图翻译 | `Ctrl+Alt+S` | 框选屏幕区域后识别并翻译，`Esc` 取消 |
| 截图取词 | 托盘菜单 | 仅用本机 OCR 识别并复制，可在设置中绑定快捷键 |
| 复制译文 | `Ctrl+Enter` / `Ctrl+1..9` | 复制首选译文或按卡片顺序复制 |
| 替换选区 | `Ctrl+Shift+Enter` ×2 | 划词后 3.5 秒内确认替换（支持可校验的 Edit / RichEdit 控件） |

## 核心能力

### 多渠道并行与 AI 扩展

支持 **Google、MyMemory、DeepL、百度翻译、LibreTranslate** 等传统渠道，以及 **OpenAI 兼容、Anthropic、Gemini** 协议的自定义 AI 模型与外部 `.plugin.js` 插件。可在设置页拖拽调整渠道优先级，并自由切换 **并行翻译 / 顺序回退 / 按需加载** 三种调度方式。

<p align="center">
  <img src="assets/readme/settings-channels.png" alt="翻译设置窗口中的渠道优先级与多渠道管理" width="100%" />
</p>

- **AI 写作与阅读动作**：除普通翻译外，支持润色、解释、词典、总结、技术翻译与自定义提示词（支持 `{targetName}` / `{target}` 占位符）。
- **术语表**：支持按行配置 `原文=译文` 或保留原词，可导入/导出 UTF-8 TXT / TSV，请求 AI 时自动附加匹配术语。
- **能力探测**：展开 AI 渠道自动获取模型列表并标注输入/输出模态，独立指定文本翻译、视觉识别、AI 音标与语音合成模型。

### 逐句对照、朗读与音标

- **双向逐句对照**：鼠标悬停任意译句即可高亮对应原句，悬停原文也会同步高亮各渠道译句。
- **按需朗读与音标**：支持 Windows 本地语音、Google 在线语音及 AI PCM 语音合成；点击原文旁「音标」可原位生成国际音标。
- **翻译历史（默认关闭）**：开启后最多保留 500 条记录，收藏优先保留，支持搜索、筛选与离线回看。

### 离线 OCR 与图片翻译

- **开箱离线识别**：便携包内置 **PP-OCRv6 Tiny**（约 6.3 MB）独立 CPU 推理进程，空闲约 90 秒自动退出释放内存，也可切换系统 Windows OCR。
- **按需升级高精度模型**：可在 **设置 → 通用 → 截图识别** 按需下载 **PP-OCRv6 Small**（31.2 MB，带 SHA-256 校验，缓存跨版本复用）。
- **图片与视觉 AI**：输入框支持直接粘贴或拖入 12 MB 以内的 PNG / JPEG / BMP；也可选配支持视觉的 AI 模型进行截图/整图翻译。

## 隐私与离线

- **无痕模式**：停用新历史记录、译文缓存与联网图标，强制使用系统本地语音。
- **纯本地模式**：仅允许回环地址（如 `http://127.0.0.1:11434/v1`）上的本机 AI 与 LibreTranslate，禁用插件翻译与网络图标。
- **本机凭据保护**：渠道密钥与历史记录均使用当前 Windows 用户的 **DPAPI** 加密存储。

<details>
<summary>划词、剪贴板恢复与术语表格式细节</summary>

- **安全划词与剪贴板保护**：普通窗口优先通过辅助功能接口读取选区；Chromium / Electron 窗口优先通过 `Ctrl+Insert` 读取并在内存中暂存可恢复的剪贴板数据（上限 64 MiB，自动识别独立终端避免误发按键）。
- **术语表格式**：每行一条，支持 `=` 或制表符分隔，单独写原词表示保持原样，单文件上限 256 KB，每次最多附加 100 个匹配项：

```text
Middleware=中间件
Dependency Injection=依赖注入
Native Shell
```

- **插件安装**：安装第三方 `.plugin.js` 插件前会弹出权限确认，编写方式见 [插件说明](docs/plugins.md)。

</details>

## 从源码构建

需要 **Windows 10/11**、**NSH 0.11** 与 **Rust MSVC 工具链**：

```powershell
nsh check
nsh test
./tools/Package-Windows.ps1
```

更多参考：[插件说明](docs/plugins.md) · [设计规范](DESIGN.md) · [验证记录](docs/verification.md)

## License

基于 [MIT License](LICENSE) 开源。
