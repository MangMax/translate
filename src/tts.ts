import { Sys } from "app-native";
import { AudioPlayer, signal } from "nsh";
import { settings } from "./settings";
import { chunkText } from "./core/chunks";
import { resolveTask } from "./providers/models";
import { synthesize } from "./providers/voice";

type Playback = { owner:number; state:"loading"|"playing"|"error"; detail:string };
export const playback = signal<Playback | null>(null);
let current: AbortController | undefined;
let voiceTicket=0;

export function stopAll() {
  current?.abort();
  current=undefined;
  voiceTicket=Sys.stopSpeech();
  playback.set(null);
}

async function googleVoice(chunk:string,tag:string,signal:AbortSignal,started:()=>void) {
  const lang = tag==="zh-Hans" ? "zh-CN" : tag==="zh-Hant" ? "zh-TW" : tag;
  const url = "https://translate.googleapis.com/translate_tts?ie=UTF-8&client=gtx&tl="+encodeURIComponent(lang)+"&q="+encodeURIComponent(chunk);
  const player = new AudioPlayer(url);
  let release = () => {};
  try {
    await new Promise<void>((resolve,reject) => {
      release = resolve;
      signal.addEventListener("abort",release);
      player.on("end",release);
      player.on("error",()=>reject(new Error("在线朗读失败，请检查网络或切换系统语音")));
      void player.play().then(started,reject);
    });
  } finally {
    signal.removeEventListener("abort",release);
    player.dispose();
  }
}

export async function speak(text:string, tag:string, owner:number) {
  stopAll();
  if (!text.trim()) return;
  const request = new AbortController();
  const ticket = voiceTicket;
  current = request;
  const prefs = settings();
  const local = prefs.localOnly || prefs.privateMode;
  const ai = !local && prefs.speechId;
  const detail = ai ? "AI 合成" : local || prefs.localVoice ? "Windows" : "Google";
  const state = (value:"loading"|"playing") => {
    if (current===request) playback.set({owner,state:value,detail});
  };
  try {
    if (!ai && (local || prefs.localVoice)) {
      state("playing");
      await Sys.speakLocal(text,tag,ticket);
    } else {
      const model = ai ? resolveTask(prefs.providers,"speech",ai,prefs.localOnly) : null;
      for (const chunk of chunkText(text, model ? 600 : 180)) {
        if (request.signal.aborted) return;
        state("loading");
        const timer = setTimeout(()=>request.abort(),prefs.timeoutSeconds*1000);
        try {
          if (model) {
            const audio = await synthesize(model,chunk,request.signal);
            if (request.signal.aborted) throw new Error();
            clearTimeout(timer);
            state("playing");
            await Sys.playPcm(audio.data,audio.rate,ticket);
          } else {
            await googleVoice(chunk,tag,request.signal,()=>{clearTimeout(timer);state("playing");});
          }
          if (request.signal.aborted) throw new Error();
        } finally {clearTimeout(timer);}
      }
    }
    if (current===request) playback.set(null);
  } catch(e) {
    if (current!==request) return;
    const message = request.signal.aborted ? "朗读请求超时" :
      ai && e instanceof Error && /^[\u4e00-\u9fff]/.test(e.message) ? e.message :
      detail+" 朗读失败，请检查语音设置和输出设备";
    const error:Playback={owner,state:"error",detail:message};
    playback.set(error);
    setTimeout(()=>{if(playback()===error) playback.set(null);},6000);
  } finally {
    if (current===request) current=undefined;
  }
}
