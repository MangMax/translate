use windows::{
    core::w,
    Win32::{
        Foundation::{GlobalFree, HANDLE},
        System::{DataExchange::*, Memory::*},
        UI::WindowsAndMessaging::*,
    },
};

pub fn same_process(pid: u32, foreground: bool) -> bool {
    unsafe {
        let window = if foreground {
            GetForegroundWindow()
        } else {
            GetClipboardOwner().unwrap_or_default()
        };
        let mut actual = 0;
        GetWindowThreadProcessId(window, Some(&mut actual));
        pid != 0 && actual == pid
    }
}

// Test the clipboard sequence while holding the clipboard lock so a copy
// in another app can never land between the final check and the write.
pub fn restore(version: u32, text: &str) -> bool {
    if version == 0 || text.is_empty() || text.contains('\0') {
        return false;
    }
    let bytes: Vec<u16> = text.encode_utf16().chain([0]).collect();
    unsafe {
        let Ok(window) = CreateWindowExW(
            WINDOW_EX_STYLE::default(), w!("STATIC"), w!(""), WINDOW_STYLE::default(),
            0, 0, 0, 0, Some(HWND_MESSAGE), None, None, None,
        ) else { return false };
        let written = if OpenClipboard(Some(window)).is_ok() {
            let mut transferred = false;
            if GetClipboardSequenceNumber() == version {
                if let Ok(memory) = GlobalAlloc(GMEM_MOVEABLE, bytes.len() * 2) {
                    let pointer = GlobalLock(memory).cast::<u16>();
                    if !pointer.is_null() {
                        pointer.copy_from_nonoverlapping(bytes.as_ptr(), bytes.len());
                        let _ = GlobalUnlock(memory);
                        const CF_UNICODETEXT: u32 = 13;
                        transferred = EmptyClipboard().is_ok()
                            && SetClipboardData(CF_UNICODETEXT, Some(HANDLE(memory.0))).is_ok();
                    }
                    if !transferred {
                        let _ = GlobalFree(Some(memory));
                    }
                }
            }
            let _ = CloseClipboard();
            transferred
        } else { false };
        let _ = DestroyWindow(window);
        written
    }
}
