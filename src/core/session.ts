import { replacementSource } from "../state";
import { remember, historyOpen, type RecordItem } from "./history";
import { signal } from "nsh";
import { translate, type TranslationHandle } from "../engine";
import { settings, settingsAvailable } from "../settings";
import { stopAll } from "../tts";

export const action = signal("translate");
export const inputText = signal("");
export const fromTag = signal("auto");
export const toTag = signal("auto");
export const handle = signal<TranslationHandle | null>(null);

export function createDebounce(submit: (text: string) => void, delay = 380) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  return { cancel, enqueue(text: string) {
    cancel();
    timer = setTimeout(() => { timer = undefined; submit(text); }, delay);
  }};
}
const debounce = createDebounce(text => {
  if (text === inputText() && settings().incremental) run(text);
});

export function resetSession() {
  debounce.cancel();
  const current = handle();
  if (current?.entries().some(row => row.status === "loading" || row.status === "streaming")) current.cancel();
  stopAll();
}
export function clearDraft() {
  resetSession();
  inputText.set("");
  handle.set(null);
}
export function run(text: string) {
  resetSession();
  if (!text.trim() || !settingsAvailable()) { handle.set(null); return; }
  const selected=action();
  const record=settings().historyEnabled && !settings().privateMode;
  handle.set(translate({ text, action:selected, onComplete(row,from,to){
    if (record) void remember({time:Date.now(),text,translation:row.text,name:row.name,from,to,action:selected,favorite:false});
  }, from: fromTag() === "auto" ? undefined : fromTag(), to: toTag() === "auto" ? undefined : toTag() }));
}
export function schedule(text: string) {
  resetSession();
  handle.set(null);
  if (text.trim() && settings().incremental) debounce.enqueue(text);
}
export function seedDraft(value: string) {
  if (!value) return;
  historyOpen.set(false);
  inputText.set(value);
  run(value);
}

export function openRecord(row:RecordItem) {
  resetSession();
  replacementSource.set("");
  inputText.set(row.text);
  action.set(row.action);
  handle.set({
    source:signal(row.from),target:signal(row.to),status:signal<import("../engine").TranslateStatus>("done"),
    error:signal<string|null>(null),entries:signal<import("../engine").ChannelEntry[]>([{id:"history",name:row.name,text:row.translation,status:"done"}]),
    start(){run(row.text);},cancel(){}
  });
  historyOpen.set(false);
}
