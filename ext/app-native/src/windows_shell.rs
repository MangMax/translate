use super::*;

#[cfg(windows)]
pub(super) fn trim_memory_impl() -> Result<String, String> {
    use windows::Win32::System::ProcessStatus::EmptyWorkingSet;
    use windows::Win32::System::Threading::GetCurrentProcess;
    // SAFETY: both are plain calls on this process's own pseudohandle.
    let ok = unsafe { EmptyWorkingSet(GetCurrentProcess()) };
    if ok.is_err() {
        return Err("EmptyWorkingSet failed".to_string());
    }
    Ok(json!({"trimmed": true}).to_string())
}

#[cfg(not(windows))]
pub(super) fn trim_memory_impl() -> Result<String, String> {
    Ok(json!({"trimmed": false, "reason": "unsupported platform"}).to_string())
}

#[cfg(windows)]
pub(super) fn force_foreground_impl(wanted: &str) -> Result<String, String> {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    use windows::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, EnumWindows, GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId,
        IsWindowVisible, SetForegroundWindow,
    };

    let pid = std::process::id();

    unsafe extern "system" fn enum_callback(hwnd: HWND, lparam: LPARAM) -> BOOL {
        unsafe {
            let context = &mut *(lparam.0 as *mut (u32, HWND, *const u16, usize));
            let mut window_pid: u32 = 0;
            GetWindowThreadProcessId(hwnd, Some(&mut window_pid));
            if window_pid != context.0 || !IsWindowVisible(hwnd).as_bool() {
                return BOOL(1);
            }
            let wanted = std::slice::from_raw_parts(context.2, context.3);
            let wanted = String::from_utf16_lossy(wanted);
            let mut title = [0u16; 64];
            let len = GetWindowTextW(hwnd, &mut title);
            let title = String::from_utf16_lossy(&title[..len as usize]);
            // Exact title match: "翻译" picks the panel, "翻译 · 截图" the
            // capture overlay — the shells are deliberately titled apart so
            // this lookup is never ambiguous.
            if title == wanted {
                context.1 = hwnd;
                return BOOL(0);
            }
            BOOL(1)
        }
    }

    let wanted_wide: Vec<u16> = wanted.encode_utf16().collect();
    let mut context: (u32, HWND, *const u16, usize) = (pid, HWND::default(), wanted_wide.as_ptr(), wanted_wide.len());
    unsafe {
        let _ = EnumWindows(Some(enum_callback), LPARAM(&mut context as *mut _ as isize));
    }
    if context.1 == HWND::default() {
        return Ok(json!({"foreground": false, "reason": "no window"}).to_string());
    }
    let hwnd = context.1;
    unsafe {
        // AttachThreadInput alone is not enough: measured, windows summoned
        // without a triggering input event (e.g. the panel popping after the
        // capture drag ends — no key was pressed) still lose the focus, and
        // the blur watchdog then retracts them before the user can look.
        // SetForegroundWindow also honors the process that injected the most
        // recent input, so a modifier tap manufactures the rights the hotkey
        // would have carried. CONTROL, not MENU: a bare Alt press-and-release
        // activates the foreground app's menu bar and the Windows shell keys,
        // visibly stealing the foreground back (measured); Ctrl does neither.
        super::selection::send_masked(None);
        let current_thread = GetCurrentThreadId();
        let foreground_thread = GetWindowThreadProcessId(GetForegroundWindow(), None);
        let target_thread = GetWindowThreadProcessId(hwnd, None);
        let _ = AttachThreadInput(current_thread, foreground_thread, true);
        let _ = AttachThreadInput(current_thread, target_thread, true);
        let _ = BringWindowToTop(hwnd);
        let _ = SetForegroundWindow(hwnd);
        let _ = AttachThreadInput(current_thread, target_thread, false);
        let _ = AttachThreadInput(current_thread, foreground_thread, false);
    }
    Ok(json!({"foreground": true}).to_string())
}

#[cfg(not(windows))]
pub(super) fn force_foreground_impl(_wanted: &str) -> Result<String, String> {
    Ok(json!({"foreground": true}).to_string())
}

