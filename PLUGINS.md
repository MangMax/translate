# 译光翻译插件开发指南

译光的翻译渠道是插件。内置渠道随应用提供；`.ygtplugin.js` 插件包是你自己的渠道——一个 ES module 文件，声明式配方描述请求，可选钩子做数据变换。安装：设置 → 翻译渠道 → 添加渠道 → 安装插件。

## 安全模型

插件代码在 QuickJS 中运行，不能直接调用网络、文件系统和定时器。宿主会根据配方和钩子返回的请求执行 HTTP。钩子能够接触原文、渠道参数并改写目标地址。安装预览显示的是清单中的地址，不能保证运行时地址相同。

请核对插件来源、地址和代码再确认安装。插件不能占用内置渠道的标识。新渠道默认关闭，配置完成后手动启用。纯本地模式下禁用插件翻译。

## 插件契约

```js
export const manifest = {
  kind: "myplugin",        // 必填。小写字母/数字/中划线/下划线，全局唯一
  kindName: "我的翻译",     // 必填。显示名
  hint: "一句话描述",
  type: "web",             // "web"（免密钥）或 "keyed"（需配置）
  website: "https://example.com",  // 自动获取官网图标的来源
  worksKeyless: true,      // false 时所有 fields 填完才算就绪
  fields: [                // 配置项，在设置页展开面板渲染
    {
      key: "endpoint",
      label: "实例地址",
      placeholder: "https://…",
      default: "https://…",   // 安装时预填
      masked: false,          // true 用于密钥
    },
  ],
  recipe: {                // 必填。声明式请求配方
    method: "GET",         // GET/POST/PUT/DELETE，缺省 GET
    url: "{field.endpoint}/api/v1/{from}/{to}/{text:uri}",
    headers: { "Authorization": "Bearer {field.apiKey}" },   // 可选
    query: { "q": "{text}" },   // 可选，值自动 URL 编码
    bodyTemplate: {            // 可选，POST 等。对象递归插值后按 JSON 发送
      "text": "{text}",
    },
    extract: "data.result",    // 点路径提取译文；数字段进数组
    extractDetected: "data.lang",  // 可选，检测到的源语种
  },
};

// 可选钩子：变换请求。输入 {method, url, headers, body, text, from, to}
// 返回对象覆盖 method/url/headers/body 中的任意项。
export function transformRequest(input) {
  return { url: input.url.replace("/zh-Hans/", "/zh/") };
}

// 可选钩子：变换响应。输入 {status, body, raw, text, from, to}
// 返回字符串（即译文）或 {text, detected}；返回 {error} 报为渠道错误。
// 存在时优先于 recipe.extract。
export function transformResponse(input) {
  return { text: input.body.translation };
}
```

## 模板插值

- `{text}` —— 原文（URL 中不编码，拼路径请用 `{text:uri}`）
- `{text:uri}` —— 百分号编码的原文
- `{from}` `{to}` —— 语种标签（`zh-Hans`、`en`、`auto`…）
- `{field.键名}` —— 实例配置值

## 提示

- 钩子必须是**同步**函数——沙箱里没有 Promise 事件循环等待你
- 译文的空白会被 trim；多行译文原样保留
- 插件更新即重新安装同名 kind 的文件；卸载在渠道展开面板底部
- 调试：`%APPDATA%\com.yiguang.app\plugins\scan-report.json` 记录每次启动扫描的结果

## 示例

`plugins-samples/` 目录有两个完整示例：`lingva`（GET 配方+语种映射钩子）和 `deeplx`（POST 配方+结构化响应钩子）。
