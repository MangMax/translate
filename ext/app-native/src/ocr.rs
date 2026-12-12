use super::*;

pub(super) fn ocr_impl(png: &str, lang: &str) -> Result<String, String> {
    if let Some(size) = lang.strip_prefix("paddle:") {
        return super::local_ocr::recognize(png, size);
    }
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
    #[cfg(not(windows))]
    {
        Ok(json!([] as Vec<String>).to_string())
    }
}
