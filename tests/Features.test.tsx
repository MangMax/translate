import { capture } from "../src/state";
import { finishCapture } from "../src/flows";
import { clearDraft, handle, inputText, schedule, seedDraft, toTag } from "../src/core/session";
import { loadSettings } from "../src/settings";
import { expect, open, test } from "nsh/test";
import { buildPrompt } from "../src/providers/ai";
import { DEFAULT_SETTINGS,saveSettings } from "../src/settings";
import { retained, type RecordItem } from "../src/core/history";
import { isLoopback,channelFetch,restrictNetwork } from "../src/core/network";
import { mergeLines } from "../src/core/images";
import { markdownLines } from "../src/ui/translate/ReadingText";
import { orderedProviders } from "../src/providers";
import { inspectPlugin } from "../src/plugins/runtime";

test("history opens and returns to draft",async()=>{
  const app=await open("../App.tsx");
  await app.type("label:要翻译的文本","Alpha");
  await app.press("label:翻译历史");
  expect(app.texts()).toContain("没有匹配的记录");
  await app.press("label:返回翻译");
  expect(app.value("label:要翻译的文本")).toBe("Alpha");
});
test("reading preferences are reachable",async()=>{
  const app=await open("../App.tsx",{width:1280,height:900});
  await app.press("label:设置");
  expect(app.texts()).toContain("截图取词");
  expect(app.texts()).toContain("纯本地模式");
  await app.press("label:阅读与 AI");
  expect(app.texts()).toContain("应用主题");
  expect(app.texts()).toContain("AI 术语表");
  expect(app.texts()).toContain("保留历史");
});
test("expired unstarred records are removed",()=>{
  const rows=[{time:1,favorite:true},{time:1,favorite:false},{time:200000000,favorite:false}] as RecordItem[];
  expect(retained(rows,1,200000000).length).toBe(2);
});
test("glossary is scoped to the input and actions replace the default instruction",()=>{
  const openai=DEFAULT_SETTINGS.providers.find(p=>p.kind==="openai")!;
  const r=buildPrompt(openai,{action:"technical",text:"API $& Hello",from:"en",to:"zh-Hans",glossary:"API\nunused=秘密"});
  expect(r.system.includes("API → API")).toBe(true);
  expect(r.system.includes("秘密")).toBe(false);
  expect(r.user).toBe("API $& Hello");
  expect(r.system.includes("变量")).toBe(true);
});
test("OCR merges CJK and dehyphenates English",()=>{
  expect(mergeLines(["hello trans-","lation","", "第二","段"])).toBe("hello translation\n第二段");
});
test("Markdown code stays literal",()=>{
  const rows=markdownLines("# Header\n```ts\n**x**\n```");
  expect(rows[0].heading).toBe(true);
  expect(rows[1].code).toBe(true);
  expect(rows[1].text).toBe("**x**");
});
test("local-only rejects remote requests and filters providers",async()=>{
  expect(isLoopback("http://127.0.0.1:3425/v1")).toBe(true);
  expect(isLoopback("http://localhost.example.org/")).toBe(false);
  expect(isLoopback("file:///C:/")).toBe(false);
  saveSettings({...DEFAULT_SETTINGS,localOnly:true});
  try {
    expect(orderedProviders().length).toBe(0);
    let msg="";
    try {await channelFetch("https://example.invalid");}catch(e){msg=String(e)}
    expect(msg.includes("纯本地模式")).toBe(true);
  } finally {saveSettings(DEFAULT_SETTINGS);restrictNetwork(false);}
});
test("plugin identifiers cannot override builtins",async()=>{
  let error="";
  try {await inspectPlugin('export const manifest={kind:"google",kindName:"Test",recipe:{url:"https://example.invalid"}}');}
  catch(e){error=String(e)}
  expect(error.includes("重名")).toBe(true);
});

test("cancelled screenshot drops the capture without starting OCR",async()=>{
  capture.set({
    shot:{file:"unused",width:1920,height:1080,scale:1.5,x:-1920,y:0,monitors:2},
    originX:-1280,originY:0,width:1280,height:720,copyOnly:false
  });
  const previous = handle();
  await finishCapture(null);
  expect(capture()).toBe(null);
  expect(handle()===previous).toBe(true);
});

test("clearing the panel cancels a pending translation",async()=>{
  const app=await open("../App.tsx");
  await app.type("label:要翻译的文本","old");
  await app.press("label:清空");
  await new Promise(resolve=>setTimeout(resolve,440));
  expect(app.value("label:要翻译的文本")).toBe("");
  expect(app.texts()).toContain("输入或粘贴文本即译");
});

test("a selection supersedes typing and repeated selection after clearing works",async()=>{
  await loadSettings();
  toTag.set("zh-Hans");
  try {
    inputText.set("旧输入");
    schedule(inputText());
    seedDraft("新划词");
    await new Promise(resolve=>setTimeout(resolve,440));
    expect(handle()?.entries()[0]?.text).toBe("新划词");
    clearDraft();
    seedDraft("新划词");
    expect(handle()?.entries()[0]?.text).toBe("新划词");
    expect(inputText()).toBe("新划词");
  } finally {
    clearDraft();
    toTag.set("auto");
  }
});

test("old favorites survive the 500 item history limit",()=>{
  const rows=Array.from({length:502},(_,i)=>({time:1000-i,favorite:i===501} as RecordItem));
  const kept=retained(rows,1,1000);
  expect(kept.length).toBe(500);
  expect(kept[499].favorite).toBe(true);
  expect(kept[0].time).toBe(1000);
});
