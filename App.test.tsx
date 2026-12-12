// Smoke test: the app mounts, its windows and panel structure come up.
import { expect, open, test } from "nsh/test";
import { validateHotkey } from "./src/ui/SettingsContent";

test("the app mounts with its translation window", async () => {
  const app = await open("./App.tsx");
  const texts = app.texts();
  expect(texts).toContain("输入或粘贴文本即译");
  expect(texts).toContain("自动检测");
});

test("hotkey validation accepts and rejects the right shapes", () => {
  expect(validateHotkey("ctrl+alt+c")).toBe(null);
  expect(validateHotkey("alt+space")).toBe(null);
  expect(validateHotkey("ctrl+shift+f5")).toBe(null);
  expect(validateHotkey("")).toBe(null);
  expect(validateHotkey("c")).not.toBe(null);
  expect(validateHotkey("ctrl+alt")).not.toBe(null);
  expect(validateHotkey("banana+c")).not.toBe(null);
  expect(validateHotkey("ctrl+banana")).not.toBe(null);
});

test("the settings gear opens the settings window", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900 });
  await app.press("label:设置");
  // The press opens the settings window in the app's own engine: what the
  // test can observe is the settings UI joining the accessibility tree.
  const texts = app.texts();
  expect(texts).toContain("快捷键");
  expect(texts).toContain("开机自动启动");
});

test("settings navigation switches pages reactively", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900 });
  await app.press("label:设置");
  await app.press("label:翻译渠道");
  expect(app.texts()).toContain("Google 翻译");
  expect(app.texts()).toContain("OpenAI 兼容");
  // The AI formats no longer each own a button on the page: adding any
  // channel starts from one picker entry that groups the catalog by kind.
  expect(app.texts()).toContain("＋ 添加渠道");
  await app.press("label:通用");
  expect(app.texts()).toContain("快捷键");
});

test("the add-channel picker offers AI configuration or plugin install", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900 });
  await app.press("label:设置");
  await app.press("label:翻译渠道");
  await app.press("label:添加渠道");
  // The picker is a type choice, not a pre-committed AI default: exactly
  // the two things a user can add — an AI channel configured by hand, or
  // a plugin package. The built-in traditional channels are not listed
  // (they are always present; re-adding them is meaningless).
  const texts = app.texts();
  expect(texts).toContain("安装插件");
  // Drilling into the AI row reveals the three wire formats.
  await app.press("label:AI 渠道");
  const drilled = app.texts();
  expect(drilled).toContain("OpenAI 格式");
  expect(drilled).toContain("Anthropic 格式");
  expect(drilled).toContain("Google AI 格式");
});

test("the channels page renders one flat priority list", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900 });
  await app.press("label:设置");
  await app.press("label:翻译渠道");
  const texts = app.texts();
  // No type groups: grouping read tidy but made cross-type priority
  // physically unreachable — an AI channel must drag to the very top,
  // which only a single flat ordering allows. The channel rows of every
  // type share the one list, in array order.
  expect(texts).not.toContain("传统渠道");
  expect(texts).not.toContain("AI 渠道");
  expect(texts).not.toContain("插件渠道");
  expect(texts).toContain("Google 翻译");
  expect(texts).toContain("OpenAI 兼容");
});

test("typing into an expanded channel field keeps the input focused", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900 });
  await app.press("label:设置");
  await app.press("label:翻译渠道");
  await app.press("label:OpenAI 兼容设置");
  // Every keystroke writes the settings store. The expander's field rows must
  // not be rebuilt by that write — when they were (they read the row's item
  // accessor through schema lookups inside JSX child expressions), the input
  // was destroyed and recreated per character and the hardware focus died
  // with the old one: the first letter landed, the rest went nowhere.
  // `type` may re-find the input per keystroke, so the decisive witness is a
  // hardware key pressed after typing: it goes wherever the focus really is.
  await app.type("text:本地服务可留空", "ab");
  await app.keyboard.press("c");
  expect(app.value("text:abc")).toBe("abc");
});
