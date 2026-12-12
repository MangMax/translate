import { ocrLanguages } from "../../native";
import { signal, effect, Text } from "nsh";
import { colors } from "../common";
import { storageWarning } from "../../settings";
import { taskModels, type Purpose } from "../../providers/models";
import { stopAll } from "../../tts";
import { handle, resetSession } from "../../core/session";
import { smallModel } from "../../core/ocrModels";
import { FluentButton, WinUISelect } from "../common";
import type { Settings } from "../../settings";

import { View } from "nsh";
import { patchSettings, settings } from "../../settings";
import { icon } from "../icons";
import { SettingsGroup, SettingsCardRow, ToggleCard, GroupLabel, LanguageMenu } from "./Rows";
import { HotkeyCard } from "./HotkeyDialog";
export function Choice(props: { label: string; value: () => string; choose: (value:string) => void; items: string[][] }) {
  return <SettingsCardRow title={props.label}>
    <WinUISelect accessibilityLabel={props.label} minWidth={180} items={props.items.map(([value,title])=>({value,title}))}
      value={props.value} onChange={props.choose} />
  </SettingsCardRow>;
}

function TaskPicker(props:{use:Purpose; label:string}) {
  const speech = props.use === "speech";
  const key = speech ? "speechId" : props.use === "vision" ? "visionId" : "phoneticId";
  const list = () => taskModels(settings().providers,props.use,settings().localOnly);
  const defaults = speech ? [["","Windows 系统语音"],["google","Google 在线语音"]] :
    props.use === "vision" ? [["","使用本机 OCR"]] : [["","关闭"],["auto","首个启用的文本 AI"]];
  const choices = () => [...defaults,...list().map(m => [m.value,m.label])];
  const current = () => {
    const id = settings()[key];
    if (!id && speech && !settings().localVoice) return "google";
    return list().find(m=>m.item.id===id && m.info.id===m.item.fields.model)?.value ?? id;
  };
  const title = () => {
    const title=choices().find(row=>row[0]===current())?.[1] ?? "模型不可用，请重选";
    return title.length>29 ? title.slice(0,26)+"…" : title;
  };
  return <SettingsCardRow title={props.label}>
    <If when={choices().length===1 && choices()[0][0]===current()} else={
      <WinUISelect accessibilityLabel={props.label} minWidth={180} popupWidth={420} maxPopupHeight={320}
        items={choices().map(([value,title])=>({value,title}))} value={current} triggerValue={title}
        onChange={value=>{
          if (speech) {
            stopAll();
            patchSettings({speechId:value==="google"?"":value,localVoice:value===""});
          } else patchSettings({[key]:value});
        }}/>
    }>
      <Text style={{fontSize:14,color:colors.textSecondary}} accessibilityLabel={props.label+"，"+title()}
        tooltip="在翻译渠道中启用支持图片的模型后可切换">{title()}</Text>
    </If>
  </SettingsCardRow>;
}

function OcrPicker() {
  const model = smallModel;
  effect(() => { void model.inspect(); });
  const download = () => model.ready() === false && !settings().localOnly;
  const title = () => model.ready() === null ? "检查中…" : model.ready() ? "均衡" :
    settings().localOnly ? "纯本地模式下未安装" : "下载 31.2 MB";
  function choose(value: string) {
    if (value === "tiny" || value === "windows") {
      model.cancel();
      patchSettings({ocrBackend:value});
    } else if (value === "small" || value === "download") {
      void model.select(value === "download", () => settings().localOnly, () => patchSettings({ocrBackend:"small"}));
    }
  }
  return <View style={{gap:2}}>
    <SettingsCardRow title="本机 OCR 引擎">
      <WinUISelect accessibilityLabel="本机 OCR 引擎" minWidth={180} popupWidth={300}
        value={()=>settings().ocrBackend} onChange={choose}
        items={[
          {value:"tiny", title:"PP-OCRv6 Tiny · 轻量"},
          {value:download() ? "download" : "small", title:"PP-OCRv6 Small · "+title(),
            disabled:model.busy() || model.ready()===null || (!model.ready() && settings().localOnly)},
          {value:"windows", title:"Windows OCR"},
        ]}/>
    </SettingsCardRow>
    <If when={model.progress()!==null}>
      <SettingsCardRow title={model.cancelling() ? "正在取消下载…" : "正在下载 Small · "+model.progress()+"%"}
        description="来源为 ModelScope，校验通过后自动启用">
        <FluentButton label="取消" accessibilityLabel="取消下载 Small" disabled={model.cancelling()} onPress={model.cancel}/>
      </SettingsCardRow>
    </If>
    <If when={!!model.error()}>
      <SettingsCardRow title={model.error()}>
        <If when={download()}><FluentButton label="下载 Small" accessibilityLabel="重新下载 Small，31.2 MB" onPress={()=>choose("download")}/></If>
      </SettingsCardRow>
    </If>
  </View>;
}

