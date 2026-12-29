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
    use std::io::Write;
    use std::process::Command;

    let bytes = base64::engine::general_purpose::STANDARD
        .decode(png)
        .map_err(|e| format!("base64: {e}"))?;
    let path = std::env::temp_dir().join(format!("translate-vision-{}.png", std::process::id()));
    struct Guard(std::path::PathBuf);
    impl Drop for Guard {
        fn drop(&mut self) { let _ = std::fs::remove_file(&self.0); }
    }
    let _guard = Guard(path.clone());
    let mut file = std::fs::File::create(&path).map_err(|e| e.to_string())?;
    file.write_all(&bytes).map_err(|e| e.to_string())?;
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
