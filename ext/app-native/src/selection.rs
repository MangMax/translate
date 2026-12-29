use super::*;
#[cfg(windows)]
use windows::Win32::{
    Foundation::{HWND, LPARAM, POINT, WPARAM},
    System::Com::*,
    UI::{Accessibility::*, Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
};

#[cfg(windows)]
fn window_class(hwnd: HWND) -> String {
    let mut buf = [0;128];
    let n = unsafe { GetClassNameW(hwnd, &mut buf) }.max(0) as usize;
    String::from_utf16_lossy(&buf[..n])
}

#[cfg(windows)]
fn terminal(class: &str) -> bool {
    ["ConsoleWindowClass","TermControl","VimConsole","PuTTY","mintty",
     "CASCADIA_HOSTING_WINDOW_CLASS","VirtualConsoleClass","org.wezfurlong.wezterm"]
        .iter().any(|s| class.starts_with(s))
}

#[cfg(windows)]
fn focused_window(foreground: HWND, pid: &mut u32) -> HWND {
    let thread = unsafe { GetWindowThreadProcessId(foreground, Some(pid)) };
    let mut info = GUITHREADINFO { cbSize: std::mem::size_of::<GUITHREADINFO>() as u32, ..Default::default() };
    if unsafe { GetGUIThreadInfo(thread, &mut info) }.is_ok() && !info.hwndFocus.0.is_null() {
        info.hwndFocus
    } else { foreground }
}

#[cfg(windows)]
fn selection_in(auto: &IUIAutomation, mut node: IUIAutomationElement, pid: u32) -> Result<String,String> {
    // An Electron link, text run or embedded editor may own focus while
    // the containing document owns the selection. Only read selected ranges.
    unsafe {
        let walker = auto.ControlViewWalker().ok();
        for _ in 0..12 {
            if node.CurrentProcessId().ok() != Some(pid as i32) { break; }
            if node.CurrentIsPassword().is_ok_and(|b| b.as_bool()) {
                return Err("密码框不支持划词".into());
            }
            if let Ok(pattern) = node.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId) {
                if let Ok(ranges) = pattern.GetSelection() {
                    let mut text = String::new();
                    for i in 0..ranges.Length().unwrap_or(0) {
                        if let Ok(range) = ranges.GetElement(i) {
                            if let Ok(part) = range.GetText(-1) {
                                text.push_str(&String::try_from(&part).unwrap_or_default());
                            }
                        }
                    }
                    if !text.trim().is_empty() { return Ok(text.trim().to_owned()); }
                }
            }
            let Some(parent) = walker.as_ref().and_then(|w| w.GetParentElement(&node).ok()) else {break};
            node = parent;
        }
    }
    Ok(String::new())
}

#[cfg(windows)]
fn automation_text(auto: &IUIAutomation, foreground: HWND, pid:u32, point: POINT) -> Result<String,String> {
    unsafe {
        if let Ok(focused) = auto.GetFocusedElement() {
            let text = selection_in(auto,focused,pid)?;
            if !text.is_empty() {return Ok(text);}
        }
        if GetAncestor(WindowFromPoint(point), GA_ROOT) == foreground {
            if let Ok(hit) = auto.ElementFromPoint(point) {
                return selection_in(auto,hit,pid);
            }
        }
    }
    Ok(String::new())
}

#[cfg(windows)]
fn same_target(foreground: HWND, focus: HWND, pid:u32) -> bool {
    let mut current = 0;
    unsafe { GetForegroundWindow() == foreground && focused_window(foreground,&mut current) == focus && current == pid }
}

