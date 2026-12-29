// DeepLX —— POST 配方 + transformResponse 钩子的完整示例。
// DeepLX 是 DeepL 的免费代理接口；公共实例可用性随时间变化，
// endpoint 字段允许随时更换实例地址。
export const manifest = {
  kind: "deeplx",
  kindName: "DeepLX",
  hint: "DeepL 免费代理，公共实例或自建",
  type: "web",
  website: "https://deeplx.org",
  worksKeyless: true,
  fields: [
    {
      key: "endpoint",
      label: "实例地址",
      placeholder: "https://api.deeplx.org/translate",
      default: "https://api.deeplx.org/translate",
    },
  ],
  recipe: {
    method: "POST",
    url: "{field.endpoint}",
    bodyTemplate: {
      text: "{text}",
      source_lang: "{from}",
      target_lang: "{to}",
    },
    extract: "data",
  },
};

// DeepLX 的语种标签是大写（EN/ZH），auto 要写成 AUTO；
// 有些实例在 data 之外还给 alternatives，取首选之外的候补
// 可以在这里拼接——示例演示结构化改写。
export function transformRequest(input) {
  const body = JSON.parse(input.body);
  body.source_lang = body.source_lang === "auto" ? "AUTO" : body.source_lang.toUpperCase();
  body.target_lang = body.target_lang.replace(/^zh-Hans$/i, "ZH").replace(/^zh-Hant$/i, "ZH-HANT").toUpperCase();
  return { body: JSON.stringify(body) };
}

export function transformResponse(input) {
  const data = input.body && input.body.data;
  if (typeof data === "string" && data.trim()) {
    return { text: data, detected: input.body.source_lang };
  }
  return { error: "DeepLX 实例无有效译文" };
}
