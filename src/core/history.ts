import { Storage, signal } from "nsh";
import { Sys } from "app-native";
import { settings } from "../settings";

export interface RecordItem {
  time:number;
  text:string;
  translation:string;
  name:string;
  from:string;
  to:string;
  action:string;
  favorite:boolean;
}
export const historyOpen = signal(false);
export const records = signal<RecordItem[]>([]);
export const historyError = signal("");
const key = "history.v1";
let loaded = false;
let writes = Promise.resolve();
let pendingLoad: Promise<void> | undefined;

export function retained(rows: RecordItem[], days: number, now = Date.now()) {
  const favorites = rows.filter(r => r.favorite).slice(0, 500);
  const recent = rows.filter(r => !r.favorite && r.time >= now - days * 86400000);
  const keep = new Set([...favorites, ...recent.slice(0, 500 - favorites.length)]);
  return rows.filter(r => keep.has(r)).slice(0, 500);
}
export function saveRecords(next:RecordItem[]) {
  if (!loaded) return;
  records.set(next);
  writes = writes.then(async () => {
    if (!next.length) await Storage.removeItem(key);
    else await Storage.setItem(key,await Sys.protect(JSON.stringify(next),false));
    historyError.set("");
  }).catch(()=>historyError.set("历史记录保存失败"));
}
export function flushHistory() { return writes; }
export function loadHistory() {
  if (!pendingLoad) pendingLoad = (async () => {
    try {
      const raw = await Storage.getItem(key);
      const rows:RecordItem[] = raw ? JSON.parse(await Sys.protect(raw,true)) : [];
      if (!Array.isArray(rows)) throw new Error();
      loaded = true;
      const kept=retained(rows,settings().historyDays);
      records.set(kept);
      if (kept.length !== rows.length) saveRecords(kept);
    } catch { historyError.set("历史读取失败，已暂停写入"); }
  })();
  return pendingLoad;
}
export async function remember(row:RecordItem) {
  if (settings().privateMode || !settings().historyEnabled) return;
  await loadHistory();
  if (!loaded || settings().privateMode || !settings().historyEnabled) return;
  const same = (r:RecordItem) => r.text===row.text && r.to===row.to && r.action===row.action;
  const old=records().find(same);
  const next = [ {...row,favorite:old?.favorite ?? false}, ...records().filter(r=>!same(r)) ];
  saveRecords(retained(next, settings().historyDays));
}
