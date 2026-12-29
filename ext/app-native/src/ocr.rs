use super::*;

pub(super) fn ocr_impl(png: &str, lang: &str) -> Result<String, String> {
    if let Some(size) = lang.strip_prefix("paddle:") {
        return super::local_ocr::recognize(png, size);
    }
    #[cfg(windows)]
    {
        return windows_ocr(png, lang);
    }
    #[cfg(target_os = "macos")]
    {
        return macos_vision_ocr(png, lang);
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = (png, lang);
        Err("unsupported".to_owned())
    }
}

#[cfg(target_os = "macos")]
fn macos_vision_ocr(png: &str, lang: &str) -> Result<String, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(png)
        .map_err(|e| format!("base64: {e}"))?;
    match macos_vision_ocr_native(&bytes, lang) {
        Ok(res) => Ok(res),
        Err(native_err) => macos_vision_ocr_swift(&bytes, lang)
            .map_err(|swift_err| format!("{native_err}; fallback: {swift_err}")),
    }
}

/// Direct Objective-C FFI into Apple's `Vision.framework` (`VNRecognizeTextRequest`).
/// Runs in-process in ~80ms with zero subprocess cold start and no Xcode CLT requirement.
#[cfg(target_os = "macos")]
fn macos_vision_ocr_native(bytes: &[u8], lang: &str) -> Result<String, String> {
    use std::ffi::{c_char, c_void, CStr, CString};

    #[link(name = "objc", kind = "dylib")]
    unsafe extern "C" {
        fn objc_getClass(name: *const c_char) -> *mut c_void;
        fn sel_registerName(name: *const c_char) -> *mut c_void;
        fn objc_msgSend();
        fn objc_autoreleasePoolPush() -> *mut c_void;
        fn objc_autoreleasePoolPop(pool: *mut c_void);
    }

    #[link(name = "Foundation", kind = "framework")]
    unsafe extern "C" {}
    #[link(name = "Vision", kind = "framework")]
    unsafe extern "C" {}

    type Id = *mut c_void;
    type Sel = *mut c_void;

    unsafe fn cls(name: &str) -> Id {
        unsafe {
            let c = CString::new(name).unwrap();
            objc_getClass(c.as_ptr())
        }
    }
    unsafe fn sel(name: &str) -> Sel {
        unsafe {
            let c = CString::new(name).unwrap();
            sel_registerName(c.as_ptr())
        }
    }
    unsafe fn msg0(obj: Id, s: Sel) -> Id {
        unsafe {
            let f: unsafe extern "C" fn(Id, Sel) -> Id = std::mem::transmute(objc_msgSend as *const ());
            f(obj, s)
        }
    }
    unsafe fn msg1_id(obj: Id, s: Sel, a: Id) -> Id {
        unsafe {
            let f: unsafe extern "C" fn(Id, Sel, Id) -> Id = std::mem::transmute(objc_msgSend as *const ());
            f(obj, s, a)
        }
    }
    unsafe fn msg2_id(obj: Id, s: Sel, a: Id, b: Id) -> Id {
        unsafe {
            let f: unsafe extern "C" fn(Id, Sel, Id, Id) -> Id = std::mem::transmute(objc_msgSend as *const ());
            f(obj, s, a, b)
        }
    }
    unsafe fn ns_string(s: &str) -> Id {
        unsafe {
            let c = CString::new(s).unwrap();
            let f: unsafe extern "C" fn(Id, Sel, *const c_char) -> Id = std::mem::transmute(objc_msgSend as *const ());
            f(cls("NSString"), sel("stringWithUTF8String:"), c.as_ptr())
        }
    }

    unsafe {
        let pool = objc_autoreleasePoolPush();
        let outcome = (|| -> Result<String, String> {
            let data_fn: unsafe extern "C" fn(Id, Sel, *const u8, usize) -> Id =
                std::mem::transmute(objc_msgSend as *const ());
            let ns_data = data_fn(cls("NSData"), sel("dataWithBytes:length:"), bytes.as_ptr(), bytes.len());
            if ns_data.is_null() {
                return Err("NSData 创建失败".to_owned());
            }

            let empty_dict = msg0(cls("NSDictionary"), sel("dictionary"));
            let release: unsafe extern "C" fn(Id, Sel) =
                std::mem::transmute(objc_msgSend as *const ());
            let handler_alloc = msg0(cls("VNImageRequestHandler"), sel("alloc"));
            if handler_alloc.is_null() {
                return Err("Vision 框架不可用".to_owned());
            }
            let handler = msg2_id(handler_alloc, sel("initWithData:options:"), ns_data, empty_dict);
            if handler.is_null() {
                return Err("VNImageRequestHandler 初始化失败".to_owned());
            }

            let req_alloc = msg0(cls("VNRecognizeTextRequest"), sel("alloc"));
            let req = msg0(req_alloc, sel("init"));
            if req.is_null() {
                release(handler, sel("release"));
                return Err("VNRecognizeTextRequest 初始化失败".to_owned());
            }

            // VNRequestTextRecognitionLevelAccurate = 0
            let set_level: unsafe extern "C" fn(Id, Sel, isize) =
                std::mem::transmute(objc_msgSend as *const ());
            set_level(req, sel("setRecognitionLevel:"), 0);

            let set_bool: unsafe extern "C" fn(Id, Sel, i8) =
                std::mem::transmute(objc_msgSend as *const ());
            set_bool(req, sel("setUsesLanguageCorrection:"), 1);

            if lang != "auto" && !lang.is_empty() {
                let arr = msg1_id(cls("NSArray"), sel("arrayWithObject:"), ns_string(lang));
                let set_languages: unsafe extern "C" fn(Id, Sel, Id) =
                    std::mem::transmute(objc_msgSend as *const ());
                set_languages(req, sel("setRecognitionLanguages:"), arr);
            } else {
                set_bool(req, sel("setAutomaticallyDetectsLanguage:"), 1);
            }

            let requests = msg1_id(cls("NSArray"), sel("arrayWithObject:"), req);
            let mut err: Id = std::ptr::null_mut();
            let perform: unsafe extern "C" fn(Id, Sel, Id, *mut Id) -> i8 =
                std::mem::transmute(objc_msgSend as *const ());
            let ok = perform(handler, sel("performRequests:error:"), requests, &mut err);

            let mut lines: Vec<String> = Vec::new();
            if ok != 0 {
                let results = msg0(req, sel("results"));
                if !results.is_null() {
                    let count_fn: unsafe extern "C" fn(Id, Sel) -> usize =
                        std::mem::transmute(objc_msgSend as *const ());
                    let item_fn: unsafe extern "C" fn(Id, Sel, usize) -> Id =
                        std::mem::transmute(objc_msgSend as *const ());
                    let utf8_fn: unsafe extern "C" fn(Id, Sel) -> *const c_char =
                        std::mem::transmute(objc_msgSend as *const ());
                    let count = count_fn(results, sel("count"));
                    for i in 0..count {
                        let obs = item_fn(results, sel("objectAtIndex:"), i);
                        if obs.is_null() {
                            continue;
                        }
                        let cands = item_fn(obs, sel("topCandidates:"), 1);
                        if cands.is_null() {
                            continue;
                        }
                        let top = msg0(cands, sel("firstObject"));
                        if top.is_null() {
                            continue;
                        }
                        let ns_str = msg0(top, sel("string"));
                        if ns_str.is_null() {
                            continue;
                        }
                        let cstr = utf8_fn(ns_str, sel("UTF8String"));
                        if !cstr.is_null() {
                            if let Ok(text) = CStr::from_ptr(cstr).to_str() {
                                if !text.is_empty() {
                                    lines.push(text.to_owned());
                                }
                            }
                        }
                    }
                }
            }

            let err_msg = if ok == 0 && !err.is_null() {
                let desc = msg0(err, sel("localizedDescription"));
                let utf8_fn: unsafe extern "C" fn(Id, Sel) -> *const c_char =
                    std::mem::transmute(objc_msgSend as *const ());
                let cstr = if !desc.is_null() { utf8_fn(desc, sel("UTF8String")) } else { std::ptr::null() };
                if !cstr.is_null() {
                    CStr::from_ptr(cstr).to_string_lossy().into_owned()
                } else {
                    "Vision 请求失败".to_owned()
                }
            } else {
                String::new()
            };

            release(req, sel("release"));
            release(handler, sel("release"));

            if ok == 0 {
                return Err(format!("macOS Vision OCR 失败: {err_msg}"));
            }
            Ok(json!({
                "text": lines.join(" "),
                "lines": lines,
                "linesText": lines.join("\n"),
            })
            .to_string())
        })();
        objc_autoreleasePoolPop(pool);
        outcome
    }
}

