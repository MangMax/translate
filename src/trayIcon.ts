// The tray icon: 64x64 RGBA PNG bitmap (white rounded square with black translate glyph)
// so Windows preserves full colors instead of tinting an SVG template solid white.
import { isMac } from "./ui/platform";

/** macOS menu bar template icon (SVG): NSH automatically renders SVGs as
 * monochrome templates in the menu bar's adaptive text color on macOS. */
export const MAC_TRAY_ICON_URI =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#000000" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/>' +
      '<path d="m22 22-5-10-5 10"/><path d="M14 18h6"/></svg>',
  );

export function trayIconUri(): string {
  return isMac() ? MAC_TRAY_ICON_URI : TRAY_ICON_URI;
}

export const TRAY_ICON_URI = "data:image/png;base64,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";
