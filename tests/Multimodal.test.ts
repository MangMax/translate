import { describe } from "../src/providers/modalities";
import { decodeSettings } from "../src/settings";
import { test,expect } from "nsh/test";
import { align, offsetAt, splitSentences } from "../src/core/alignment";
import { inferCapabilities, readModel, fetchModelList } from "../src/providers/ai";
import { taskModels, resolveTask, supports, textModel } from "../src/providers/models";
import { synthesize } from "../src/providers/voice";
import { DEFAULT_SETTINGS } from "../src/settings";
const ai={...DEFAULT_SETTINGS.providers.find(p => p.kind === "openai")!,enabled:true};
test("sentence matching keeps duplicates, decimals and Chinese quote boundaries",()=>{
  expect(splitSentences("Dr. John paid 2.5 dollars. Good.").length).toBe(2);
  const rows=align("Try. Try.","“试试。”再试！");
  expect(rows.length).toBe(2);
  expect(rows[1].index).toBe(1);
  expect(rows[1].start).toBe(5);
  expect(align("A. B.","合并。").length).toBe(0);
  expect(align("Red and blue","红和蓝",[{source:"Red",target:"红"},{source:"blue",target:"蓝"}])[1].start).toBe(2);
});
test("hover on wrapped text ignores the whitespace beyond the last glyph",()=>{
  const lines=["你好","世界"].map((text,i)=>({text,bounds:{origin:{x:0,y:i*22},size:{width:28,height:22}}}));
  expect(offsetAt("你好世界",lines,18,25)).toBe(3);
  expect(offsetAt("你好世界",lines,45,25)).toBe(-1);
});
test("audio input never implies synthesis, and speech-only models do not translate",()=>{
  const listener=readModel({architecture:{input_modalities:["text","audio"],output_modalities:["text"]}},"custom");
  expect(supports(listener,"speech","openai")).toBe(false);
  expect(supports(inferCapabilities("gpt-4o-mini-tts"),"vision","openai")).toBe(false);
  expect(supports(inferCapabilities("gemini-2.5-pro"),"speech","google")).toBe(false);
  expect(supports(inferCapabilities("gemini-2.5-flash-preview-tts"),"speech","google")).toBe(true);
  expect(textModel({...ai,fields:{model:"tts-1"}})).toBe(false);
  expect(supports(readModel({input_modalities:["text"]},"gpt-4o"),"vision")).toBe(false);
});
test("one account can use independent translation, OCR and TTS models",async()=>{
  const saved=globalThis.fetch;
  try {
    globalThis.fetch=async()=>({ok:true,json:async()=>({data:[
      {id:"text",architecture:{modality:"text->text"}},
      {id:"eyes",input_modalities:["text","image"],output_modalities:["text"]},
      {id:"voice",input_modalities:["text"],output_modalities:["audio"]}
    ]})} as unknown as Response);
    const list=await fetchModelList(ai);
    const item={...ai,fields:{...ai.fields,model:"text",modelCatalog:JSON.stringify(list)}};
    const vision=taskModels([item],"vision",false);
    expect(vision.length).toBe(1);
    expect(resolveTask([item],"vision",vision[0].value,false).fields.model).toBe("eyes");
    expect(taskModels([item],"speech",false)[0].info.id).toBe("voice");
    expect(taskModels([item],"speech",true).length).toBe(0);
    expect(item.fields.model).toBe("text");
  } finally {globalThis.fetch=saved;}
});
test("three synthesis requests return PCM without leaking the API key in the URL",async()=>{
  const saved=globalThis.fetch;
  try {
    for(const model of ["gpt-4o-mini-tts","gpt-audio","gemini-2.5-flash-preview-tts"]) {
      const google=model.startsWith("gemini");
      const chat=model==="gpt-audio";
      globalThis.fetch=async(url,init)=>{
        const body=JSON.parse(String(init?.body));
        expect(String(url).includes("test-secret")).toBe(false);
        expect(body.model??model).toBe(model);
        expect(String(url).endsWith(google?"generateContent":chat?"chat/completions":"audio/speech")).toBe(true);
        return {ok:true,headers:{get:(k:string)=>k==="content-type"?"audio/pcm":""},
          arrayBuffer:async()=>new Uint8Array([1,2]).buffer,
          json:async()=>google?{candidates:[{content:{parts:[{inlineData:{mimeType:"audio/L16;rate=24000",data:"AQI="}}]}}]}:
          {choices:[{message:{audio:{data:"AQI="}}}]}
        } as unknown as Response;
      };
      const result=await synthesize({...ai,format:google?"google":"openai",fields:{...ai.fields,model,apiKey:"test-secret"}},
        "Hello",new AbortController().signal);
      expect(result.data).toBe("AQI=");
    }
  } finally {globalThis.fetch=saved;}
});

test("Magpie nested input and output metadata wins over a model name",()=>{
  const audioIn = readModel({modalities:{input:["text","image","audio","pdf"],output:["text"]}},"auto/gemini-x");
  expect(audioIn.evidence).toBe("reported");
  expect(supports(audioIn,"vision")).toBe(true);
  expect(supports(audioIn,"speech","openai")).toBe(false);
  const voice=readModel({modalities:{input:["text"],output:["audio"]}},"example-voice");
  expect(supports(voice,"speech","openai")).toBe(true);
  expect(supports(voice,"phonetic")).toBe(false);
});

test("spoken capability labels distinguish input and output and disclose inference",()=>{
  const row=readModel({modalities:{input:["text","image","audio","pdf"],output:["text"]}},"test");
  expect(describe(row)).toBe("输入 文本、图像、音频、PDF，输出 文本");
  expect(describe(inferCapabilities("gpt-4o")).includes("推测")).toBe(true);
  expect(describe(inferCapabilities("unlisted"))).toBe("模型能力待确认");
  expect(describe(readModel({modalities:{input:["text"]}},"custom")).includes("输出待确认")).toBe(true);
});
test("upgrading preserves explicitly selected Windows OCR language",async()=>{
  expect((await decodeSettings("{}")).ocrBackend).toBe("tiny");
  const old=await decodeSettings(JSON.stringify({ocrLanguage:"ja-JP"}));
  expect(old.ocrBackend).toBe("windows");
  expect(old.ocrLanguage).toBe("ja-JP");
  const tiny=await decodeSettings(JSON.stringify({ocrLanguage:"auto",ocrBackend:"tiny"}));
  expect(tiny.ocrBackend).toBe("tiny");
});