#[cfg(windows)]
pub(super) fn read_selection_impl() -> Result<String, String> {
    let foreground = unsafe { GetForegroundWindow() };
    if foreground.0.is_null() {return Err("没有前台窗口".into());}
    let mut pid = 0;
    let focus = focused_window(foreground, &mut pid);
    let mut point = POINT::default();
    let _ = unsafe { GetCursorPos(&mut point) };
    super::replacement::capture(focus);
    let class = window_class(focus);
    let parent = window_class(foreground);
    let chromium = class.starts_with("Chrome_") || parent.starts_with("Chrome_");
    let console = terminal(&class) || terminal(&parent);
    let result = |text: String, via: &str| Ok(json!({"text":text,"via":via}).to_string());

    struct Apartment(bool);
    impl Drop for Apartment {
        fn drop(&mut self) { if self.0 { unsafe {CoUninitialize()} } }
    }
    let _com = Apartment(unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok());
    let auto = unsafe { CoCreateInstance::<_, IUIAutomation>(&CUIAutomation, None, CLSCTX_INPROC_SERVER) }.ok();
    let read = || match auto.as_ref() {
        Some(a) => automation_text(a,foreground,pid,point),
        None => Ok(String::new()),
    };
    let candidate = read()?;
    if !chromium && !candidate.is_empty() {return result(candidate,"uia");}
    if !same_target(foreground,focus,pid) { return Err("原窗口或焦点已改变".into()); }

    // Chromium sometimes reports text *after* a selected inline span through
    // UIA. Prefer its own copy event. Ctrl+Insert avoids SIGINT in web terminals.
    if let Some(mut clip) = super::clipboard::Snapshot::capture() {
        if !chromium && same_target(foreground,focus,pid) && clip.unchanged() {
            let _ = unsafe { SendMessageTimeoutW(focus, WM_COPY, WPARAM(0), LPARAM(0),
                SMTO_ABORTIFHUNG, 250, None) };
            if let Some(text) = clip.wait_text(pid,120) {return result(text,"wmcopy");}
        }
        if !console {
            // Never compose Ctrl+Insert/C with the user's still-held Alt,
            // Shift, Win or Ctrl. Abort if the user switched windows or copied.
            let start = std::time::Instant::now();
            while modifiers_held() && start.elapsed().as_millis() < 1200 {
                std::thread::sleep(std::time::Duration::from_millis(12));
            }
            if !modifiers_held() && same_target(foreground,focus,pid) && clip.unchanged() {
                send_masked(Some(if chromium {0x2d} else {0x43}));
                if let Some(text) = clip.wait_text(pid,550) {
                    if !text.is_empty() {return result(text,"copy");}
                }
            }
        }
    }
    if !same_target(foreground,focus,pid) {return Err("原窗口或焦点已改变".into());}
    if !candidate.is_empty() {return result(candidate,"uia");}
    // The first UIA request starts Chromium's accessibility tree lazily.
    if chromium {return result(read()?,"uia");}
    result(String::new(),"none")
}

#[cfg(windows)]
fn modifiers_held() -> bool {
    [VK_MENU, VK_CONTROL, VK_SHIFT, VK_LWIN, VK_RWIN].iter()
        .any(|vk| unsafe {GetAsyncKeyState(vk.0 as i32)} < 0)
}

