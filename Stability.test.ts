import { containsCursor, panelTarget } from "./src/core/placement";
import { expect, test } from "nsh/test";
import { chunkText } from "./src/core/chunks";
import { mayRestore } from "./src/native";
import { createDebounce } from "./src/core/session";
import { DEFAULT_SETTINGS, decodeSettings, encodeSettings } from "./src/settings";

test("never restore over a more recent copy", () => {
  expect(mayRestore("a","a",1,1)).toBe(true);
  expect(mayRestore("a","a",1,2)).toBe(false);
  expect(mayRestore("a","b",1,1)).toBe(false);
  expect(mayRestore("","",1,1)).toBe(false);
});
test("long chunks preserve emoji at the boundary", () => {
  const text = "x".repeat(3800) + "🙂end";
  const parts = chunkText(text);
  expect(parts[0].length).toBe(3800);
  expect(parts[1]).toBe("🙂end");
  expect(parts.join("")).toBe(text);
});
test("clear and new selection cancel an outstanding keystroke", async () => {
  const calls: string[] = [];
  const pending = createDebounce(text => calls.push(text),10);
  pending.enqueue("old");
  pending.cancel();
  await new Promise(resolve => setTimeout(resolve,30));
  expect(calls.length).toBe(0);
  pending.enqueue("old");
  pending.enqueue("new");
  await new Promise(resolve => setTimeout(resolve,30));
  expect(calls.join()).toBe("new");
});
test("settings do not contain plaintext provider fields", async () => {
  const result = await encodeSettings({...DEFAULT_SETTINGS, providers:[{...DEFAULT_SETTINGS.providers[0],fields:{apiKey:"example-canary"}}]});
  expect(result.includes("example-canary")).toBe(false);
  expect(Boolean(JSON.parse(result).sealed)).toBe(true);
});

test("legacy settings keep fields, order and hotkeys through encrypted migration", async () => {
  const old = await decodeSettings(JSON.stringify({
    services:{deeplKey:"canary"}, chain:["deepl","google"], hotkeys:{input:"alt+t"}
  }));
  const encoded = await encodeSettings(old);
  const current = await decodeSettings(encoded);
  expect(current.providers[0].kind).toBe("deepl");
  expect(current.providers[0].fields.apiKey).toBe("canary");
  expect(current.hotkeys.input).toBe("alt+t");
  expect(current.hotkeys.selection).toBe(DEFAULT_SETTINGS.hotkeys.selection);
  expect(encoded.includes("canary")).toBe(false);
});
test("corrupt or mismatched provider credentials are rejected", async () => {
  const edited = JSON.parse(await encodeSettings(DEFAULT_SETTINGS));
  edited.providers.reverse();
  for (const value of ["{","null",'{"providers":[{}]}',JSON.stringify(edited)]) {
    let rejected = false;
    try { await decodeSettings(value); } catch { rejected = true; }
    expect(rejected).toBe(true);
  }
});
test("left display at 150 percent and adjacent primary at 100 percent", () => {
  const size = {width:1280,height:720};
  const left = {scaleFactor:1.5,bounds:{origin:{x:-1280,y:0},size}};
  const primary = {scaleFactor:1,bounds:{origin:{x:0,y:0},size}};
  expect(containsCursor(left,{x:-1900,y:1060})).toBe(true);
  expect(containsCursor(left,{x:0,y:20})).toBe(false);
  expect(containsCursor(primary,{x:0,y:20})).toBe(true);
  const spec = {mode:"cursor" as const,area:{...size,x:-1280,y:0},x:-2,y:710,seq:1};
  const target = panelTarget(spec,560,400);
  expect(target.x).toBe(-564);
  expect(target.y).toBe(316);
  expect(panelTarget(spec,560,800).y).toBe(4);
});
