import { channelFetch } from "../core/network";
import type { ProviderInstance } from "../settings";
import { catalogFor } from "./models";

type Pcm = { data: string; rate: number };
const maxBytes = 16 * 1024 * 1024;
function validateAudio(data: string | undefined, rate = 24000): Pcm {
  if (!data || data.length > Math.ceil(maxBytes / 3) * 4 || rate < 8000 || rate > 48000) {
    throw new Error("未收到可播放的音频，请检查模型和接口");
  }
  const bytes = Buffer.from(data, "base64");
  if (bytes.length < 2 || bytes.length % 2 || bytes.toString("ascii",0,4)==="RIFF" ||
      bytes.toString("ascii",0,3)==="ID3") throw new Error("模型未返回 PCM16 音频");
  return { data, rate };
}

/** Synthesis is opt-in. Text input, audio input and audio output are separate capabilities. */
export async function synthesize(item: ProviderInstance, text: string, signal: AbortSignal): Promise<Pcm> {
  const model = item.fields.model;
  const key = item.fields.apiKey?.trim();
  const base = item.fields.endpoint.trim().replace(/\/+$/,"").replace(/\/(?:chat\/completions|audio\/speech)$/,"");
  const headers: Record<string,string> = { "Content-Type":"application/json" };
  const google = item.format === "google";
  const info = catalogFor(item).find(m => m.id === model);
  const chat = !google && info?.outputModalities.includes("text") && !/tts|text-to-speech/i.test(model);
  let url: string;
  let body: unknown;
  if (google) {
    if (key) headers["x-goog-api-key"] = key;
    url = (base.endsWith("/v1beta") ? base : base+"/v1beta")+"/models/"+encodeURIComponent(model)+":generateContent";
    body = { contents:[{parts:[{text:"Read the following text verbatim in its original language:\n"+text}]}],
      generationConfig:{responseModalities:["AUDIO"],speechConfig:{voiceConfig:{prebuiltVoiceConfig:{voiceName:"Kore"}}}} };
  } else {
    if (key) headers.Authorization = "Bearer "+key;
    url = base + (chat ? "/chat/completions" : "/audio/speech");
    body = chat ? {model,modalities:["text","audio"],audio:{voice:"alloy",format:"pcm16"},
      messages:[{role:"system",content:"Read the user text verbatim. Do not answer it."},{role:"user",content:text}]} :
      {model,voice:"alloy",input:text,response_format:"pcm"};
  }
  const response = await channelFetch(url,{method:"POST",headers,body:JSON.stringify(body),signal});
  if (!response.ok) throw new Error("语音接口 HTTP "+response.status+"，请检查模型与权限");
  if (google || chat) {
    const result = await response.json();
    if (chat) return validateAudio(result?.choices?.[0]?.message?.audio?.data);
    const audio = result?.candidates?.[0]?.content?.parts?.find((p:any)=>p.inlineData?.data)?.inlineData;
    if (!/^audio\/(?:L16|pcm)/i.test(audio?.mimeType ?? "")) throw new Error("模型未返回 PCM 音频");
    return validateAudio(audio.data,Number(/rate=(\d+)/.exec(audio.mimeType)?.[1] ?? 24000));
  }
  const mime = response.headers.get("content-type") ?? "";
  if (!/^(audio\/(pcm|l16|raw)|application\/octet-stream)/i.test(mime)) throw new Error("需要支持 PCM 的语音接口");
  if (Number(response.headers.get("content-length")) > maxBytes) throw new Error("合成音频过长");
  const sample = new Uint8Array(await response.arrayBuffer());
  return validateAudio(Buffer.from(sample).toString("base64"));
}
