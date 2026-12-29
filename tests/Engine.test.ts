import {expect,test} from "nsh/test";
import {translate} from "../src/engine";
import {clearCache} from "../src/core/cache";
import {detectScript} from "../src/languages";
import {DEFAULT_SETTINGS,saveSettings} from "../src/settings";
import type {Provider} from "../src/providers/types";
import {requestOnce} from "../src/core/scheduler";
const pause = (ms=30) => new Promise(resolve=>setTimeout(resolve,ms));
function provider(id:string, run:Provider["translate"]):Provider {
  return {id,name:id,hint:"",ready:()=>true,translate:run};
}
test("direction across mixed scripts and Ukrainian",()=>{
  expect(detectScript("Open the file 中文 in Explorer")).toBe("en");
  expect(detectScript("Привіт, як справи?")).toBe("uk");
  expect(detectScript("繁體中文")).toBe("zh-Hant");
});
test("priority skips standby until a failure and demand waits for click",async()=>{
  clearCache();
  const calls:string[]=[];
  const a=provider("a",async()=>{calls.push("a");throw new Error("offline")});
  const b=provider("b",async()=>{calls.push("b");return {text:"ok"}});
  saveSettings({...DEFAULT_SETTINGS,mode:"priority"});
  const h=translate({text:"alpha"},[a,b]);
  await pause();
  expect(calls.join()).toBe("a,b");
  expect(h.entries()[1].status).toBe("done");
  saveSettings({...DEFAULT_SETTINGS,mode:"demand"});
  const d=translate({text:"beta"},[a,b]);
  await pause();
  expect(d.entries()[1].status).toBe("idle");
  d.start("b"); await pause();
  expect(d.entries()[1].text).toBe("ok");
  saveSettings(DEFAULT_SETTINGS);
});
test("shared jobs survive one cancellation and cache the final result",async()=>{
  clearCache();
  let calls=0;
  const p=provider("mock",async()=>{calls++;await pause(10);return {text:"ok"}});
  const a=translate({text:"hello"},[p]), b=translate({text:"hello"},[p]);
  a.cancel();
  await pause(60);
  expect(a.entries()[0].status).toBe("cancelled");
  expect(b.entries()[0].text).toBe("ok");
  const c=translate({text:"hello"},[p]); await pause();
  expect(c.entries()[0].cached).toBe(true);
  expect(calls).toBe(1);
});
test("timeout and interrupted stream never publish a partial answer",async()=>{
  const stalled=provider("slow",()=>new Promise(()=>{}));
  let error="";
  try{await requestOnce(stalled,{text:"x",from:"auto",to:"en"},10)}catch(e){error=String(e)}
  expect(error.includes("超时")).toBe(true);
  const h=translate({text:"alpha"},[provider("cut",async req=>{req.onDelta?.("partial");throw new Error("cut")})]);
  await pause();
  expect(h.entries()[0].status).toBe("error");
  expect(h.entries()[0].text).toBe("");
});
test("channel detection corrects target exactly once",async()=>{
  saveSettings({...DEFAULT_SETTINGS,ownLanguage:"fr",foreignLanguage:"en"});
  const calls:string[]=[];
  const h=translate({text:"azerty"},[provider("correct",async r=>{calls.push(r.to);return {text:"ok",detected:"fr"}})]);
  await pause();
  expect(calls.join()).toBe("fr,en");
  expect(h.target()).toBe("en");
  saveSettings(DEFAULT_SETTINGS);
});

test("manual retries bypass cached results and private requests never save them",async()=>{
  clearCache();
  let count=0;
  const p=provider("counter",async()=>({text:String(++count)}));
  const first=translate({text:"example"},[p]);
  await pause();
  first.start("counter");
  await pause();
  expect(first.entries()[0].text).toBe("2");
  saveSettings({...DEFAULT_SETTINGS,privateMode:true});
  try {
    translate({text:"example"},[p]);
    await pause();
    translate({text:"example"},[p]);
    await pause();
    expect(count).toBe(4);
  } finally {saveSettings(DEFAULT_SETTINGS);}
});

test("cooldown after three errors allows an explicit retry",async()=>{
  clearCache();
  let count=0;
  const p=provider("unhealthy",async()=>{if (++count<4) throw new Error("offline");return {text:"ok"}});
  for(let i=0;i<3;i++){translate({text:"example"},[p]);await pause();}
  const attempt=translate({text:"example"},[p]);
  expect(attempt.entries()[0].status).toBe("error");
  expect(count).toBe(3);
  attempt.start("unhealthy");
  await pause();
  expect(attempt.entries()[0].text).toBe("ok");
});
