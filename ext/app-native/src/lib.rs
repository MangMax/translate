//! 译光 native extension: system integration that TSX cannot reach —
//! simulated Ctrl+C for selection translation, screen capture and crop,
//! Windows OCR, and the cursor position in physical pixels. Every function
//! returns a JSON string so the TSX boundary stays small and typed.

use base64::Engine as _;
use image::ImageEncoder;
use nsh_core::prelude::*;
use serde_json::json;

mod plugins;

/// What TSX imports from `app-native`.
#[native_module("app-native")]
fn native(registry: &mut Registry) {
    registry.module::<Sys>();
}

/// System integration for selection and screenshot translation.
#[module]
pub struct Sys;

#[module]
impl Sys {
    /// Simulates a Ctrl+C keystroke in the foreground app (copies its selection).
    pub async fn send_copy() -> Result<String, String> {
        blocking(send_copy_impl).await.map_err(|e| e.to_string())?
    }

    /// The cursor position in physical pixels: `{"x":…,"y":…}`.
    pub async fn cursor_position() -> Result<String, String> {
        blocking(cursor_position_impl).await.map_err(|e| e.to_string())?
    }

    /// Captures every monitor; `index` picks one (`-1`: the one under the cursor,
    /// else the first). Writes the shot as a fixed-path BMP in %TEMP% and returns
    /// `{"file","width","height","x","y","scale","monitors":n}` — the file, not its
    /// bytes: megabytes of pixels must not cross the FFI as base64. The path never
    /// changes so the engine's decoded-image cache replaces one entry per capture
    /// instead of accumulating (a per-shot key would be a fresh cache line each
    /// time, and entries whose views went with their window are not evicted);
    /// the file is padded past a quarter of the loader's encoded-bytes budget so
    /// the encoded cache never serves the previous capture's bytes for it.
    pub async fn screenshot(index: i32) -> Result<String, String> {
        blocking(move || screenshot_impl(index)).await.map_err(|e| e.to_string())?
    }

    /// Crops a PNG (base64) to the rectangle in image pixels, returns base64 PNG.
    pub async fn crop(png: String, x: u32, y: u32, width: u32, height: u32) -> Result<String, String> {
        blocking(move || crop_impl(&png, x, y, width, height)).await.map_err(|e| e.to_string())?
    }

    /// Crops the screenshot BMP `path` (what `screenshot` wrote) to the rectangle
    /// in image pixels, returns base64 PNG — the OCR input never leaves Rust sized
    /// like the screen: only the crop crosses as base64.
    pub async fn crop_file(path: String, x: u32, y: u32, width: u32, height: u32) -> Result<String, String> {
        blocking(move || crop_file_impl(&path, x, y, width, height)).await.map_err(|e| e.to_string())?
    }

    /// Recognizes text in a PNG (base64) with Windows OCR of the user's profile
    /// languages (`lang` "auto"), or one language tag. Returns `{"text","lines","linesText"}`.
    pub async fn ocr(png: String, lang: String) -> Result<String, String> {
        blocking(move || ocr_impl(&png, &lang)).await.map_err(|e| e.to_string())?
    }

    /// The OCR language tags the system offers, JSON array of strings.
    pub async fn ocr_languages() -> Result<String, String> {
        blocking(ocr_languages_impl).await.map_err(|e| e.to_string())?
    }

    /// The system accent palette as hex colors:
    /// `{"light3","light2","light1","base","dark1","dark2","dark3"}`.
    /// WinUI's dark-theme accent fill is `light1`, its hover `light2`.
    pub async fn accent_colors() -> Result<String, String> {
        blocking(accent_colors_impl).await.map_err(|e| e.to_string())?
    }

    /// Trims the process working set (EmptyWorkingSet): pages the shell
    /// keeps only because it stays alive for fast re-summoning go back to
    /// the standby list, to fault in on demand. Runs on the hide paths;
    /// the re-summon latency cost is the page faults of whatever the next
    /// frame actually touches, which is why the caller delays it a few
    /// seconds after hiding rather than trimming mid-interaction.
    pub async fn trim_memory() -> Result<String, String> {
        blocking(trim_memory_impl).await.map_err(|e| e.to_string())?
    }

