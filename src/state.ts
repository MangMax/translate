// Shared reactive state across the app's windows. All windows render from
// the one engine, so plain signals coordinate everything.
import { signal } from "nsh";
import type { MonitorShot } from "./native";

/** Text the translation window translates when it opens; empty: nothing pre-filled. */
export const transSeed = signal("");
/** The translation window's open state (drives the declarative Window). */
export const transOpen = signal(true);
/** A pinned window does not close when it loses the focus. */
export const transPinned = signal(false);
/** A notice shown instead of translation results (empty selection, failed OCR). */
export const NO_SELECTION = "未能读取选区。可重新划词，或框选屏幕上的文字。";
export const transNotice = signal<string | null>(null);
/** A fresh placement request for the translation window: where the panel
 * should land, on which display, and how. A new object every summon — the
 * identity change is what replays the placement in the window content. */
export interface TransPlacement {
  mode: "cursor" | "center";
  /** The cursor in screen points (scale-corrected). */
  x: number;
  y: number;
  /** The visible bounds of the display the cursor is on, in screen points. */
  area: { x: number; y: number; width: number; height: number };
  /** Monotonic summon counter, so repeat summons re-place even with an
   * identical cursor spot. */
  seq: number;
}
export const transPlacement = signal<TransPlacement | undefined>(undefined);
/** The screen capture in progress (shot + geometry in screen points). */
export interface CaptureState {
  shot: MonitorShot;
  copyOnly: boolean;
  /** The NSH display the overlay opens on, for fullscreen targeting. */
  displayId?: string;
  originX: number;
  originY: number;
  width: number;
  height: number;
}
export const capture = signal<CaptureState | null>(null);
/** The settings window's open state. `equals: false` because setting true
 * while it already IS true must still re-fire the open guard: the shell
 * may have been minimized or hidden by the system in the meantime (Win+D
 * minimizes everything visible), and a re-click of the gear is a fresh
 * "bring it to me" — with value equality the second set() is swallowed
 * and nothing ever happens, the exact "settings will not open" bug. */
export const settingsOpen = signal(false, { equals: false });
/** Monotonic trigger asking the settings window to jump to General -> About & Updates. */
export const settingsFocusUpdate = signal(0);
/** Hotkeys the system refused (held by another app or invalid): action label → keystroke. */
export const hotkeyErrors = signal<Record<string, string>>({});
/** Which hotkey the capture dialog is open for; while set, global hotkeys
 * stay unregistered so the captured combo cannot fire its own action. */
export const capturingHotkey = signal<"selection" | "input" | "screenshot" | "extract" | null>(null);

/** One open dropdown anywhere in the app. ComboBox popups are their own
 * transparent frameless windows (XAML Popup ShouldConstrainToRootBounds =
 * false — the list is never clipped by the owning window's edges), so the
 * surface cannot live inside the select's tree; this signal is the wire
 * between the trigger that opens it and the window that renders it. */
export interface DropdownItem {
  capability?: import("./providers/modalities").CapabilityBadge;
  value: string;
  title: string;
  disabled?: boolean;
}
export interface DropdownSpec {
  /** Identity of the opening select — the blur-close toggle guard compares
   * against it. */
  token: number;
  /** The owning window's id, for parenting. */
  ownerId: string;
  area: {origin:{x:number;y:number};size:{width:number;height:number}};
  reveal?: (index:number) => void;
  /** Where the pane's top-left corner should land on screen (points),
   * already clamped into the display, with the selected row laid over the
   * trigger for combo boxes (WinUI's item-aligned opening). */
  paneX: number;
  paneY: number;
  /** Pane content size (points), scrollbar included. */
  paneWidth: number;
  paneHeight: number;
  /** The scroll offset that keeps the selected row over the trigger when
   * the pane had to clamp. */
  scrollY: number;
  items: DropdownItem[];
  selectedIndex: number;
  /** Rows stride 37px in a ComboBox list, 42px in a MenuFlyout. */
  stride: number;
  accessibilityLabel: string;
  onSelect: (value: string) => void;
}
export const dropdownRequest = signal<DropdownSpec | null>(null);
/** The token and close time of the last blur-dismissed dropdown, so a press
 * landing on its own trigger in the same click does not reopen it. */
export const dropdownLastBlurClose: { token: number; at: number } = { token: -1, at: 0 };
/** The keyboard-highlighted row of the open dropdown, lifted into shared
 * state because the popup never takes the keyboard focus: the shell is a
 * non-activating window (XAML's input-only popup), so the navigation keys
 * land in the OWNER window's keymap, which steers the highlight here. */
export const dropdownHighlight = signal(0);

export const replacementSource = signal("");
