import type { TransPlacement } from "../state";
/** Resolves the window's target top-left corner for a summon: under the
 * cursor for selection/OCR, centered on the cursor's display for the
 * input hotkey — always clamped so the whole window stays visible. */
export function panelTarget(placement: TransPlacement, panelWidth: number, panelHeight: number): { x: number; y: number } {
  const area = placement.area;
  let x: number;
  let y: number;
  if (placement.mode === "cursor") {
    x = placement.x + 16;
    y = placement.y + 16;
  } else {
    x = area.x + (area.width - panelWidth) / 2;
    y = area.y + (area.height - panelHeight) / 2 - 24;
  }
  x = Math.max(area.x + 4, Math.min(x, area.x + area.width - panelWidth - 4));
  y = Math.max(area.y + 4, Math.min(y, area.y + area.height - panelHeight - 4));
  return { x: Math.round(x), y: Math.round(y) };
}

interface DisplayGeometry {
  scaleFactor: number;
  bounds: { origin: { x: number; y: number }; size: { width: number; height: number } };
}
export function containsCursor(item: DisplayGeometry, cursor: { x: number; y: number }) {
  const scale = item.scaleFactor || 1;
  const { origin, size } = item.bounds;
  const x = cursor.x / scale - origin.x;
  const y = cursor.y / scale - origin.y;
  return x >= 0 && x < size.width && y >= 0 && y < size.height;
}
