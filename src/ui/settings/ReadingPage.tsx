import { Clipboard, Picker, Text, View, signal } from "nsh";
import { patchSettings, settings } from "../../settings";
import { records, retained, saveRecords } from "../../core/history";
import { FluentButton, FluentTextBox, colors } from "../common";
import { SettingsGroup, GroupLabel, ToggleCard } from "./Rows";
import { Choice } from "./GeneralPage";

export function ReadingPage() {
  const notice=signal("");
  async function importGlossary() {
    try {
      const files = await Picker.pickFiles({multiple:false,filters:[{name:"术语表",extensions:["txt","tsv"]}],maxSize:256*1024});
      if (!files.length) return;
      if (!files[0].file) throw new Error("文件过大");
      const value = new TextDecoder().decode(new Uint8Array(await files[0].file.arrayBuffer()));
      patchSettings({glossary:[settings().glossary,value].filter(Boolean).join("\n")});
      notice.set("已追加到术语表");
    } catch { notice.set("无法导入，请选择 256 KB 以内的 UTF-8 文本"); }
  }
  return <View style={{paddingBottom:30}}>
    <GroupLabel text="阅读外观" />
    <SettingsGroup>
      <Choice label="应用主题" items={[["system","跟随系统"],["light","浅色"],["dark","深色"]]} value={()=>settings().theme}
        choose={theme=>patchSettings({theme:theme as "light"|"dark"|"system"})} />
      <Choice label="译文字号" items={[12,14,16,18,20,24].map(v=>[String(v),String(v)])} value={()=>String(settings().fontSize)} choose={v=>patchSettings({fontSize:Number(v)})} />
      <ToggleCard title="紧凑模式" description="缩小输入区和卡片间距" value={()=>settings().compact} onChange={compact=>patchSettings({compact})}/>
    </SettingsGroup>
    <GroupLabel text="翻译历史" />
    <SettingsGroup>
      <ToggleCard title="保留历史" description="本机加密保存最近 500 条，关闭后可在历史页清空已有记录" value={()=>settings().historyEnabled} onChange={historyEnabled=>patchSettings({historyEnabled})}/>
      <Choice label="自动清理未收藏的记录" items={["1","7","30","90","365"].map(v=>[v,v+" 天"])}
        value={()=>String(settings().historyDays)} choose={v=>{patchSettings({historyDays:Number(v)});saveRecords(retained(records(),Number(v)));}} />
    </SettingsGroup>
    <GroupLabel text="自定义 AI 动作" />
    <FluentTextBox value={()=>settings().customAction} multiline height={84} placeholder="输入任务指令，例如用 {targetName} 解释选中的代码。原文将自动附上。" onChange={customAction=>patchSettings({customAction})}/>
    <GroupLabel text="AI 术语表" />
    <Text style={{fontSize:12,color:colors.textSecondary,marginVertical:8}}>每行一条，原词与译法用等号或制表符分隔。只写原词表示保留原文。仅将匹配项发送给 AI。</Text>
    <FluentTextBox multiline height={150} value={()=>settings().glossary} onChange={glossary=>patchSettings({glossary})} placeholder={"Middleware=中间件\nNative Shell"} />
    <View class="flex-row items-center" style={{gap:8,marginTop:10}}>
      <FluentButton label="导入文本" onPress={()=>void importGlossary()}/>
      <FluentButton label="导出到剪贴板" disabled={!settings().glossary} onPress={()=>void Clipboard.writeText(settings().glossary).then(r=>notice.set(r==="failed"?"复制失败":"已复制术语表"))}/>
      <Text style={{color:colors.textSecondary,fontSize:12}}>{notice()}</Text>
    </View>
  </View>;
}