    /// Forces this process's translation window into the foreground.
    /// Windows only honors SetForegroundWindow while the process holds
    /// foreground rights, and a global hotkey's rights expire in a few
    /// hundred milliseconds — before the IPC round trip that shows the
    /// shell finishes. AttachThreadInput sidesteps the lockout entirely:
    /// it is what PowerToys Run does to open focused on every hotkey
    /// press, synthetic input included.
    /// `title` picks which of the process's windows: "翻译" for the panel,
    /// "翻译 · 截图" for the capture overlay.
    pub async fn force_foreground(title: String) -> Result<String, String> {
        blocking(move || force_foreground_impl(&title)).await.map_err(|e| e.to_string())?
    }

    /// Applies (`apply` = true, WDA_EXCLUDEFROMCAPTURE) or clears (`apply` =
    /// false, WDA_NONE) the capture exclusion on every top-level shell of
    /// this process. The affinity is temporary by design: it brackets only
    /// the capture moment itself. A permanent exclusion meant no external
    /// screenshot tool — the system's own snipping included — could ever
    /// see the app's windows at all, which is strictly worse than the
    /// half-hidden black rectangle the affinity exists to kill. Enumeration
    /// deliberately does NOT filter on visibility: a shell hidden while the
    /// affinity was on would otherwise carry it forever once re-shown.
    /// Idempotent and harmless off Windows.
    pub async fn exclude_from_capture(apply: bool) -> Result<String, String> {
        blocking(move || exclude_from_capture_impl(apply)).await.map_err(|e| e.to_string())?
    }

    /// Reads the foreground app's current selection WITHOUT touching the
    /// clipboard: UI Automation's TextPattern first (lossless, works in
    /// browsers, UWP, WinUI and standard editors), then a WM_COPY straight
    /// into the focused control (bypasses the keyboard entirely — an Alt+
    /// hotkey's release puts menu-bar apps into access-key mode where any
    /// injected ctrl+c is eaten before it can copy, measured on Windows 11
    /// Notepad). Returns `{"text","via"}`.
    pub async fn read_selection() -> Result<String, String> {
        blocking(read_selection_impl).await.map_err(|e| e.to_string())?
    }

    /// Validates a translation-plugin source in the embedded QuickJS sandbox.
    /// Returns `{"ok", "manifest", "hooks", "kind"}` or `{"ok":false,"error"}`
    /// — never throws, the install UI renders whatever comes back.
    pub async fn validate_plugin(source: String) -> Result<String, String> {
        blocking(move || plugins::validate_plugin_impl(&source))
            .await
            .map_err(|e| e.to_string())
    }

    /// Calls one hook (`transformRequest` / `transformResponse`) of one plugin
    /// with one JSON argument, inside a fresh QuickJS sandbox. Returns
    /// `{"ok":true,"result"}` / `{"ok":true,"missing":true}` /
    /// `{"ok":false,"error"}` — a hook that throws degrades gracefully and a
    /// missing one is not an error.
    pub async fn call_plugin_hook(source: String, hook: String, input_json: String) -> Result<String, String> {
        blocking(move || plugins::call_hook_impl(&source, &hook, &input_json))
            .await
            .map_err(|e| e.to_string())
    }

    /// Writes UTF-8 text to a path (parent directories created). Native code
    /// needs no capability grant — NSH's own fs module is capability-gated
    /// for embedded apps, and the plugin scan's diagnostic report must land
    /// even where the TSX fs module refuses.
    pub async fn write_file(path: String, content: String) -> Result<String, String> {
        blocking(move || {
            let p = std::path::Path::new(&path);
            if let Some(parent) = p.parent() {
                std::fs::create_dir_all(parent).map_err(|e| format!("mkdir: {e}"))?;
            }
            std::fs::write(p, content).map_err(|e| format!("write: {e}"))?;
            Ok("{\"ok\":true}".to_string())
        })
        .await
        .map_err(|e| e.to_string())?
    }

    /// Lists a directory's `.ygtplugin.js` files with their contents in one
    /// round trip: `{"files":[{"name","path","content"|"error"}…]}`.
    pub async fn list_plugins(dir: String) -> Result<String, String> {
        blocking(move || plugins::list_plugins_impl(&dir))
            .await
            .map_err(|e| e.to_string())
    }

