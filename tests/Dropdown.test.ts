import { expect, test } from "nsh/test";
import { displayArea, dropdownLayout, revealOffset } from "../src/ui/controls/dropdownLayout";

const area = {origin:{x:0,y:0},size:{width:1600,height:1060}};
const owner = {origin:{x:120,y:344},size:{width:1100,height:700}};
const trigger = {x:925,y:810,width:230,height:32};
const items = Array.from({length:32},(_,i)=>({title:"test/long-model-identifier-large-variant-"+i,value:String(i)}));
const args = {area,owner,trigger,items,selectedIndex:31,menu:false,popupWidth:490,maxPopupHeight:320};

test("a short OCR option fits the field instead of inheriting the model catalog width",()=>{
  const pane=dropdownLayout({...args,trigger:{...trigger,width:180},items:[{title:"使用本机 OCR",value:""}],selectedIndex:0,popupWidth:420});
  expect(pane.paneWidth).toBe(180);
  expect(pane.paneX).toBe(trigger.x);
  expect(pane.scrollY).toBe(0);
});

test("a long catalog scrolls to the selected row and stays anchored to its field",()=>{
  for (const selectedIndex of [2,6,17,25,29,31]) {
    const pane=dropdownLayout({...args,selectedIndex});
    const center=pane.paneY + 5 + (selectedIndex+.5)*pane.stride - pane.scrollY;
    expect(Math.abs(center-(trigger.y+trigger.height/2))<1).toBe(true);
    expect(pane.paneX+pane.paneWidth).toBe(trigger.x+trigger.width);
    expect(pane.paneHeight<=320).toBe(true);
    expect(center>pane.paneY && center<pane.paneY+pane.paneHeight).toBe(true);
  }
});

test("stacked and negative displays use both axes and constrain every edge",()=>{
  const upper = {origin:{x:0,y:-900},size:{width:1600,height:900}};
  const left = {origin:{x:-1200,y:-100},size:{width:1200,height:900}};
  for (const [x,y,target] of [[15,-894,upper],[1360,-40,upper],[-1190,740,left]] as const) {
    const t = {...trigger,x,y};
    expect(displayArea([area,upper,left],t)).toBe(target);
    for (const selectedIndex of [0,16,31]) {
      const p=dropdownLayout({...args,trigger:t,area:target,selectedIndex});
      expect(p.paneX>=target.origin.x+4 && p.paneX+p.paneWidth<=target.origin.x+target.size.width-4).toBe(true);
      expect(p.paneY>=target.origin.y+4 && p.paneY+p.paneHeight<=target.origin.y+target.size.height-4).toBe(true);
      expect(selectedIndex*37>=p.scrollY && (selectedIndex+1)*37<=p.scrollY+p.paneHeight-10).toBe(true);
    }
  }
});

test("keyboard navigation reveals the complete target row and short action menus flip up",()=>{
  expect(revealOffset(31,37,306,0)).toBe(24*37);
  expect(revealOffset(0,37,306,24*37)).toBe(0);
  expect(revealOffset(5,37,306,37)).toBe(37);
  const menu=dropdownLayout({...args,trigger:{...trigger,y:1010},menu:true,selectedIndex:0,items:items.slice(0,2)});
  expect(menu.paneY+menu.paneHeight).toBe(1006);
});
