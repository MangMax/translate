import { Text, View, effect, signal } from "nsh";
import { align, offsetAt, splitSentences, type Alignment } from "../../core/alignment";
import { action, handle, inputText } from "../../core/session";
import type { ChannelEntry } from "../../engine";
import { settings } from "../../settings";
import { accentColors, colors, FLUENT_FONT } from "../common";
import { ReadingText } from "./ReadingText";

interface Hover { channel:string; index:number; source:string; row?:Alignment }
const hover = signal<Hover|null>(null);
type Lines=Parameters<typeof offsetAt>[1];
const enabled=()=>action()==="translate" || action()==="technical";
export function alignmentSource() {
  let lines:Lines=[];
  let spans: ReturnType<typeof splitSentences> = [];
  effect(()=>{
    const text=inputText();
    handle();
    spans=text.length<=20000 ? splitSentences(text) : [];
    hover.set(null);
  });
  const move=(e:any)=>{
    if (!enabled() || !handle() || e.pressedButton) {hover.set(null);return;}
    const text=inputText();
    const offset=offsetAt(text,lines,e.position.x-20,e.position.y-12);

    const index=spans.length>1 ? spans.findIndex(s=>offset>=s.start && offset<s.end) : -1;
    if (index<0) hover.set(null);
    else if (hover()?.channel!=="source" || hover()?.index!==index)
      hover.set({channel:"source",index,source:spans[index].text});
  };
  return {
    move, leave:()=>hover.set(null), hovering:()=>Boolean(hover()?.row),
    layout:(e:any)=>{lines=e.lines;},
    sentence:()=>hover()?.row?.source ?? "",
    sourceStart:()=>{
      const row=hover()?.row;
      if (!row || row.index<0) return -1;
      return spans[row.index]?.start ?? -1;
    },
    fits:(height:number)=>lines.length>0 && lines.length*20<=height
  };
}

export function AlignedText(props:{entry:()=>ChannelEntry}) {
  let lines:Lines=[];
  const rows = signal<Alignment[]>([]);
  effect(()=>{
    const entry=props.entry();
    rows.set(enabled() && entry.status==="done" ? align(inputText(),entry.text,entry.sentences) : []);
  });
  const selected=()=>{
    const current=hover();
    if (!current) return undefined;
    if (current.channel===props.entry().id) return current.row;
    if (current.index>=0) return rows().find(r=>r.index===current.index);
    return undefined;
  };
  const move=(e:any)=>{
    const entry=props.entry();
    const offset=offsetAt(entry.text,lines,e.position.x,e.position.y);
    const row=rows().find(r=>offset>=r.start && offset<r.end);
    if (!row || e.pressedButton) {hover.set(null);return;}
    if (hover()?.row!==row) hover.set({channel:entry.id,index:row.index,source:row.source,row});
  };
  const value=()=>props.entry().text;
  return <If when={rows().length>0} else={<ReadingText text={value} done={()=>props.entry().status==="done"}/>}>
    <View onMouseMove={move} onMouseLeave={()=>hover.set(null)}>
      <Text onTextLayout={e=>{lines=e.lines;}} style={{
        fontFamily:FLUENT_FONT,fontSize:settings().fontSize,lineHeight:settings().fontSize+7,
        color:colors.textPrimary,userSelect:"text"
      }}>{value().slice(0,selected()?.start??value().length)}<Text style={{color:accentColors().text,
        backgroundColor:colors.subtleFillTertiary}}>{selected()?value().slice(selected()!.start,selected()!.end):""}</Text>{selected()?value().slice(selected()!.end):""}</Text>
    </View>
  </If>;
}
