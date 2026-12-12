// Lingva Translate —— 纯声明式配方 + 一个语种标签修正钩子。
// Lingva 是 Google 翻译的开源前端，接口免费、无需密钥。
// 安装：设置 → 翻译渠道 → 添加渠道 → 安装插件 → 选择本文件。
//
// 插件契约（译光 .ygtplugin.js）：
//   export const manifest —— 必填。kind（小写字母/数字/中划线，全局唯一）、
//     kindName（显示名）、hint、website（自动取官网图标）、type（web/keyed）、
//     worksKeyless、fields（配置项数组）、recipe（请求配方）。
//   recipe —— method/url/headers/query/bodyTemplate/extract/extractDetected。
//     模板插值：{text} 原文、{text:uri} 百分号编码原文、{from} {to} 语种标签、
//     {field.键名} 实例配置。extract 是点路径（"data.result"，数字段进数组）。
//   export function transformRequest(input) —— 可选。输入
//     {method, url, headers, body, text, from, to}，返回对象覆盖
//     method/url/headers/body 中的任意项。
//   export function transformResponse(input) —— 可选。输入
//     {status, body, raw, text, from, to}，返回字符串（即译文）或
//     {text, detected}；返回 {error} 则报为该渠道的错误。
//   沙箱内没有网络与文件系统：请求由宿主按配方执行，钩子只做数据变换，
//   同步返回，800ms 硬超时，抛错自动降级为配方提取。
export const manifest = {
  kind: "lingva",
  kindName: "Lingva 翻译",
  hint: "Google 翻译的开源前端，免费无需密钥",
  type: "web",
  website: "https://lingva.ml",
  worksKeyless: true,
  fields: [
    {
      key: "endpoint",
      label: "实例地址",
      placeholder: "https://lingva.ml",
      default: "https://lingva.ml",
    },
  ],
  recipe: {
    method: "GET",
    url: "{field.endpoint}/api/v1/{from}/{to}/{text:uri}",
    extract: "translation",
  },
};

// Lingva 的语种标签是 Google 风格：简体中文是 zh 而非 zh-Hans，
// 繁体是 zh-TW。配方无法表达标签映射，这正是钩子的用途。
export function transformRequest(input) {
  const url = input.url
    .replace("/zh-Hans/", "/zh/")
    .replace("/zh-Hant/", "/zh-TW/");
  return { url };
}