export function GeneralPage() {
  const langs = signal<string[]>([]);
  effect(()=>{void ocrLanguages().then(items=>langs.set(items));});
  function privacy(update:Partial<Settings>) {
    resetSession();
    handle.set(null);
    patchSettings(update);
  }
  return (
    <View style={{ paddingBottom: 24 }}>
      <If when={Boolean(storageWarning())}><Text style={{color:colors.systemError}}>{storageWarning()}</Text></If>
      <GroupLabel text="翻译语言" />
      <SettingsGroup>
        <SettingsCardRow icon="globe" title="我的语言" description="其他语言的文字翻译成它">
          <LanguageMenu value={() => settings().ownLanguage} onSelect={(tag) => patchSettings({ ownLanguage: tag })} />
        </SettingsCardRow>
        <SettingsCardRow last icon="globe" title="外语" description="我的语言的文字翻译成它">
          <LanguageMenu value={() => settings().foreignLanguage} onSelect={(tag) => patchSettings({ foreignLanguage: tag })} />
        </SettingsCardRow>
      </SettingsGroup>
      <GroupLabel text="翻译方式" />
      <SettingsGroup>
        <Choice label="渠道调度" items={[["parallel","并行翻译"],["priority","按顺序回退"],["demand","其他渠道按需加载"]]}
          value={() => settings().mode} choose={mode => patchSettings({mode:mode as Settings["mode"]})} />
        <Choice label="单次请求超时" items={["10","20","30","60","120"].map(x => [x,x+" 秒"])}
          value={() => String(settings().timeoutSeconds)} choose={x => patchSettings({timeoutSeconds:Number(x)})} />
        <ToggleCard title="显示渠道耗时" value={() => settings().showTiming} onChange={showTiming=>patchSettings({showTiming})} />
      </SettingsGroup>
      <GroupLabel text="快捷键" />
      <SettingsGroup>
        <HotkeyCard hotkey="selection" icon="keyboard" label="划词翻译" description="选中文字后按下，弹出跟随光标的翻译窗" />
        <HotkeyCard hotkey="input" icon="keyboard" label="输入翻译" description="呼出主窗口输入文本" />
        <HotkeyCard hotkey="extract" icon="scan-line" label="截图取词" description="仅用本机 OCR 识别并复制，不发送给翻译渠道" />
        <HotkeyCard last hotkey="screenshot" icon="camera" label="截图翻译" description="冻结屏幕拖选区域，OCR 后翻译" />
      </SettingsGroup>
      <GroupLabel text="截图识别" />
      <SettingsGroup>
        <OcrPicker />
        <If when={settings().ocrBackend==="windows"}>
        <Choice label="Windows OCR 语言" items={[["auto","系统自动"],...langs().map(tag=>[tag,tag])]} value={()=>settings().ocrLanguage} choose={ocrLanguage=>patchSettings({ocrLanguage})}/>
        </If>
        <TaskPicker use="vision" label="图片文字识别" />
        <If when={!!settings().visionId}><Text style={{color:colors.systemCaution,fontSize:12,padding:12}}>已启用视觉 AI。截图只发送框选部分，粘贴或拖入的图片会整张发给所选模型。截图取词仍只使用本机 OCR。</Text></If>
        <ToggleCard
          icon="scan-line"
          title="保留换行"
          description="关闭时合并段落并处理英文断词"
          value={() => settings().ocrLineBreaks}
          onChange={(value) => patchSettings({ ocrLineBreaks: value })}
        />
      </SettingsGroup>
      <GroupLabel text="隐私与朗读" />
      <SettingsGroup>
        <ToggleCard title="纯本地模式" description="仅允许回环地址上的 AI 和 LibreTranslate。使用本地语音，禁用联网图标。请自行确认本机服务不会转发到云端。" value={()=>settings().localOnly} onChange={localOnly=>privacy({localOnly})}/>
        <ToggleCard title="无痕模式" description="不保存新历史、不复用译文缓存、不获取网络图标。翻译仍会使用已启用的渠道。" value={()=>settings().privateMode} onChange={privateMode=>privacy({privateMode})}/>
        <ToggleCard title="自动获取网络图标" description="向 Google 查询渠道域名的图标。无痕及纯本地模式下自动停用。" value={()=>settings().onlineIcons} onChange={onlineIcons=>patchSettings({onlineIcons})}/>
        <TaskPicker use="speech" label="朗读声音" />
        <If when={!taskModels(settings().providers,"speech",settings().localOnly).length}>
          <Text style={{paddingHorizontal:16,paddingVertical:8,fontSize:12,color:colors.textSecondary}}>暂无可合成语音的 AI。需支持文本输入及音频输出，仅支持音频输入的模型不能用于朗读。</Text>
        </If>
        <TaskPicker use="phonetic" label="AI 音标" />
        <Text style={{padding:14,fontSize:12,color:colors.textSecondary}}>获取模型列表后可分别选择。点击在线朗读或音标时会发送文本。无痕及纯本地模式使用系统语音。</Text>
      </SettingsGroup>
      <GroupLabel text="行为" />
      <SettingsGroup>
        <ToggleCard
          icon="power"
          title="开机自动启动"
          description="登录 Windows 后在后台待命"
          value={() => settings().launchAtLogin}
          onChange={(value) => patchSettings({ launchAtLogin: value })}
        />
        <ToggleCard
          last
          icon="zap"
          title="输入时实时翻译"
          value={() => settings().incremental}
          onChange={(value) => patchSettings({ incremental: value })}
        />
      </SettingsGroup>
    </View>
  );
}