    /// Reads one UTF-8 file, erroring as a plain string.
    pub async fn read_file(path: String) -> Result<String, String> {
        blocking(move || plugins::read_file_impl(&path))
            .await
            .map_err(|e| e.to_string())?
    }

    /// Deletes one file; a missing file is not an error.
    pub async fn delete_file(path: String) -> Result<String, String> {
        blocking(move || plugins::delete_file_impl(&path))
            .await
            .map_err(|e| e.to_string())?
    }

    /// Suppresses the implicit main shell: the legacy HWND `mount()`
    /// materializes even when the root declares only `<Window>` scenes.
    /// The framework never registers it in `Window.get`/`windows()` (both
    /// return without it — measured), so TSX cannot reach it, yet it
    /// intermittently shows at launch as a big blank white window (user-
    /// reported). The caller first retitles its REAL translation panel to
    /// `mark`, so this scan can tell the shells apart by exact title: any
    /// NshWindow still titled 翻译 is the zombie. It is hidden and parked
    /// at (-32000,-32000) at 1x1 — the minimized-window corner — so even
    /// if something shows it again later, nothing visible ever appears.
    /// Refuses to touch anything when no window carries the mark: without
    /// the mark the panel itself is indistinguishable and hiding it would
    /// kill the app's core surface.
    pub async fn suppress_zombie_shells(mark: String) -> Result<String, String> {
        blocking(move || suppress_zombie_shells_impl(&mark))
            .await
            .map_err(|e| e.to_string())?
    }
}

#[cfg(windows)]
fn trim_memory_impl() -> Result<String, String> {
    #[cfg(windows)]
    {
        use windows::Win32::System::ProcessStatus::EmptyWorkingSet;
        use windows::Win32::System::Threading::GetCurrentProcess;
        // SAFETY: both are plain calls on this process's own pseudohandle.
        let ok = unsafe { EmptyWorkingSet(GetCurrentProcess()) };
        if ok.is_err() {
            return Err("EmptyWorkingSet failed".to_string());
        }
        return Ok(json!({"trimmed": true}).to_string());
    }
    #[cfg(not(windows))]
    {
        Ok(json!({"trimmed": false, "reason": "unsupported platform"}).to_string())
    }
}

fn force_foreground_impl(wanted: &str) -> Result<String, String> {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    use windows::Win32::UI::Input::KeyboardAndMouse::{keybd_event, KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP};
    use windows::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, EnumWindows, GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId,
        IsWindowVisible, SetForegroundWindow,
    };

    let pid = std::process::id();

    unsafe extern "system" fn enum_callback(hwnd: HWND, lparam: LPARAM) -> BOOL {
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
        const VK_CONTROL: u8 = 0x11;
        // But a BARE ctrl tap is a completed tap in PowerToys FindMyMouse's
        // state machine — measured live on this machine: two of these
        // inside GetDoubleClickTime() fire the sonar spotlight, and this
        // function fires twice per summon (immediate + the 180ms focus
        // retry), which is exactly the self-pairing behind "sometimes the
        // sonar appears when the panel opens". Unlike a ctrl+c chord —
        // whose 'c' keypress instantly re-dismisses the sonar, making the
        // flash invisible — a bare tap has no follow-up key, so the
        // spotlight stays on. Masking it with a throwaway, unassigned
        // virtual key (0xE8) held across the tap dirties the tap in the
        // sonar's state machine while the ctrl still counts as input for
        // SetForegroundWindow's rights — measured: masked taps never pair,
        // in either order, while unmasked ones always do.
        const VK_UNASSIGNED_E8: u8 = 0xE8;
        keybd_event(VK_UNASSIGNED_E8, 0, KEYBD_EVENT_FLAGS(0), 0);
        keybd_event(VK_CONTROL, 0, KEYBD_EVENT_FLAGS(0), 0);
        keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, 0);
        keybd_event(VK_UNASSIGNED_E8, 0, KEYEVENTF_KEYUP, 0);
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
fn force_foreground_impl(_wanted: &str) -> Result<String, String> {
    Err("unsupported".to_owned())
}

