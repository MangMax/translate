import { createAiProvider } from "./src/providers/ai";
import { DEFAULT_SETTINGS } from "./src/settings";
import { expect, test } from "nsh/test";
import { detectScript, resolveTarget } from "./src/languages";
import { bingProvider, googleProvider, mymemoryProvider, transmartProvider } from "./src/providers/web";

test("script detection", () => {
  expect(detectScript("你好世界")).toBe("zh-Hans");
  expect(detectScript("これはテストです")).toBe("ja");
  expect(detectScript("안녕하세요")).toBe("ko");
  expect(detectScript("Привет мир")).toBe("ru");
  expect(detectScript("Hello world")).toBe(null);
});

test("target resolution", () => {
  expect(resolveTarget("en", "zh-Hans", "en")).toBe("zh-Hans");
  expect(resolveTarget("zh-Hans", "zh-Hans", "en")).toBe("en");
  expect(resolveTarget("ja", "zh-Hans", "en")).toBe("zh-Hans");
});

// Real adapters, deterministic transport. Live probes belong in the channel editor.
async function fixture(provider: typeof googleProvider, data: unknown, host: string) {
  const original = globalThis.fetch;
  const urls: string[] = [];
  try {
    globalThis.fetch = async (url) => {
      const address = String(url);
      urls.push(address);
      const body = address.endsWith("/translator")
        ? 'params_AbusePreventionHelper = [123,"fixture"]; IG:"test"'
        : JSON.stringify(data);
      return { ok: true, status: 200, text: async () => body } as Response;
    };
    const result = await provider.translate({text:"Hello", from:"en", to:"zh-Hans"});
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every(url => new URL(url).hostname === host)).toBe(true);
    expect(result.text).toBe("你好");
  } finally {
    globalThis.fetch = original;
  }
}

test("Bing token and translation response", () =>
  fixture(bingProvider, [{translations:[{text:"你好"}]}], "www.bing.com"));
test("Google combines multiple segments", () =>
  fixture(googleProvider, [[["你"],["好"]],null,"en"], "translate.googleapis.com"));
test("MyMemory reads translatedText", () =>
  fixture(mymemoryProvider, {responseData:{translatedText:"你好"}}, "api.mymemory.translated.net"));
test("Transmart session and translation", () =>
  fixture(transmartProvider, {auto_translation:["你好"]}, "transmart.qq.com"));

test("OpenAI stream requires a completion marker and rejects length truncation",async()=>{
  const original = globalThis.fetch;
  const model = createAiProvider({...DEFAULT_SETTINGS.providers[7],enabled:true});
  try {
    for(const ending of ["", 'data: {"choices":[{"finish_reason":"length"}]}\n', "data: [DONE]"]) {
      const bytes = new TextEncoder().encode('data: {"choices":[{"delta":{"content":"翻译"}}]}\r\n\r\n'+ending);
      let index=0;
      globalThis.fetch = async () => ({
        ok:true,
        body:{getReader:()=>({read:async()=>{
          if(index===bytes.length) return {done:true};
          const value=bytes.slice(index,index+1);
          index++;
          return {done:false,value};
        }})}
      } as unknown as Response);
      let output="",partial="",failed=false;
      try {
        output=(await model.translate({text:"test",from:"en",to:"zh-Hans",onDelta:t=>{partial=t;}})).text;
      } catch { failed=true; }
      expect(partial).toBe("翻译");
      expect(failed).toBe(ending!=="data: [DONE]");
      expect(output).toBe(failed?"":"翻译");
    }
  } finally { globalThis.fetch=original; }
});
test("vision image is attached only to the selected AI protocol",async()=>{
  const original = globalThis.fetch;
  try {
    for (const format of ["openai","anthropic","google"] as const) {
      const model = createAiProvider({...DEFAULT_SETTINGS.providers[7],format,enabled:true,stream:false});
      let body:any;
      globalThis.fetch = async (_,init) => {
        body=JSON.parse(String(init?.body));
        return {ok:true,json:async()=>({
          choices:[{message:{content:"ocr"}}],content:[{type:"text",text:"ocr"}],
          candidates:[{content:{parts:[{text:"ocr"}]}}]
        })} as unknown as Response;
      };
      const image="data:image/png;base64,YWJj";
      const result=await model.translate({text:"read",from:"auto",to:"zh-Hans",image});
      expect(result.text).toBe("ocr");
      if(format==="openai") expect(body.messages[1].content[1].image_url.url).toBe(image);
      if(format==="anthropic") expect(body.messages[0].content[0].source.data).toBe("YWJj");
      if(format==="google") expect(body.contents[0].parts[1].inline_data.data).toBe("YWJj");
    }
  } finally {globalThis.fetch=original;}
});
