//! 译光 native extension: system integration that TSX cannot reach —
//! simulated Ctrl+C for selection translation, screen capture and crop,
//! Windows OCR, and the cursor position in physical pixels. Every function
//! returns a JSON string so the TSX boundary stays small and typed.

use base64::Engine as _;
use image::ImageEncoder;
use nsh_core::prelude::*;
use serde_json::json;

mod plugins;
mod local_ocr;
mod ocr_models;
mod ocr;
use ocr::*;
mod capture;
use capture::*;
#[cfg(windows)] mod clipboard;
mod selection;
use selection::*;
mod windows_shell;
use windows_shell::*;
mod privacy;
mod speech;
#[cfg(windows)] mod replacement;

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
    /// Stops any previous SAPI utterance and returns the next generation.
    pub fn stop_speech() -> u32 {
        speech::GENERATION.fetch_add(1, std::sync::atomic::Ordering::SeqCst).wrapping_add(1)
    }
    /// Play mono signed 16-bit PCM without writing synthesized speech to disk.
    pub async fn play_pcm(data: String, rate: u32, ticket: u32) -> Result<String, String> {
        blocking(move || speech::play_pcm(data, rate, ticket)).await.map_err(|e|e.to_string())?
    }
    /// Speaks locally in a worker thread.
    pub async fn speak_local(text: String, tag: String, ticket:u32) -> Result<String,String> {
        blocking(move || speech::play(text,tag,ticket)).await.map_err(|e|e.to_string())?
    }
    /// Replaces only a previously captured and revalidated Win32 selection.
    pub async fn replace_selection(original:String, value:String) -> Result<String,String>{
        #[cfg(windows)]
        return blocking(move||replacement::replace(original,value)).await.map_err(|e|e.to_string())?;
        #[cfg(not(windows))]
        Err("unsupported".into())
    }
    /// Reads a dropped local raster file. Network shares and oversized files are excluded.
    pub async fn read_image_file(path:String) -> Result<String,String>{
        blocking(move||{
            let p=std::path::Path::new(&path);
            let local=matches!(p.components().next(),Some(std::path::Component::Prefix(prefix)) if matches!(prefix.kind(), std::path::Prefix::Disk(_)));
            if !local || !p.is_absolute() {return Err("请选择本机图片".to_string());}
            let meta=std::fs::metadata(p).map_err(|e|e.to_string())?;
            if !meta.is_file() || meta.len()>12*1024*1024 {return Err("图片过大".into());}
            let data=std::fs::read(p).map_err(|e|e.to_string())?;
            if !(data.starts_with(b"\x89PNG") || data.starts_with(b"\xff\xd8\xff") || data.starts_with(b"BM")) {return Err("仅支持 PNG、JPEG、BMP".into());}
            Ok(base64::engine::general_purpose::STANDARD.encode(data))
        }).await.map_err(|e|e.to_string())?
    }

    /// Protects or opens provider fields using the current Windows account.
    pub async fn protect(value: String, decrypt: bool) -> Result<String,String> {
        blocking(move || privacy::protect(value, decrypt)).await.map_err(|e| e.to_string())?
    }
    /// Distinguishes copies even when text is unchanged.
    pub fn clipboard_version() -> u32 {
        #[cfg(windows)]
        unsafe { return windows::Win32::System::DataExchange::GetClipboardSequenceNumber(); }
        #[cfg(not(windows))]
        0
    }
    /// Check whether the foreground window or clipboard still belongs to the source process.
    pub fn copy_owner(pid: u32, foreground: bool) -> bool {
        #[cfg(windows)]
        { return clipboard::same_process(pid, foreground); }
        #[cfg(not(windows))]
        false
    }

    /// Restore plain text under the clipboard lock only for the expected sequence.
    pub fn restore_text(version: u32, text: String) -> bool {
        #[cfg(windows)]
        { return clipboard::restore(version, &text); }
        #[cfg(not(windows))]
        false
    }

    /// Closes the temporary screen image.
    pub fn release_shot() {
        SHOT.lock().unwrap_or_else(|e| e.into_inner()).take();
    }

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

    /// Only checks local files. Network access requires an explicit install call.
    pub async fn small_ocr_ready() -> Result<bool, String> {
        blocking(ocr_models::ready).await.map_err(|e| e.to_string())
    }
    pub async fn install_small_ocr() -> Result<(), String> {
        blocking(ocr_models::install).await.map_err(|e| e.to_string())?
    }
    pub fn small_ocr_progress() -> u32 {
        ocr_models::progress()
    }
    pub fn cancel_small_ocr() {
        ocr_models::cancel()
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
        let image = image::RgbaImage::from_pixel(120,60,image::Rgba([255,255,255,255]));
        let raw = crop_image_impl(image,0,0,100,50).unwrap();
        let result: serde_json::Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(result["width"],300);
        if ocr_languages_impl().unwrap_or_default().len() > 2 {
            let out = ocr_impl(result["png"].as_str().unwrap(),"auto").unwrap();
            assert!(out.contains("linesText"));
        }
    }

    #[test]
    fn shot_file_is_released() {
        let path = std::env::temp_dir().join(format!("yiguang-test-{}.bmp",std::process::id()));
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            opts.custom_flags(0x04000000);
        }
        *SHOT.lock().unwrap()=Some(opts.open(&path).unwrap());
        std::fs::read(&path).unwrap();
        Sys::release_shot();
        #[cfg(windows)] assert!(!path.exists());
        #[cfg(not(windows))] std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn cursor_reports_position() {
        println!("cursor: {}", cursor_position_impl().unwrap());
    }
}
