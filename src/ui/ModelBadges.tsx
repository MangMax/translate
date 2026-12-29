import { Image, Text, View } from "nsh";
import { colors } from "./fluent";
import { fluentTooltip } from "./controls/Buttons";
import { describe, type CapabilityBadge } from "../providers/modalities";

// Draw glyphs at a uniform optical size. The parent provides a single spoken
// label, so a list item does not turn into a series of separate focus stops.
const paths:Record<string,string>={
  text:"M4 6V4H16V6 M10 4V16 M7 16H13",
  image:"M4 3H16Q18 3 18 5V15Q18 17 16 17H4Q2 17 2 15V5Q2 3 4 3Z M2 14L7 9L11 13L14 10L18 14 M14 6.5A1 1 0 1 1 12 6.5A1 1 0 1 1 14 6.5",
  audio:"M2 9V11 M6 5V15 M10 2V18 M14 6V14 M18 8V12",
  video:"M4 5H11Q13 5 13 7V13Q13 15 11 15H4Q2 15 2 13V7Q2 5 4 5Z M13 9L18 6V14L13 11",
  file:"M4 2H11L16 7V18H4Z M11 2V7H16 M7 11H13 M7 14H11",
  unknown:"M3 10A7 7 0 1 0 17 10A7 7 0 1 0 3 10 M8 8C8 5 13 5 12 8C12 9.5 10 9.5 10 11 M10 14V14.1",
  arrow:"M3 10H17 M12 5L17 10L12 15",
};
function glyph(key:string) {
  const path=paths[key==="pdf"?"file":key] ?? paths.unknown;
  const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" width="20" height="20"><path d="'+path+
    '" stroke="'+colors.textSecondary+'" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.55"/></svg>';
  return "data:image/svg+xml;utf8,"+encodeURIComponent(svg);
}
export function ModelBadges(props:{info:CapabilityBadge; embedded?:boolean}) {
  const items=()=>props.info.evidence==="unknown" ? ["unknown"] :
    [...props.info.inputModalities,"arrow",...(props.info.unreportedOutput?["unknown"]:props.info.outputModalities)];
  return <View class="flex-row items-center" style={{gap:5}} tooltip={fluentTooltip(describe(props.info))}
    accessible={!props.embedded} accessibilityElementsHidden={!!props.embedded} accessibilityLabel={describe(props.info)}>
    {items().map(key=><Image accessible={false} src={glyph(key)} style={{width:16,height:16}}/>)}
    <If when={props.info.evidence==="inferred"}><Text style={{color:colors.textSecondary,fontSize:11}}>推测</Text></If>
    <If when={props.info.evidence==="unknown"}><Text style={{color:colors.textSecondary,fontSize:11}}>待确认</Text></If>
  </View>;
}