#[cfg(windows)]
pub(super) fn exclude_from_capture_impl(apply: bool) -> Result<String, String> {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowThreadProcessId, SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WDA_NONE};

    let pid = std::process::id();
    let affinity = if apply { WDA_EXCLUDEFROMCAPTURE } else { WDA_NONE };
    unsafe extern "system" fn enum_callback(hwnd: HWND, lparam: LPARAM) -> BOOL {
        use windows::Win32::UI::WindowsAndMessaging::WINDOW_DISPLAY_AFFINITY;
        unsafe {
            let context = &mut *(lparam.0 as *mut (u32, u32, WINDOW_DISPLAY_AFFINITY));
            let mut window_pid: u32 = 0;
            GetWindowThreadProcessId(hwnd, Some(&mut window_pid));
            // No visibility filter: the clear pass must reach hidden shells
            // too, or a window hidden while excluded would reappear still
            // invisible to every capture tool on the machine.
            if window_pid != context.0 {
                return BOOL(1);
            }
            // WDA_EXCLUDEFROMCAPTURE, not WDA_MONITOR: MONITOR blacks the
            // window out (the very rectangle this exists to kill), while
            // EXCLUDE drops it from the capture entirely — the compositor
            // renders the desktop underneath as if the window were not there.
            if SetWindowDisplayAffinity(hwnd, context.2).is_ok() {
                context.1 += 1;
            }
            BOOL(1)
        }
    }

    let mut context: (u32, u32, windows::Win32::UI::WindowsAndMessaging::WINDOW_DISPLAY_AFFINITY) = (pid, 0, affinity);
    unsafe {
        let _ = EnumWindows(Some(enum_callback), LPARAM(&mut context as *mut _ as isize));
    }
    Ok(json!({"windows": context.1, "excluded": apply}).to_string())
}

#[cfg(not(windows))]
pub(super) fn exclude_from_capture_impl(apply: bool) -> Result<String, String> {
    Ok(json!({"windows": 0, "excluded": apply}).to_string())
}

