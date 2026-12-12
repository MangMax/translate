use super::*;

#[cfg(windows)]
pub(super) fn read_selection_impl() -> Result<String, String> {
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_APARTMENTTHREADED};
    use windows::Win32::UI::Accessibility::{CUIAutomation, IUIAutomation, UIA_TextPatternId};
    use windows::Win32::UI::Input::KeyboardAndMouse::GetFocus;
    use windows::Win32::UI::WindowsAndMessaging::{GetClassNameW, GetForegroundWindow, GetGUIThreadInfo, GetWindowThreadProcessId, SendMessageTimeoutW, SMTO_ABORTIFHUNG, GUITHREADINFO, WM_COPY};

    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
    }

    // Resolve the focused HWND first: the class name decides several lanes
    // below (terminals must never see a ctrl+c, Chromium's UIA tree comes
    // up lazily), and WM_COPY needs it anyway.
    let foreground = unsafe { GetForegroundWindow() };
    let mut pid = 0u32;
    let mut focus_hwnd = windows::Win32::Foundation::HWND::default();
    if !foreground.0.is_null() {
        let thread = unsafe { GetWindowThreadProcessId(foreground, Some(&mut pid)) };
        let mut info = GUITHREADINFO::default();
        info.cbSize = std::mem::size_of::<GUITHREADINFO>() as u32;
        focus_hwnd = if unsafe { GetGUIThreadInfo(thread, &mut info) }.is_ok() && !info.hwndFocus.0.is_null() {
            info.hwndFocus
        } else {
            unsafe { GetFocus() }
        };
    }
    super::replacement::capture(focus_hwnd);
    let mut class_buf = [0u16; 128];
    let class_len = if focus_hwnd.0.is_null() {
        0
    } else {
        unsafe { GetClassNameW(focus_hwnd, &mut class_buf) as usize }
    };
    let class_name = String::from_utf16_lossy(&class_buf[..class_len]);
    // Console hosts treat ctrl+c as SIGINT, not copy: the caller must never
    // escalate to the injected chord for them. Measured class names: the
    // console window itself is ConsoleWindowClass, Windows Terminal's inner
    // control is TermControl; both copy with their own chords only when a
    // selection exists, a state we cannot probe from here.
    let terminal_like = class_name.starts_with("ConsoleWindowClass")
        || class_name.starts_with("TermControl")
        || class_name.starts_with("VimConsole")
        || class_name.starts_with("PuTTY")
        || class_name.starts_with("mintty");
    // Chromium exposes UIA TextPattern, but lazily: the accessibility tree
    // is built on first demand and the first query can race it empty, so
    // Chromium-classed focus targets get retries with settling delays.
    let chromium_like = class_name.starts_with("Chrome_RenderWidgetHost");

    // Path 1: UI Automation TextPattern on the focused element. Works while
    // the selection is alive, no clipboard at all. In the menu-mode
    // aftermath the focus sits on a MenuBarItem and the editor's selection
    // is already gone, so this cleanly yields empty instead of garbage.
    let uia_deadlines: &[u64] = if chromium_like { &[0, 140, 300] } else { &[0] };
    let mut waited = 0u64;
    for (index, deadline) in uia_deadlines.iter().enumerate() {
        if index > 0 {
            let extra = deadline.saturating_sub(waited);
            if extra > 0 {
                std::thread::sleep(std::time::Duration::from_millis(extra));
                waited = *deadline;
            }
        }
        let mut found = String::new();
        if let Ok(auto) = unsafe { CoCreateInstance::<_, IUIAutomation>(&CUIAutomation, None, CLSCTX_ALL) } {
            if let Ok(focused) = unsafe { auto.GetFocusedElement() } {
                if let Ok(pattern) = unsafe { focused.GetCurrentPatternAs::<windows::Win32::UI::Accessibility::IUIAutomationTextPattern>(UIA_TextPatternId) } {
                    if let Ok(ranges) = unsafe { pattern.GetSelection() } {
                        let count = unsafe { ranges.Length() }.unwrap_or(0);
                        for i in 0..count {
                            if let Ok(range) = unsafe { ranges.GetElement(i) } {
                                if let Ok(part) = unsafe { range.GetText(-1) } {
                                    found.push_str(&String::try_from(&part).unwrap_or_default());
                                }
                            }
                        }
                    }
                }
            }
        }
        let found = found.trim().to_string();
        if !found.is_empty() {
            return Ok(json!({"text": found, "via": "uia", "class": class_name}).to_string());
        }
    }

    // Path 2: WM_COPY into the focused control. No keyboard involved, so
    // the access-key menu mode cannot intercept it. It only lands where the
    // control honors WM_COPY (edit/richedit-derived classes); an unchanged
    // clipboard afterwards is the caller's signal to escalate to the
    // injected ctrl+c, except for terminals where that chord interrupts.
    if !focus_hwnd.0.is_null() {
        if unsafe { GetForegroundWindow() } != foreground {
            return Err("原窗口已改变".into());
        }
        let _ = unsafe {
            SendMessageTimeoutW(
                focus_hwnd, WM_COPY, windows::Win32::Foundation::WPARAM(0),
                windows::Win32::Foundation::LPARAM(0), SMTO_ABORTIFHUNG, 400, None,
            )
        };
        // The copy posts to the clipboard from the target's thread; give
        // it one message-pump turn before the caller polls.
        std::thread::sleep(std::time::Duration::from_millis(30));
        return Ok(json!({"text": "", "via": "wmcopy", "class": class_name, "terminal": terminal_like, "pid": pid}).to_string());
    }
    Ok(json!({"text": "", "via": "none", "class": class_name, "terminal": terminal_like, "pid": pid}).to_string())
}