#[cfg(windows)]
fn exclude_from_capture_impl(apply: bool) -> Result<String, String> {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowThreadProcessId, SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WDA_NONE};

    let pid = std::process::id();
    let affinity = if apply { WDA_EXCLUDEFROMCAPTURE } else { WDA_NONE };
    unsafe extern "system" fn enum_callback(hwnd: HWND, lparam: LPARAM) -> BOOL {
        use windows::Win32::UI::WindowsAndMessaging::WINDOW_DISPLAY_AFFINITY;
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

    let mut context: (u32, u32, windows::Win32::UI::WindowsAndMessaging::WINDOW_DISPLAY_AFFINITY) = (pid, 0, affinity);
    unsafe {
        let _ = EnumWindows(Some(enum_callback), LPARAM(&mut context as *mut _ as isize));
    }
    Ok(json!({"windows": context.1, "excluded": apply}).to_string())
}

#[cfg(not(windows))]
fn exclude_from_capture_impl(_apply: bool) -> Result<String, String> {
    Err("unsupported".to_owned())
}

#[cfg(windows)]
fn suppress_zombie_shells_impl(mark: &str) -> Result<String, String> {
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
        use windows::Win32::UI::WindowsAndMessaging::{
            SetWindowLongPtrW, SetWindowTextW, GetWindowLongPtrW, GWL_EXSTYLE,
        };
        use windows::core::PCWSTR;
        let empty: Vec<u16> = vec![0];
        let _ = SetWindowTextW(hwnd, PCWSTR(empty.as_ptr()));
        let exstyle = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, exstyle | 0x80); // WS_EX_TOOLWINDOW
        scan.suppressed += 1;
        scan.hwnds.push(hwnd.0 as isize);
        BOOL(1)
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
fn suppress_zombie_shells_impl(_mark: &str) -> Result<String, String> {
    Err("unsupported".to_owned())
}

#[cfg(windows)]
fn accent_colors_impl() -> Result<String, String> {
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
fn accent_colors_impl() -> Result<String, String> {
    Err("unsupported".to_owned())
}

#[cfg(windows)]
fn read_selection_impl() -> Result<String, String> {
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_APARTMENTTHREADED};
    use windows::Win32::UI::Accessibility::{CUIAutomation, IUIAutomation, UIA_TextPatternId};
    use windows::Win32::UI::Input::KeyboardAndMouse::GetFocus;
    use windows::Win32::UI::WindowsAndMessaging::{GetClassNameW, GetForegroundWindow, GetGUIThreadInfo, GetWindowThreadProcessId, SendMessageW, GUITHREADINFO, WM_COPY};

    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
    }

    // Resolve the focused HWND first: the class name decides several lanes
    // below (terminals must never see a ctrl+c, Chromium's UIA tree comes
    // up lazily), and WM_COPY needs it anyway.
    let foreground = unsafe { GetForegroundWindow() };
    let mut focus_hwnd = windows::Win32::Foundation::HWND::default();
    if !foreground.0.is_null() {
        let thread = unsafe { GetWindowThreadProcessId(foreground, None) };
        let mut info = GUITHREADINFO::default();
        info.cbSize = std::mem::size_of::<GUITHREADINFO>() as u32;
        focus_hwnd = if unsafe { GetGUIThreadInfo(thread, &mut info) }.is_ok() && !info.hwndFocus.0.is_null() {
            info.hwndFocus
        } else {
            unsafe { GetFocus() }
        };
    }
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
        const WM_COPY_WPARAM: usize = 0;
        let _ = unsafe { SendMessageW(focus_hwnd, WM_COPY, Some(windows::Win32::Foundation::WPARAM(WM_COPY_WPARAM)), None) };
        // The copy posts to the clipboard from the target's thread; give
        // it one message-pump turn before the caller polls.
        std::thread::sleep(std::time::Duration::from_millis(30));
        return Ok(json!({"text": "", "via": "wmcopy", "class": class_name, "terminal": terminal_like}).to_string());
    }
    Ok(json!({"text": "", "via": "none", "class": class_name, "terminal": terminal_like}).to_string())
}

#[cfg(not(windows))]
fn read_selection_impl() -> Result<String, String> {
    Err("unsupported".to_owned())
}

