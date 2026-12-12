use base64::Engine;
use image::ImageReader;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use simd_paddle_ocr_rs::{
    builder::OcrModelSet, cpu::CpuContext, detector::DetResizePolicy,
    image::{ImageView, PixelFormat}, model::Model, ocr::{OcrRequest, RunOptions},
    recognizer::{Dictionary, RecognizerOptions, RecognitionScoreMode}, runtime::ExecutionTarget,
};
use std::{io::{self, BufRead, Write, Cursor}, sync::{Arc, mpsc}, time::Duration};
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

fn init(size: &str) -> Result<OcrRequest> {
    let (det_hash, rec_hash) = match size {
        "tiny" => ("f42c0fbd294d95eac1a550e131b277dac97462c8025fa4b6c3cec1b7894bd3d5",
                   "e16e242de5937ad92609223f19bc2aff3727ee40b095f996907c24749bad251b"),
        "small" => ("090f04abcd9d9a7498bc4ebf677e4cb9bdce1fe4197ddb7e529f1ef44e1ff94f",
                    "6f327246b50388f3c176ae304bd95767ea6dc0c9ae92153ef8cbe210b3c14884"),
        _ => return Err("unsupported preset".into()),
    };
    let det = format!("PP-OCRv6_det_{size}.onnx");
    let rec = format!("PP-OCRv6_rec_{size}.onnx");
    for (path, expected) in [(&det, det_hash), (&rec, rec_hash)] {
        let digest = Sha256::digest(std::fs::read(path)?);
        if format!("{digest:x}") != expected { return Err("invalid model".into()); }
    }
    let detector = Model::load_path(std::path::Path::new(&det))?;
    let (recognizer, chars) = Model::load_path_with_metadata(std::path::Path::new(&rec), "character")?;
    let dictionary = Dictionary::from_utf8(chars.ok_or("missing alphabet")?.as_bytes())?;
    let threads = std::thread::available_parallelism().map_or(2, |n| n.get().clamp(1, 4));
    let models=OcrModelSet::new(Arc::new(detector), Arc::new(recognizer), Arc::new(dictionary), None);
    let plan=models.builder()
        .cpu_context(Arc::new(CpuContext::new(threads)?))
        .execution_target(ExecutionTarget::Cpu)
        .detector_resize_policy(DetResizePolicy::Native)
        .recognizer_options(RecognizerOptions {
            min_width: if size=="tiny" {48} else {320},
            score_mode: RecognitionScoreMode::Probability,
            ..Default::default()
        })
        .direction_classification(false)
        .build()?;
    Ok(plan.request()?)
}

fn recognize(engine:&mut OcrRequest, input:&str) -> Result<Value> {
    let data=base64::engine::general_purpose::STANDARD.decode(input)?;
    let mut reader=ImageReader::new(Cursor::new(data)).with_guessed_format()?;
    let mut limits=image::Limits::default();
    limits.max_image_width=Some(16384);
    limits.max_image_height=Some(16384);
    limits.max_alloc=Some(160*1024*1024);
    reader.limits(limits);
    let image=reader.decode()?;
    let (w,h)=(image.width(),image.height());
    let image=if w.max(h)>3000 || u64::from(w)*u64::from(h)>4_000_000 {
        image.resize(2048,2048,image::imageops::FilterType::Triangle)
    } else if w.max(h)<640 && h<180 {
        image.resize(w*2,h*2,image::imageops::FilterType::Triangle)
    } else {image};
    let rgb=image.into_rgb8();
    let view=ImageView::new(rgb.as_raw(),rgb.width() as usize,rgb.height() as usize,0,PixelFormat::Rgb24)?;
    let mut lines=Vec::new();
    let mut confidence=Vec::new();
    for result in engine.run(view,RunOptions::default())?.iter() {
        let text=result.text.trim();
        if result.recognition_score>=0.5 && !text.is_empty() {
            lines.push(text.to_owned());
            confidence.push(result.recognition_score);
        }
    }
    Ok(json!({"text":lines.join("\n"),"linesText":lines.join("\n"),"lines":lines,"scores":confidence}))
}

fn main() -> Result<()> {
    let size=std::env::args().nth(1).ok_or("missing preset")?;
    let mut engine=init(&size)?;
    // Bound both the lifetime of idle model memory and the queued picture count.
    let (tx,rx)=mpsc::sync_channel(1);
    std::thread::spawn(move || {
        for line in io::stdin().lock().lines().map_while(std::result::Result::ok) {
            if tx.send(line).is_err() { break; }
        }
    });
    while let Ok(line)=rx.recv_timeout(Duration::from_secs(90)) {
        let result=recognize(&mut engine,&line).unwrap_or_else(|_|json!({"error":"无法解码图片或执行本机 OCR"}));
        writeln!(io::stdout(),"{result}")?;
        io::stdout().flush()?;
    }
    Ok(())
}
