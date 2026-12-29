import { describe, expect, test } from "nsh/test";
import { MAC_TRAY_ICON_URI, TRAY_ICON_URI, trayIconUri } from "../src/trayIcon";
import { dropdownLayout, optionWidth } from "../src/ui/controls/dropdownLayout";
import { radii } from "../src/ui/fluent";
import { SF_SYMBOL_MAP, sfSymbolUri } from "../src/ui/icons";
import {
  formatShortcut,
  isMac,
  isMacLiquidGlass,
  isMacPreLiquid,
  macGlassStyle,
  macWindowBackdrop,
  setPlatformOverrideForTest,
} from "../src/ui/platform";
import { keystrokeKeys } from "../src/ui/settings/HotkeyDialog";

describe("dual-platform native appearance", () => {
  test("Windows keeps exact WinUI 3 radii, tray PNG, and empty macOS glass hooks", () => {
    setPlatformOverrideForTest({ os: "windows", version: "10.0.22631" });
    try {
      expect(isMac()).toBe(false);
      expect(isMacLiquidGlass()).toBe(false);
      expect(radii.control).toBe(4);
      expect(radii.card).toBe(4);
      expect(radii.overlay).toBe(8);
      expect(macWindowBackdrop("hudWindow")).toBe(undefined);
      expect(Object.keys(macGlassStyle("window")).length).toBe(0);
      expect(formatShortcut("ctrl+alt+c")).toBe("Ctrl+Alt+C");
      expect(keystrokeKeys("ctrl+alt+c")).toEqual(["Ctrl", "Alt", "C"]);
      expect(trayIconUri()).toBe(TRAY_ICON_URI);
    } finally {
      setPlatformOverrideForTest(null);
    }
  });

  test("macOS 26+ enables Liquid Glass without explicit backdrop override", () => {
    setPlatformOverrideForTest({ os: "macos", version: "27.2.1" });
    try {
      expect(isMac()).toBe(true);
      expect(isMacLiquidGlass()).toBe(true);
      expect(isMacPreLiquid()).toBe(false);
      expect(radii.control).toBe(8);
      expect(radii.card).toBe(12);
      expect(radii.overlay).toBe(14);
      // Explicit macos.backdrop would override glassEffect on macOS 26+, so it must be undefined.
      expect(macWindowBackdrop("hudWindow")).toBe(undefined);
      const winGlass = macGlassStyle("window");
      expect(winGlass.glassEffect).toBe("regular");
      expect(winGlass.borderCurve).toBe("continuous");
      expect(typeof winGlass.glassTintColor).toBe("string");
      const sidebar = macGlassStyle("sidebar");
      expect(sidebar.glassEffect).toBe("regular");
      expect(sidebar.borderCurve).toBe("continuous");
      expect(formatShortcut("ctrl+alt+c")).toBe("⌃⌥C");
      expect(keystrokeKeys("meta+shift+s")).toEqual(["⌘", "⇧", "S"]);
      expect(trayIconUri()).toBe(MAC_TRAY_ICON_URI);
    } finally {
      setPlatformOverrideForTest(null);
    }
  });

  test("macOS 15 falls back to behindWindow NSVisualEffectView backdrop", () => {
    setPlatformOverrideForTest({ os: "macos", version: "15.4" });
    try {
      expect(isMac()).toBe(true);
      expect(isMacLiquidGlass()).toBe(false);
      expect(isMacPreLiquid()).toBe(true);
      const backdrop = macWindowBackdrop("underWindowBackground");
      expect(backdrop?.backdrop.blending).toBe("behindWindow");
      expect(backdrop?.backdrop.material).toBe("underWindowBackground");
      const winGlass = macGlassStyle("window");
      expect(winGlass.glassEffect).toBe(undefined);
      expect(typeof winGlass.backdropFilter).toBe("string");
    } finally {
      setPlatformOverrideForTest(null);
    }
  });

  test("macOS dropdown uses compact 28pt NSMenu stride anchored below trigger", () => {
    const items = [
      { value: "auto", title: "自动检测" },
      { value: "zh-Hans", title: "简体中文" },
      { value: "en", title: "英语" },
    ];
    const layout = dropdownLayout({
      trigger: { x: 100, y: 120, width: 92, height: 26 },
      area: { origin: { x: 0, y: 0 }, size: { width: 1440, height: 900 } },
      owner: { origin: { x: 80, y: 80 }, size: { width: 560, height: 480 } },
      items,
      selectedIndex: 1,
      menu: false,
      popupWidth: 230,
      mac: true,
    });
    expect(layout.stride).toBe(28);
    // Must open cleanly below the trigger (120 + 26 + 6 = 152), not item-aligned over it.
    expect(layout.paneY).toBe(152);
  });

  test("SF Symbol map covers core app icons while leaving custom logo/drag-handle untouched", () => {
    for (const key of [
      "settings",
      "pin",
      "history",
      "screenshot",
      "sparkle",
      "swap",
      "speaker",
      "copy",
      "check",
      "chevron-up-down",
      "search",
      "globe",
      "plug",
      "translate",
    ]) {
      expect(Boolean(SF_SYMBOL_MAP[key])).toBe(true);
    }
    expect(SF_SYMBOL_MAP["logo"]).toBe(undefined);
    expect(SF_SYMBOL_MAP["drag-handle"]).toBe(undefined);
    setPlatformOverrideForTest({ os: "windows", version: "10.0.22631" });
    try {
      expect(sfSymbolUri("settings", 16, "#ffffff")).toBe(null);
    } finally {
      setPlatformOverrideForTest(null);
    }
  });

  test("macOS language dropdown width fits longest bilingual label without truncation", () => {
    const longest = { value: "zh-Hant", title: "繁体中文  Chinese (Traditional)" };
    const needed = optionWidth(longest, true);
    expect(needed).toBeLessThanOrEqual(288);
    const layout = dropdownLayout({
      trigger: { x: 100, y: 120, width: 92, height: 26 },
      area: { origin: { x: 0, y: 0 }, size: { width: 1440, height: 900 } },
      owner: { origin: { x: 80, y: 80 }, size: { width: 560, height: 480 } },
      items: [longest],
      selectedIndex: 0,
      menu: false,
      popupWidth: 288,
      mac: true,
    });
    expect(layout.paneWidth).toBeGreaterThanOrEqual(Math.round(needed));
  });
});