fn send_copy_impl() -> Result<String, String> {
    #[cfg(windows)]
    {
        use windows::Win32::UI::Input::KeyboardAndMouse::{keybd_event, KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP};
        // PowerToys FindMyMouse fires its sonar on two ctrl taps within
        // GetDoubleClickTime() — but its state machine resets on ANY other
        // key while ctrl is held (measured live on this machine: a ctrl+c
        // chord never pairs, in either order, with a clean tap), and even
        // when the chord's ctrl-down does fire the sonar, the 'c' an
        // instant later re-dismisses it, so the flash is invisible. The
        // killer was the force-foreground helper's BARE ctrl tap, which
        // completes a full tap with no follow-up key. Masking the chord
        // with the same unassigned 0xE8 key anyway costs nothing and keeps
        // every injection this process makes impossible to pair — the copy
        // itself is unaffected (measured: text lands on the clipboard with
        // the mask held).
        // Measured against the real thing: key holds matter. A sub-30ms
        // keypress loses the copy in some foreground apps (the keystroke
        // must outlive a message-pump turn), while anything much longer
        // delays the popup the user is waiting for. 40/70ms is what a fast
        // human chord looks like and copies reliably everywhere tested.
        const VK_CONTROL: u8 = 0x11;
        const VK_C: u8 = 0x43;
        const VK_UNASSIGNED_E8: u8 = 0xE8;
        unsafe {
            keybd_event(VK_UNASSIGNED_E8, 0, KEYBD_EVENT_FLAGS(0), 0);
            keybd_event(VK_CONTROL, 0, KEYBD_EVENT_FLAGS(0), 0);
        }
        std::thread::sleep(std::time::Duration::from_millis(40));
        unsafe {
            keybd_event(VK_C, 0, KEYBD_EVENT_FLAGS(0), 0);
        }
        std::thread::sleep(std::time::Duration::from_millis(70));
        unsafe {
            keybd_event(VK_C, 0, KEYEVENTF_KEYUP, 0);
        }
        std::thread::sleep(std::time::Duration::from_millis(15));
        unsafe {
            keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, 0);
            keybd_event(VK_UNASSIGNED_E8, 0, KEYEVENTF_KEYUP, 0);
        }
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

fn cursor_position_impl() -> Result<String, String> {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::POINT;
        use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;
        let mut point = POINT::default();
        unsafe {
            GetCursorPos(&mut point).map_err(|e| e.to_string())?;
        }
        return Ok(json!({"x": point.x, "y": point.y}).to_string());
    }
    #[cfg(not(windows))]
    {
        Err("unsupported".to_owned())
    }
}

fn screenshot_impl(index: i32) -> Result<String, String> {
    let monitors = xcap::Monitor::all().map_err(|e| format!("capture: {e}"))?;
    if monitors.is_empty() {
        return Err("no monitor".to_owned());
    }
    let mut pick = 0usize;
    if index >= 0 {
        pick = (index as usize).min(monitors.len() - 1);
    } else if let Ok(pos) = cursor_position_impl() {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&pos) {
            let cx = v["x"].as_i64().unwrap_or(0);
            let cy = v["y"].as_i64().unwrap_or(0);
            for (i, m) in monitors.iter().enumerate() {
                let (mx, my) = (m.x().unwrap_or(0) as i64, m.y().unwrap_or(0) as i64);
                let (mw, mh) = (m.width().unwrap_or(0) as i64, m.height().unwrap_or(0) as i64);
                if cx >= mx && cx < mx + mw && cy >= my && cy < my + mh {
                    pick = i;
                    break;
                }
            }
        }
    }
    let monitor = &monitors[pick];
    let image = monitor.capture_image().map_err(|e| format!("capture: {e}"))?;
    let (width, height) = (image.width(), image.height());
    // BMP over PNG: the encode is a byte shuffle instead of a compression
    // pass (a full-screen capture is hotkey latency the user feels), and the
    // size guarantee below is exact because BMP does not compress. The alpha
    // byte goes away — a screenshot is opaque, and some BMP readers distrust
    // a 32-bit bitmap's alpha channel.
    let rgb: Vec<u8> = image
        .as_raw()
        .chunks_exact(4)
        .flat_map(|px| [px[0], px[1], px[2]])
        .collect();
    drop(image);
    let mut bytes: Vec<u8> = Vec::new();
    image::codecs::bmp::BmpEncoder::new(&mut bytes)
        .write_image(&rgb, width, height, image::ExtendedColorType::Rgb8.into())
        .map_err(|e| format!("bmp: {e}"))?;
    drop(rgb);
    // The loader's encoded-bytes cache keys files by path with no mtime
    // check, and this file is overwritten at a fixed path on every capture.
    // Anything up to a quarter of its 32 MiB budget is kept, so a read of the
    // previous capture's bytes would serve forever; padding past 8.6 MiB
    // makes every capture ineligible for the cache and the bytes on disk the
    // only bytes there are. BMP readers stop at the pixel array's end, so
    // the trailing zeros decode exactly the image they follow.
    const MIN_CACHE_BYPASS: usize = 8_800_000;
    if bytes.len() < MIN_CACHE_BYPASS {
        bytes.resize(MIN_CACHE_BYPASS, 0);
    }
    let temp = std::env::var("TEMP").unwrap_or_else(|_| ".".to_owned());
    let path = format!("{temp}\\yiguang-shot.bmp");
    std::fs::write(&path, &bytes).map_err(|e| format!("write shot: {e}"))?;
    Ok(json!({
        "file": path,
        "width": width,
        "height": height,
        "x": monitor.x().unwrap_or(0),
        "y": monitor.y().unwrap_or(0),
        "scale": monitor.scale_factor().unwrap_or(1.0),
        "monitors": monitors.len(),
    })
    .to_string())
}