#[cfg(windows)]
pub(super) fn suppress_zombie_shells_impl(mark: &str) -> Result<String, String> {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetWindowTextW, GetWindowThreadProcessId,
        SetWindowPos, ShowWindow, HWND_BOTTOM, SW_HIDE, SWP_NOACTIVATE, SWP_NOZORDER,
    };

    let pid = std::process::id();
    let mark_wide: Vec<u16> = mark.encode_utf16().collect();

    struct Scan {
        pid: u32,
        mark_ptr: *const u16,
        mark_len: usize,
        suppress: bool,
        marked_seen: u32,
        suppressed: u32,
        hwnds: Vec<isize>,
    }

    unsafe extern "system" fn enum_callback(hwnd: HWND, lparam: LPARAM) -> BOOL {
        use windows::Win32::UI::WindowsAndMessaging::{
            SetWindowLongPtrW, SetWindowTextW, GetWindowLongPtrW, GWL_EXSTYLE,
        };
        use windows::core::PCWSTR;
        unsafe {
            let scan = &mut *(lparam.0 as *mut Scan);
            let mut window_pid: u32 = 0;
            GetWindowThreadProcessId(hwnd, Some(&mut window_pid));
            if window_pid != scan.pid {
                return BOOL(1);
            }
            let mut class_buf = [0u16; 64];
            let class_len = GetClassNameW(hwnd, &mut class_buf) as usize;
            let class_name = String::from_utf16_lossy(&class_buf[..class_len]);
            if class_name != "NshWindow" {
                return BOOL(1);
            }
            let mut title_buf = [0u16; 128];
            let title_len = GetWindowTextW(hwnd, &mut title_buf) as usize;
            let title = String::from_utf16_lossy(&title_buf[..title_len]);
            let mark = String::from_utf16_lossy(std::slice::from_raw_parts(scan.mark_ptr, scan.mark_len));
            if title == mark {
                scan.marked_seen += 1;
                return BOOL(1);
            }
            // Any OTHER shell of this process still carrying the app's plain
            // name is the implicit zombie: the declared windows all have their
            // own distinct titles (翻译 · 设置, 翻译 · 截图) or were just
            // retitled to the mark, and the dropdown surface is frameless.
            if title != "翻译" {
                return BOOL(1);
            }
            if !scan.suppress {
                // Dry-run pass: probing for the mark only. Mutating windows
                // before the mark is confirmed hides the REAL panel (the title
                // retitle can reach the HWND after this scan does — measured),
                // which bricks the app's core surface.
                return BOOL(1);
            }
            let _ = ShowWindow(hwnd, SW_HIDE);
            // Park it in the minimized-window corner at 1x1: if anything ever
            // re-shows it (the intermittency this whole dance exists for), the
            // user sees nothing on screen no matter what.
            let _ = SetWindowPos(hwnd, Some(HWND_BOTTOM), -32000, -32000, 1, 1, SWP_NOZORDER | SWP_NOACTIVATE);
            // Defang it completely: an empty title keeps it out of every
            // title-based lookup (our own force-foreground scan included), and
            // the toolwindow style removes it from the Alt+Tab switcher and
            // the taskbar even if something re-shows it — measured, a force-
            // shown parked zombie still appeared in the switcher without this.
            let empty: Vec<u16> = vec![0];
            let _ = SetWindowTextW(hwnd, PCWSTR(empty.as_ptr()));
            let exstyle = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, exstyle | 0x80); // WS_EX_TOOLWINDOW
            scan.suppressed += 1;
            scan.hwnds.push(hwnd.0 as isize);
            BOOL(1)
        }
    }

    let mut scan = Scan {
        pid,
        mark_ptr: mark_wide.as_ptr(),
        mark_len: mark_wide.len(),
        suppress: false,
        marked_seen: 0,
        suppressed: 0,
        hwnds: Vec::new(),
    };
    // The retitle reaches the HWND asynchronously — the caller's panel.set
    // and this scan travel on different queues, and measured the first pass
    // can arrive BEFORE the title does. Suppressing then would hide the
    // REAL panel together with the zombie (it did exactly that in testing,
    // bricking the panel for the process's lifetime). So the scan cannot
    // run until the mark is proven visible: retry a few times, and if it
    // never shows up, suppress NOTHING — a missed zombie is cosmetic, a
    // hidden panel is fatal.
    let mut attempts = 0u32;
    loop {
        scan.marked_seen = 0;
        unsafe {
            let _ = EnumWindows(Some(enum_callback), LPARAM(&mut scan as *mut Scan as isize));
        }
        if scan.marked_seen > 0 {
            break;
        }
        attempts += 1;
        if attempts >= 15 {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    if scan.marked_seen == 0 {
        return Ok(json!({
            "markedSeen": 0,
            "suppressed": 0,
            "aborted": "mark never appeared — nothing touched",
        })
        .to_string());
    }
    // The mark is confirmed on the panel: NOW the wet pass may suppress.
    scan.suppress = true;
    scan.marked_seen = 0;
    unsafe {
        let _ = EnumWindows(Some(enum_callback), LPARAM(&mut scan as *mut Scan as isize));
    }
    Ok(json!({
        "markedSeen": scan.marked_seen,
        "suppressed": scan.suppressed,
        "hwnds": scan.hwnds,
        "attempts": attempts + 1,
    })
    .to_string())
}

#[cfg(not(windows))]
pub(super) fn suppress_zombie_shells_impl(_mark: &str) -> Result<String, String> {
    Ok(json!({"suppressed": 0}).to_string())
}

#[cfg(windows)]
pub(super) fn accent_colors_impl() -> Result<String, String> {
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_BINARY};
    use windows::core::PCWSTR;

    let subkey: Vec<u16> = "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Accent\0"
        .encode_utf16()
        .collect();
    let value: Vec<u16> = "AccentPalette\0".encode_utf16().collect();
    let mut data = [0u8; 32];
    let mut size = data.len() as u32;
    let status = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            PCWSTR(subkey.as_ptr()),
            PCWSTR(value.as_ptr()),
            RRF_RT_REG_BINARY,
            None,
            Some(data.as_mut_ptr() as *mut _),
            Some(&mut size),
        )
    };
    if status.is_err() || size < 32 {
        return Err("no accent palette".to_owned());
    }
    let hex = |i: usize| -> String {
        // The palette stores RGBA bytes, lightest first: light3..dark3 — the
        // direct read matches what the system actually renders (verified
        // against the Settings app: light2 renders as-is, byte order RGBA).
        format!("#{:02X}{:02X}{:02X}", data[i * 4], data[i * 4 + 1], data[i * 4 + 2])
    };
    Ok(json!({
        "light3": hex(0),
        "light2": hex(1),
        "light1": hex(2),
        "base": hex(3),
        "dark1": hex(4),
        "dark2": hex(5),
        "dark3": hex(6),
    })
    .to_string())
}

#[cfg(not(windows))]
pub(super) fn accent_colors_impl() -> Result<String, String> {
    Err("unsupported".to_owned())
}
