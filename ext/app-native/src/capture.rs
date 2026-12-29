use super::*;

pub(super) fn cursor_position_impl() -> Result<String, String> {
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
    #[cfg(target_os = "macos")]
    {
        #[repr(C)]
        #[derive(Clone, Copy)]
        struct CGPoint {
            x: f64,
            y: f64,
        }
        #[link(name = "CoreGraphics", kind = "framework")]
        unsafe extern "C" {
            fn CGEventCreate(source: *const std::ffi::c_void) -> *const std::ffi::c_void;
            fn CGEventGetLocation(event: *const std::ffi::c_void) -> CGPoint;
        }
        #[link(name = "CoreFoundation", kind = "framework")]
        unsafe extern "C" {
            fn CFRelease(cf: *const std::ffi::c_void);
        }
        unsafe {
            let ev = CGEventCreate(std::ptr::null());
            if ev.is_null() {
                return Err("CGEventCreate failed".to_owned());
            }
            let pt = CGEventGetLocation(ev);
            CFRelease(ev);
            return Ok(json!({"x": pt.x.round() as i64, "y": pt.y.round() as i64}).to_string());
        }
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        Err("unsupported".to_owned())
    }
}

pub(super) static SHOT: std::sync::Mutex<Option<std::fs::File>> = std::sync::Mutex::new(None);

pub(super) fn screenshot_impl(index: i32) -> Result<String, String> {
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
    use std::io::Write;
    let path = std::env::temp_dir().join(format!("translate-shot-{}.bmp",std::process::id()));
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // FILE_FLAG_DELETE_ON_CLOSE also removes the bitmap on a process crash.
        options.custom_flags(0x04000000);
    }
    let mut slot = SHOT.lock().map_err(|_| "shot busy")?;
    slot.take();
    #[cfg(not(windows))]
    let _ = std::fs::remove_file(&path);
    let mut file = options.open(&path).map_err(|e| e.to_string())?;
    file.write_all(&bytes).map_err(|e| e.to_string())?;
    *slot = Some(file);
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

pub(super) fn crop_file_impl(path: &str, x: u32, y: u32, width: u32, height: u32) -> Result<String, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("read shot: {e}"))?;
    let image = image::load_from_memory(&bytes)
        .map_err(|e| format!("decode shot: {e}"))?
        .to_rgba8();
    crop_image_impl(image, x, y, width, height)
}

pub(super) fn crop_impl(png: &str, x: u32, y: u32, width: u32, height: u32) -> Result<String, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(png)
        .map_err(|e| format!("base64: {e}"))?;
    let image = image::load_from_memory(&bytes)
        .map_err(|e| format!("png: {e}"))?
        .to_rgba8();
    crop_image_impl(image, x, y, width, height)
}

pub(super) fn crop_image_impl(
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
    let cropped = image::imageops::crop_imm(&image, x, y, width, height).to_image();
    encode_ocr_png(cropped)
}

fn encode_ocr_png(mut cropped: image::RgbaImage) -> Result<String, String> {
    let (mut width, mut height) = (cropped.width().max(1), cropped.height().max(1));
    // OCR reads small screen text poorly; upscale tight crops toward ~1400 px wide.
    let upscale = (1400.0 / width as f32).min(3.0);
    if upscale > 1.05 {
        width = ((width as f32) * upscale) as u32;
        height = ((height as f32) * upscale) as u32;
        cropped = image::imageops::resize(&cropped, width, height, image::imageops::FilterType::Triangle);
    }
    let mut out: Vec<u8> = Vec::new();
    image::codecs::png::PngEncoder::new(&mut out)
        .write_image(cropped.as_raw(), width, height, image::ExtendedColorType::Rgba8.into())
        .map_err(|e| format!("png: {e}"))?;
    Ok(json!({
        "png": base64::engine::general_purpose::STANDARD.encode(&out),
        "width": width,
        "height": height,
    })
    .to_string())
}

#[cfg(target_os = "macos")]
static ACTIVE_CAPTURE_PID: std::sync::Mutex<Option<u32>> = std::sync::Mutex::new(None);

/// Terminates any in-flight macOS interactive `screencapture` process so a stale
/// or unfocused session can never wedge the OCR button.
pub(super) fn cancel_interactive_capture_impl() {
    #[cfg(target_os = "macos")]
    {
        if let Ok(mut slot) = ACTIVE_CAPTURE_PID.lock() {
            if let Some(pid) = slot.take() {
                let _ = std::process::Command::new("/bin/kill")
                    .args(["-TERM", &pid.to_string()])
                    .status();
            }
        }
    }
}

/// Runs macOS's native interactive screenshot selector (`/usr/sbin/screencapture -i -x`).
/// Checks live TCC Screen Recording authorization first (`CGPreflightScreenCaptureAccess`)
/// so a process started before the user granted permission reports cleanly instead of
/// hanging invisibly, and cancels any stale prior `screencapture` child first.
pub(super) fn capture_interactive_impl() -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        use std::process::{Command, Stdio};
        use std::time::{SystemTime, UNIX_EPOCH};

        #[link(name = "CoreGraphics", kind = "framework")]
        unsafe extern "C" {
            fn CGPreflightScreenCaptureAccess() -> bool;
            fn CGRequestScreenCaptureAccess() -> bool;
        }

        let granted = unsafe { CGPreflightScreenCaptureAccess() };
        if !granted {
            unsafe {
                let _ = CGRequestScreenCaptureAccess();
            }
            return Err(
                "需要「录屏与系统录音」权限：请在系统设置中勾选「翻译」；若刚刚授权，请退出并重新打开「翻译」后再试"
                    .to_owned(),
            );
        }

        cancel_interactive_capture_impl();

        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let path = std::env::temp_dir().join(format!("translate-snip-{}-{stamp}.png", std::process::id()));
        struct Guard(std::path::PathBuf);
        impl Drop for Guard {
            fn drop(&mut self) {
                let _ = std::fs::remove_file(&self.0);
            }
        }
        let _guard = Guard(path.clone());

        let child = Command::new("/usr/sbin/screencapture")
            .args(["-i", "-x", path.to_str().unwrap_or("")])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("无法启动系统截图工具: {e}"))?;
        let pid = child.id();
        if let Ok(mut slot) = ACTIVE_CAPTURE_PID.lock() {
            *slot = Some(pid);
        }

        let output = child.wait_with_output().map_err(|e| format!("截图等待失败: {e}"));
        if let Ok(mut slot) = ACTIVE_CAPTURE_PID.lock() {
            if *slot == Some(pid) {
                *slot = None;
            }
        }
        let output = output?;

        if !path.is_file() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_owned();
            if output.status.success() && stderr.is_empty() {
                return Ok(json!({"cancelled": true}).to_string());
            }
            if stderr.is_empty() {
                // Terminated cleanly via cancel_interactive_capture_impl or Esc.
                return Ok(json!({"cancelled": true}).to_string());
            }
            return Err(format!("截屏失败：{stderr}"));
        }

        let bytes = std::fs::read(&path).map_err(|e| format!("读取截图失败: {e}"))?;
        if bytes.len() < 16 {
            return Ok(json!({"cancelled": true}).to_string());
        }
        let img = image::load_from_memory(&bytes)
            .map_err(|e| format!("解析截图失败: {e}"))?
            .to_rgba8();
        return encode_ocr_png(img);
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("unsupported".to_owned())
    }
}