fn crop_file_impl(path: &str, x: u32, y: u32, width: u32, height: u32) -> Result<String, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("read shot: {e}"))?;
    let image = image::load_from_memory(&bytes)
        .map_err(|e| format!("decode shot: {e}"))?
        .to_rgba8();
    crop_image_impl(image, x, y, width, height)
}

fn crop_impl(png: &str, x: u32, y: u32, width: u32, height: u32) -> Result<String, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(png)
        .map_err(|e| format!("base64: {e}"))?;
    let image = image::load_from_memory(&bytes)
        .map_err(|e| format!("png: {e}"))?
        .to_rgba8();
    crop_image_impl(image, x, y, width, height)
}

fn crop_image_impl(
    image: image::RgbaImage,
    x: u32,
    y: u32,
    width: u32,
    height: u32,
) -> Result<String, String> {
    let x = x.min(image.width().saturating_sub(1));
    let y = y.min(image.height().saturating_sub(1));
    let width = width.min(image.width() - x).max(1);
    let height = height.min(image.height() - y).max(1);
    let mut cropped = image::imageops::crop_imm(&image, x, y, width, height).to_image();
    // OCR reads small screen text poorly; upscale tight crops toward ~1400 px wide.
    let upscale = (1400.0 / width as f32).min(3.0);
    let (mut width, mut height) = (width, height);
    if upscale > 1.05 {
        width = ((width as f32) * upscale) as u32;
        height = ((height as f32) * upscale) as u32;
        cropped = image::imageops::resize(&cropped, width, height, image::imageops::FilterType::Triangle);
    }
    let mut out: Vec<u8> = Vec::new();
    image::codecs::png::PngEncoder::new(&mut out)
        .write_image(cropped.as_raw(), width, height, image::ExtendedColorType::Rgba8.into())
        .map_err(|e| format!("png: {e}"))?;
    // Debug: keep the last crop on disk so misalignment reports have evidence.
    if cfg!(debug_assertions) {
        if let Ok(temp) = std::env::var("TEMP") {
            let _ = std::fs::write(format!("{temp}\\yiguang-crop.png"), &out);
        }
    }
    Ok(json!({
        "png": base64::engine::general_purpose::STANDARD.encode(&out),
        "width": width,
        "height": height,
    })
    .to_string())
}

fn ocr_impl(png: &str, lang: &str) -> Result<String, String> {
    #[cfg(windows)]
    {
        return windows_ocr(png, lang);
    }
    #[cfg(not(windows))]
    {
        let _ = (png, lang);
        Err("unsupported".to_owned())
    }
}

