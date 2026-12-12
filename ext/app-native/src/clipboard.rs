//! One copy operation, bound to a foreground process and a clipboard sequence.
//! Never clear the clipboard to detect a copy: copying the same text is valid.
use std::{ptr, time::Duration};
use windows::{
    core::w,
    Win32::{
        Foundation::{GlobalFree, HANDLE, HGLOBAL},
        System::{DataExchange::*, Memory::*},
        UI::WindowsAndMessaging::*,
    },
};

const UNICODE: u32 = 13;
const LIMIT: usize = 64 * 1024 * 1024;

struct Block(HGLOBAL);
impl Drop for Block {
    fn drop(&mut self) { unsafe { let _ = GlobalFree(Some(self.0)); } }
}

struct Locked(windows::Win32::Foundation::HWND);
impl Locked {
    fn open() -> Option<Self> {
        unsafe {
            let hwnd = CreateWindowExW(
                WINDOW_EX_STYLE::default(), w!("STATIC"), w!(""), WINDOW_STYLE::default(),
                0, 0, 0, 0, Some(HWND_MESSAGE), None, None, None,
            ).ok()?;
            if OpenClipboard(Some(hwnd)).is_err() {
                let _ = DestroyWindow(hwnd);
                return None;
            }
            Some(Self(hwnd))
        }
    }
}
impl Drop for Locked {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseClipboard();
            let _ = DestroyWindow(self.0);
        }
    }
}

fn with_data<T>(format: u32, limit: usize, read: impl FnOnce(&[u8]) -> Option<T>) -> Option<T> {
    unsafe {
        let handle = HGLOBAL(GetClipboardData(format).ok()?.0);
        let len = GlobalSize(handle);
        if len == 0 || len > limit { return None; }
        let p = GlobalLock(handle).cast::<u8>();
        if p.is_null() { return None; }
        let result = read(std::slice::from_raw_parts(p, len));
        let _ = GlobalUnlock(handle);
        result
    }
}

pub struct Snapshot {
    version: u32,
    formats: Vec<(u32, Block)>,
}

fn is_our_copy(initial: u32, current: u32, source: u32, owner: u32) -> bool {
    current != 0 && initial != current && source != 0 && owner == source
}

impl Snapshot {
    pub fn capture() -> Option<Self> {
        let _lock = Locked::open()?;
        let mut budget = LIMIT;
        let mut formats = Vec::new();
        let mut format = 0;
        // Materialize a bounded snapshot before sending any input. Windows
        // regenerates the legacy text and bitmap aliases from Unicode and DIB.
        let count = unsafe { CountClipboardFormats() };
        if !(0..=128).contains(&count) { return None; }
        for _ in 0..count {
            format = unsafe { EnumClipboardFormats(format) };
            match format {
                1 | 7 | 16 if unsafe { IsClipboardFormatAvailable(UNICODE) }.is_ok() => continue,
                2 | 17 if unsafe { IsClipboardFormatAvailable(8) }.is_ok() => continue,
                1 | 7 | 8 | 13 | 15 | 16 | 17 | 0xc000..=0xffff => (),
                _ => return None, // unknown handle semantics: use UIA only
            }
            let block = with_data(format, budget, |data| unsafe {
                let block = Block(GlobalAlloc(GMEM_MOVEABLE, data.len()).ok()?);
                let dest = GlobalLock(block.0).cast::<u8>();
                if dest.is_null() { return None; }
                ptr::copy_nonoverlapping(data.as_ptr(), dest, data.len());
                let _ = GlobalUnlock(block.0);
                budget -= data.len();
                Some(block)
            })?;
            formats.push((format,block));
        }
        if count > 0 && formats.is_empty() {return None;}
        Some(Self { version: unsafe { GetClipboardSequenceNumber() }, formats })
    }

    pub fn unchanged(&self) -> bool {
        unsafe { GetClipboardSequenceNumber() == self.version }
    }

    pub fn wait_text(&mut self, source: u32, timeout: u64) -> Option<String> {
        let start = std::time::Instant::now();
        while start.elapsed().as_millis() < timeout as u128 {
            if !self.unchanged() {
                if let Some(text) = self.take_text(source) { return Some(text); }
            }
            std::thread::sleep(Duration::from_millis(12));
        }
        None
    }

    fn take_text(&mut self, source: u32) -> Option<String> {
        let _lock = Locked::open()?;
        unsafe {
            let mut owner = 0;
            GetWindowThreadProcessId(GetClipboardOwner().ok()?, Some(&mut owner));
            let version = GetClipboardSequenceNumber();
            if !is_our_copy(self.version, version, source, owner) { return None; }
            let text = with_data(UNICODE, LIMIT, |data| {
                let units = data.chunks_exact(2).map(|c|u16::from_le_bytes([c[0],c[1]]))
                    .take_while(|c|*c != 0).collect::<Vec<_>>();
                String::from_utf16(&units).ok()
            })?;
            // Check, read and restore under a single lock. Never overwrite
            // another app's later copy, even if it contains the same string.
            if GetClipboardSequenceNumber() == version && EmptyClipboard().is_ok() {
                for (format, block) in self.formats.drain(..) {
                    if SetClipboardData(format, Some(HANDLE(block.0.0))).is_ok() {
                        std::mem::forget(block);
                    }
                }
            }
            Some(text.trim().to_owned())
        }
    }
}

#[test]
fn reject_stale_or_unrelated_clipboard_writes() {
    assert!(is_our_copy(5,6,77,77));
    assert!(!is_our_copy(5,5,77,77));
    assert!(!is_our_copy(5,6,77,78));
    assert!(!is_our_copy(5,6,0,0));
    assert!(!is_our_copy(5,0,77,77));
}