#[cfg(not(windows))]
pub(super) fn read_selection_impl() -> Result<String, String> {
    Err("unsupported".to_owned())
}

pub(super) fn send_copy_impl() -> Result<String, String> {
    #[cfg(windows)]
    {
        send_masked(true);
        return Ok(json!({"ok": true}).to_string());
    }
    #[cfg(not(windows))]
    {
        use enigo::{Direction, Enigo, Key, Keyboard, Settings};
        let mut enigo = Enigo::new(&Settings::default()).map_err(|e| format!("enigo: {e:?}"))?;
        enigo.key(Key::Control, Direction::Press).map_err(|e| e.to_string())?;
        std::thread::sleep(std::time::Duration::from_millis(25));
        enigo.key(Key::Unicode('c'), Direction::Click).map_err(|e| e.to_string())?;
        std::thread::sleep(std::time::Duration::from_millis(10));
        enigo.key(Key::Control, Direction::Release).map_err(|e| e.to_string())?;
    }
    Ok(json!({"ok": true}).to_string())
}

// FindMyMouse treats bare Ctrl taps as a double press. Bracket both
// focus and copy with an unassigned VK. Only copy needs key dwell time.
#[cfg(windows)]
fn masked_sequence(copy:bool) -> Vec<(u8,bool,u64)> {
    let mut steps=vec![(0xe8,false,0),(0x11,false,0)];
    if copy {steps.extend([(0x43,false,40),(0x43,true,70)]);}
    steps.extend([(0x11,true,if copy {15}else{0}),(0xe8,true,0)]);
    steps
}

#[cfg(windows)]
pub(super) fn send_masked(copy:bool) {
    use windows::Win32::UI::Input::KeyboardAndMouse::{keybd_event,KEYBD_EVENT_FLAGS,KEYEVENTF_KEYUP};
    for (key,up,delay) in masked_sequence(copy){
        if delay>0 {std::thread::sleep(std::time::Duration::from_millis(delay));}
        unsafe {keybd_event(key,0,if up {KEYEVENTF_KEYUP}else{KEYBD_EVENT_FLAGS(0)},0);}
    }
}

#[cfg(windows)]
#[test]
fn no_bare_ctrl_taps(){
    for copy in [false,true] {
        let seq=masked_sequence(copy);
        assert_eq!(seq[0],(0xe8,false,0));
        assert_eq!(seq.last(),Some(&(0xe8,true,0)));
        assert_eq!(seq[1].0,0x11);
        assert_eq!(seq[seq.len()-2].0,0x11);
        assert_eq!(seq.iter().filter(|s|s.0==0x43).count(),if copy {2}else{0});
    }
}