#[cfg(windows)]
fn windows_ocr(png: &str, lang: &str) -> Result<String, String> {
    use windows::Globalization::Language;
    use windows::Graphics::Imaging::{BitmapDecoder, SoftwareBitmap};
    use windows::Media::Ocr::OcrEngine;
    use windows::Storage::Streams::{DataWriter, InMemoryRandomAccessStream};

    let bytes = base64::engine::general_purpose::STANDARD
        .decode(png)
        .map_err(|e| format!("base64: {e}"))?;

    let stream = InMemoryRandomAccessStream::new().map_err(|e| e.to_string())?;
    let writer = DataWriter::CreateDataWriter(&stream).map_err(|e| e.to_string())?;
    writer.WriteBytes(&bytes).map_err(|e| e.to_string())?;
    writer.StoreAsync().map_err(|e| e.to_string())?.join().map_err(|e| e.to_string())?;
    writer.DetachStream().map_err(|e| e.to_string())?;
    stream.Seek(0).map_err(|e| e.to_string())?;

    let decoder = BitmapDecoder::CreateAsync(&stream)
        .map_err(|e| e.to_string())?
        .join()
        .map_err(|e| e.to_string())?;
    let bitmap: SoftwareBitmap = decoder
        .GetSoftwareBitmapAsync()
        .map_err(|e| e.to_string())?
        .join()
        .map_err(|e| e.to_string())?;

    let engine = if lang == "auto" || lang.is_empty() {
        OcrEngine::TryCreateFromUserProfileLanguages().map_err(|e| e.to_string())
    } else {
        let language = Language::CreateLanguage(&windows::core::HSTRING::from(lang)).map_err(|e| e.to_string())?;
        OcrEngine::TryCreateFromLanguage(&language).map_err(|e| e.to_string())
    }
    .map_err(|e| format!("ocr engine: {e}"))?;

    let result = engine
        .RecognizeAsync(&bitmap)
        .map_err(|e| e.to_string())?
        .join()
        .map_err(|e| e.to_string())?;
    let text = result.Text().map_err(|e| e.to_string())?.to_string_lossy();
    let mut lines: Vec<String> = Vec::new();
    for line in result.Lines().map_err(|e| e.to_string())? {
        lines.push(line.Text().map_err(|e| e.to_string())?.to_string_lossy());
    }
    Ok(json!({
        "text": text,
        "lines": lines,
        "linesText": lines.join("\n"),
    })
    .to_string())
}

fn ocr_languages_impl() -> Result<String, String> {
    #[cfg(windows)]
    {
        use windows::Media::Ocr::OcrEngine;
        let mut tags: Vec<String> = Vec::new();
        for language in OcrEngine::AvailableRecognizerLanguages().map_err(|e| e.to_string())? {
            tags.push(language.LanguageTag().map_err(|e| e.to_string())?.to_string_lossy());
        }
        return Ok(json!(tags).to_string());
    }
    #[cfg(not(windows))]
    {
        Ok(json!([] as Vec<String>).to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ocr_languages_lists_tags() {
        let out = ocr_languages_impl().expect("languages");
        println!("ocr languages: {out}");
    }

    #[test]
    fn ocr_reads_test_image() {
        let path = format!("{}\\ocr-test.png", std::env::var("TEMP").unwrap());
        let bytes = std::fs::read(&path).expect("run the powershell probe first to make ocr-test.png");
        let png = base64::engine::general_purpose::STANDARD.encode(&bytes);
        let out = ocr_impl(&png, "auto").expect("ocr");
        println!("ocr(auto): {out}");
        if let Ok(zh) = ocr_impl(&png, "zh-Hans") {
            println!("ocr(zh-Hans): {zh}");
        }
    }

    #[test]
    fn screenshot_captures_primary() {
        let out = screenshot_impl(-1).expect("screenshot");
        let parsed: serde_json::Value = serde_json::from_str(&out).unwrap();
        println!(
            "shot: {}x{} at ({},{}) scale {} monitors {}",
            parsed["width"], parsed["height"], parsed["x"], parsed["y"], parsed["scale"], parsed["monitors"]
        );
        assert!(parsed["width"].as_u64().unwrap() > 0);
    }

    #[test]
    fn cursor_reports_position() {
        println!("cursor: {}", cursor_position_impl().unwrap());
    }
}
