import type { ModelInfo } from "./ai";
export type CapabilityBadge=Pick<ModelInfo,"inputModalities"|"outputModalities"|"evidence"|"unreportedOutput">;
const names:Record<string,string>={text:"文本",image:"图像",audio:"音频",video:"视频",pdf:"PDF",file:"文件"};
export function describe(info:CapabilityBadge) {
  if(info.evidence==="unknown") return "模型能力待确认";
  const labels=(list:string[])=>list.map(v=>names[v]??v).join("、") || "未说明";
  return "输入 "+labels(info.inputModalities)+"，输出"+(info.unreportedOutput?"待确认":" "+labels(info.outputModalities))+
    (info.evidence==="inferred"?"（按模型名称推测）":"");
}
