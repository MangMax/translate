import { Scroll,Text,View,signal } from "nsh";
import { settings } from "../../settings";
import { records, historyError, historyOpen, saveRecords, type RecordItem } from "../../core/history";
import { openRecord } from "../../core/session";
import { colors, FluentButton, FluentTextBox, IconButton } from "../common";

export function History() {
  const search=signal(""), favorites=signal(false), confirm=signal(false);
  const matches=()=>records().filter(row=>(!favorites() || row.favorite) &&
    (row.text+" "+row.translation).toLowerCase().includes(search().trim().toLowerCase()));
  const clear=()=>{
    if (confirm()) {saveRecords([]); confirm.set(false);return;}
    confirm.set(true);setTimeout(()=>confirm.set(false),3000);
  };
  return <View class="flex-1" style={{padding:12,gap:8}}>
    <View class="flex-row items-center" style={{gap:6}}>
      <View class="flex-1"><FluentTextBox value={search} placeholder="搜索原文或译文" onChange={v=>search.set(v)} /></View>
      <FluentButton small label={favorites()?"全部":"收藏"} onPress={()=>favorites.set(!favorites())}/>
      <FluentButton small label={confirm()?"确认清空":"清空"} onPress={clear}/>
      <IconButton compact name="close" accessibilityLabel="返回翻译" onPress={()=>historyOpen.set(false)}/>
    </View>
    <If when={!!historyError() || !settings().historyEnabled || settings().privateMode}>
      <Text style={{color:colors.textSecondary,fontSize:12}}>{historyError() || "当前不记录翻译，可在设置中管理历史与无痕模式"}</Text>
    </If>
    <If when={!matches().length}><Text style={{color:colors.textTertiary,marginTop:16}}>没有匹配的记录</Text></If>
    <Scroll class="flex-1">
      <Each of={matches()} key={(r:RecordItem)=>String(r.time)+r.name}>
        {(item:()=>RecordItem)=><View style={{borderRadius:8,padding:12,marginBottom:6,backgroundColor:colors.cardFill}}>
          <View role="button" accessibilityLabel="打开记录" onPress={()=>openRecord(item())}>
            <Text style={{color:colors.textSecondary,fontSize:12,numberOfLines:2}}>{item().text}</Text>
            <Text style={{color:colors.textPrimary,marginVertical:6,numberOfLines:4,userSelect:"text"}}>{item().translation}</Text>
          </View>
          <View class="flex-row items-center" style={{gap:6}}>
            <Text class="flex-1" style={{fontSize:11,color:colors.textTertiary,numberOfLines:1}}>{item().name+" · "+new Date(item().time).toLocaleDateString()}</Text>
            <FluentButton small label={item().favorite?"取消收藏":"收藏"} onPress={()=>saveRecords(records().map(r=>r===item()?{...r,favorite:!r.favorite}:r))}/>
            <FluentButton small label="删除" onPress={()=>saveRecords(records().filter(r=>r!==item()))}/>
          </View>
        </View>}
      </Each>
    </Scroll>
  </View>;
}
