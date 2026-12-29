import type { DropdownItem } from "../../state";

type Rect = { origin: { x: number; y: number }; size: { width: number; height: number } };
type Trigger = { x: number; y: number; width: number; height: number };
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n,max));
const padding = 5; // Four points of padding and a one-point border on each edge.

export function displayArea(areas: Rect[], trigger: Trigger) {
  const x = trigger.x + trigger.width / 2, y = trigger.y + trigger.height / 2;
  return areas.find(b => x >= b.origin.x && x < b.origin.x + b.size.width &&
    y >= b.origin.y && y < b.origin.y + b.size.height) ?? areas[0];
}

// Size for 14pt UI text and the actual number of modality icons. The caller's
// width is a ceiling for long IDs, never a fixed width for a short list.
export function optionWidth(item: DropdownItem, mac = false) {
  let width = mac ? 52 : 40;
  for (const ch of item.title) {
    width += /[^\x00-\xff]/.test(ch) ? (mac ? 14 : 15) : /[MW@]/.test(ch) ? (mac ? 12 : 13) : (mac ? 7.5 : 8);
  }
  const c = item.capability;
  if (c) {
    const icons = c.evidence === "unknown" ? 1 :
      c.inputModalities.length + 1 + (c.unreportedOutput ? 1 : c.outputModalities.length);
    width += 21 * icons + (c.evidence === "unknown" ? 42 : c.evidence === "inferred" ? 30 : 0);
  }
  return width;
}

export function dropdownLayout(args: {
  trigger: Trigger; area: Rect; owner: Rect; items: DropdownItem[]; selectedIndex: number;
  menu: boolean; popupWidth?: number; maxPopupHeight?: number; mac?: boolean;
}) {
  const {trigger: t, area, owner, items, selectedIndex, menu} = args;
  const mac = Boolean(args.mac);
  const stride = mac ? 28 : menu ? 42 : 37;
  const minX = area.origin.x + 4, minY = area.origin.y + 4;
  const right = area.origin.x + area.size.width - 4, bottom = area.origin.y + area.size.height - 4;
  const content = items.reduce((w,item) => Math.max(w, optionWidth(item, mac)), 0);
  const width = Math.min(right - minX, Math.max(menu ? 132 : mac ? 148 : t.width, Math.min(content, args.popupWidth ?? t.width)));
  const limit = Math.min(args.maxPopupHeight ?? 328, bottom - minY);
  const rows = Math.min(items.length, Math.max(1, Math.floor((limit - 2*padding)/stride)));
  const height = Math.min(bottom - minY, 2*padding + rows*stride);
  const alignRight = menu || t.x + t.width/2 > owner.origin.x + owner.size.width/2;
  const x = clamp(alignRight ? t.x + t.width - width : t.x, minX, right - width);
  let y: number, scrollY = 0;
  if (menu || mac) {
    // macOS NSMenu / PopUpButton popover anchors cleanly below the trigger (or flips above near the bottom edge).
    const gap = mac ? 6 : 4;
    const below = t.y + t.height + gap;
    y = clamp(below + height <= bottom ? below : t.y - height - gap, minY, bottom - height);
    if (mac && items.length > rows) {
      const targetTop = Math.max(0, (selectedIndex - Math.floor(rows / 2)) * stride);
      scrollY = clamp(targetTop, 0, (items.length - rows) * stride);
    }
  } else {
    // Windows WinUI ComboBox: item-aligned over the trigger.
    const topAtZero = t.y + t.height/2 - padding - (selectedIndex + .5)*stride;
    const first = clamp(selectedIndex - Math.floor(rows/2), 0, items.length - rows);
    y = clamp(topAtZero + first*stride, minY, bottom - height);
    scrollY = revealOffset(selectedIndex, stride, height,
      clamp(y - topAtZero, 0, (items.length - rows)*stride));
  }
  return {paneX:Math.round(x), paneY:Math.round(y), paneWidth:Math.round(width),
    paneHeight:Math.round(height), scrollY:Math.round(scrollY), stride};
}

export function revealOffset(index:number, stride:number, height:number, current:number) {
  const top = index*stride;
  return clamp(current, top + stride - (height - 2*padding), top);
}
