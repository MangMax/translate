import { Text, View } from "nsh";
import { settings } from "../../settings";
import { colors, FLUENT_FONT } from "../common";

export function markdownLines(text:string) {
  let code=false;
  return text.split("\n").map(line=>{
    if (/^\s*```/.test(line)) {code=!code;return null;}
    if (code) return {code,heading:false,text:line};
    const heading=/^#{1,6} /.test(line);
    return {code,heading,text:line.replace(/^#{1,6} /,"").replace(/^[-*] /,"• ").replace(/\*\*([^*]+)\*\*/g,"$1")};
  }).filter(line=>line!==null);
}
export function ReadingText(props:{text:()=>string;done:()=>boolean}) {
  const size=()=>settings().fontSize;
  const formatted=()=>props.done() && props.text().length < 40000 && /(^|\n)(#{1,6} |[-*] |```)|\*\*.+?\*\*/.test(props.text());
  return <If when={formatted()} else={<Text style={{fontFamily:FLUENT_FONT,fontSize:size(),color:colors.textPrimary,lineHeight:size()+7,userSelect:"text"}}>{props.text()}</Text>}>
    <View>{markdownLines(props.text()).map(line=><Text style={{
      color:colors.textPrimary,fontFamily:line.code?"Consolas, monospace":FLUENT_FONT,
      fontSize:size()+(line.heading?2:0),fontWeight:line.heading?"600":"400",lineHeight:size()+8,
      paddingHorizontal:line.code?8:0,backgroundColor:line.code?colors.controlAltFill:"transparent",userSelect:"text"
    }}>{line.text || " "}</Text>)}</View>
  </If>;
}