#[cfg(target_os = "macos")]
pub(super) fn read_selection_impl() -> Result<String, String> {
    use std::ffi::{c_void, CString};
    use std::io::Write;
    use std::process::{Command, Stdio};

    #[link(name = "ApplicationServices", kind = "framework")]
    unsafe extern "C" {
        fn AXUIElementCreateSystemWide() -> *const c_void;
        fn AXUIElementCopyAttributeValue(
            element: *const c_void,
            attribute: *const c_void,
            value: *mut *const c_void,
        ) -> i32;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        fn CFStringCreateWithCString(
            alloc: *const c_void,
            c_str: *const i8,
            encoding: u32,
        ) -> *const c_void;
        fn CFStringGetLength(the_string: *const c_void) -> isize;
        fn CFStringGetCString(
            the_string: *const c_void,
            buffer: *mut i8,
            buffer_size: isize,
            encoding: u32,
        ) -> bool;
        fn CFGetTypeID(cf: *const c_void) -> usize;
        fn CFStringGetTypeID() -> usize;
        fn CFRelease(cf: *const c_void);
    }
    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGEventCreateKeyboardEvent(
            source: *const c_void,
            virtual_key: u16,
            key_down: bool,
        ) -> *const c_void;
        fn CGEventSetFlags(event: *const c_void, flags: u64);
        fn CGEventPost(tap: u32, event: *const c_void);
    }

    const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
    const K_CG_HID_EVENT_TAP: u32 = 0;
    const K_CG_EVENT_FLAG_MASK_COMMAND: u64 = 0x0010_0000;
    const K_VK_ANSI_C: u16 = 8;

    unsafe fn cf_str(s: &str) -> *const c_void {
        let c = CString::new(s).unwrap();
        CFStringCreateWithCString(std::ptr::null(), c.as_ptr(), K_CF_STRING_ENCODING_UTF8)
    }

    unsafe fn ax_selected_text() -> Option<String> {
        let sys = AXUIElementCreateSystemWide();
        if sys.is_null() { return None; }
        let attr_focused = cf_str("AXFocusedUIElement");
        let mut focused: *const c_void = std::ptr::null();
        let rc1 = AXUIElementCopyAttributeValue(sys, attr_focused, &mut focused);
        CFRelease(attr_focused);
        CFRelease(sys);
        if rc1 != 0 || focused.is_null() { return None; }

        let attr_sel = cf_str("AXSelectedText");
        let mut val: *const c_void = std::ptr::null();
        let rc2 = AXUIElementCopyAttributeValue(focused, attr_sel, &mut val);
        CFRelease(attr_sel);
        CFRelease(focused);
        if rc2 != 0 || val.is_null() { return None; }

        let result = if CFGetTypeID(val) == CFStringGetTypeID() {
            let len = CFStringGetLength(val).max(0) as usize;
            let cap = len * 4 + 16;
            let mut buf = vec![0u8; cap];
            if CFStringGetCString(val, buf.as_mut_ptr() as *mut i8, cap as isize, K_CF_STRING_ENCODING_UTF8) {
                let end = buf.iter().position(|&b| b == 0).unwrap_or(buf.len());
                String::from_utf8(buf[..end].to_vec()).ok()
            } else {
                None
            }
        } else {
            None
        };
        CFRelease(val);
        result.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty())
    }

    fn pbpaste() -> String {
        Command::new("/usr/bin/pbpaste")
            .output()
            .ok()
            .filter(|o| o.status.success())
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .unwrap_or_default()
    }

    fn pbcopy(text: &str) {
        if let Ok(mut child) = Command::new("/usr/bin/pbcopy")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        {
            if let Some(mut stdin) = child.stdin.take() {
                let _ = stdin.write_all(text.as_bytes());
            }
            let _ = child.wait();
        }
    }

    if let Some(text) = unsafe { ax_selected_text() } {
        return Ok(json!({"text": text, "via": "ax"}).to_string());
    }

    // Fallback for Chromium/Electron apps where AXSelectedText may be empty:
    // snapshot pasteboard, post Cmd+C, poll briefly, and restore pasteboard.
    let previous = pbpaste();
    let sentinel = format!("__translate_sel_{}__", std::process::id());
    pbcopy(&sentinel);
    unsafe {
        let down = CGEventCreateKeyboardEvent(std::ptr::null(), K_VK_ANSI_C, true);
        let up = CGEventCreateKeyboardEvent(std::ptr::null(), K_VK_ANSI_C, false);
        if !down.is_null() && !up.is_null() {
            CGEventSetFlags(down, K_CG_EVENT_FLAG_MASK_COMMAND);
            CGEventSetFlags(up, K_CG_EVENT_FLAG_MASK_COMMAND);
            CGEventPost(K_CG_HID_EVENT_TAP, down);
            CGEventPost(K_CG_HID_EVENT_TAP, up);
        }
        if !down.is_null() { CFRelease(down); }
        if !up.is_null() { CFRelease(up); }
    }

    let mut copied = String::new();
    let start = std::time::Instant::now();
    while start.elapsed().as_millis() < 360 {
        std::thread::sleep(std::time::Duration::from_millis(25));
        let now = pbpaste();
        if now != sentinel {
            copied = now.trim().to_owned();
            break;
        }
    }
    pbcopy(&previous);

    if !copied.is_empty() {
        Ok(json!({"text": copied, "via": "copy"}).to_string())
    } else {
        Ok(json!({"text": "", "via": "none"}).to_string())
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
pub(super) fn read_selection_impl() -> Result<String,String> {Err("unsupported".into())}

// FindMyMouse treats bare Ctrl taps as a double press. Bracket both
// foreground activation and copy with an unassigned virtual key.
#[cfg(windows)]
fn masked_sequence(key: Option<u8>) -> Vec<(u8,bool)> {
    let mut steps = vec![(0xe8,false),(0x11,false)];
    if let Some(k) = key {steps.extend([(k,false),(k,true)]);}
    steps.extend([(0x11,true),(0xe8,true)]);
    steps
}

#[cfg(windows)]
pub(super) fn send_masked(key: Option<u8>) {
    let events: Vec<INPUT> = masked_sequence(key).into_iter().map(|(vk,up)| {
        let mut flags = if up {KEYEVENTF_KEYUP} else {KEYBD_EVENT_FLAGS(0)};
        if vk == 0x2d {flags |= KEYEVENTF_EXTENDEDKEY;}
        INPUT {r#type:INPUT_KEYBOARD, Anonymous:INPUT_0 {ki: KEYBDINPUT {
            wVk: VIRTUAL_KEY(vk as u16), dwFlags:flags, ..Default::default()
        }}}
    }).collect();
    unsafe {SendInput(&events,std::mem::size_of::<INPUT>() as i32);}
}

#[cfg(windows)]
#[test]
fn no_bare_ctrl_taps(){
    for key in [None,Some(0x43),Some(0x2d)] {
        let seq=masked_sequence(key);
        assert_eq!(seq[0],(0xe8,false));
        assert_eq!(seq.last(),Some(&(0xe8,true)));
        assert_eq!(seq[1],(0x11,false));
        assert_eq!(seq[seq.len()-2],(0x11,true));
        if let Some(k)=key {assert_eq!(&seq[2..4],&[(k,false),(k,true)]);}
    }
}

#[cfg(windows)]
#[test]
fn consoles_do_not_receive_copy_keystrokes() {
    for class in ["TermControl","ConsoleWindowClass","CASCADIA_HOSTING_WINDOW_CLASS","PuTTY","mintty"] {
        assert!(terminal(class));
    }
    assert!(!terminal("Chrome_RenderWidgetHostHWND"));
}