#[cfg(target_os = "macos")]
fn macos_vision_ocr_swift(bytes: &[u8], lang: &str) -> Result<String, String> {
    use std::io::Write;
    use std::process::Command;

    let path = std::env::temp_dir().join(format!("translate-vision-{}.png", std::process::id()));
    struct Guard(std::path::PathBuf);
    impl Drop for Guard {
        fn drop(&mut self) { let _ = std::fs::remove_file(&self.0); }
    }
    let _guard = Guard(path.clone());
    let mut file = std::fs::File::create(&path).map_err(|e| e.to_string())?;
    file.write_all(bytes).map_err(|e| e.to_string())?;
    drop(file);

    const SCRIPT: &str = r#"
import Foundation
import Vision
let imgPath = CommandLine.arguments[1]
let langArg = CommandLine.arguments[2]
let url = URL(fileURLWithPath: imgPath)
let req = VNRecognizeTextRequest()
req.recognitionLevel = .accurate
req.usesLanguageCorrection = true
if langArg != "auto" && !langArg.isEmpty {
    req.recognitionLanguages = [langArg]
} else {
    req.automaticallyDetectsLanguage = true
}
let handler = VNImageRequestHandler(url: url, options: [:])
try handler.perform([req])
let lines = (req.results ?? []).compactMap { $0.topCandidates(1).first?.string }
let payload: [String: Any] = ["text": lines.joined(separator: " "), "lines": lines, "linesText": lines.joined(separator: "\n")]
let data = try JSONSerialization.data(withJSONObject: payload, options: [])
FileHandle.standardOutput.write(data)
"#;

    let output = Command::new("/usr/bin/swift")
        .args(["-e", SCRIPT, path.to_str().unwrap_or(""), lang])
        .output()
        .map_err(|e| format!("Vision OCR 启动失败: {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("macOS Vision OCR 失败: {}", stderr.trim()));
    }
    String::from_utf8(output.stdout).map_err(|e| e.to_string())
}

#[cfg(windows)]
pub(super) fn windows_ocr(png: &str, lang: &str) -> Result<String, String> {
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

pub(super) fn ocr_languages_impl() -> Result<String, String> {
    #[cfg(windows)]
    {
        use windows::Media::Ocr::OcrEngine;
        let mut tags: Vec<String> = Vec::new();
        for language in OcrEngine::AvailableRecognizerLanguages().map_err(|e| e.to_string())? {
            tags.push(language.LanguageTag().map_err(|e| e.to_string())?.to_string_lossy());
        }
        return Ok(json!(tags).to_string());
    }
    #[cfg(target_os = "macos")]
    {
        return Ok(json!(["zh-Hans", "zh-Hant", "en-US", "ja-JP", "ko-KR", "fr-FR", "de-DE", "es-ES"]).to_string());
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        Ok(json!([] as Vec<String>).to_string())
    }
}
