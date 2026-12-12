use base64::Engine as _;
use image::ImageEncoder as _;
use std::process;

fn main() {
    let mode = std::env::args().nth(1).unwrap_or_else(|| "capture".to_string());
    println!("mode={} pid={}", mode, process::id());
    for i in 1..=6 {
        match mode.as_str() {
            "capture" => {
                let monitors = xcap::Monitor::all().unwrap();
                let image = monitors[0].capture_image().unwrap();
                let (w, h) = (image.width(), image.height());
                let mut bytes: Vec<u8> = Vec::new();
                image::codecs::png::PngEncoder::new(&mut bytes)
                    .write_image(image.as_raw(), w, h, image::ExtendedColorType::Rgba8.into())
                    .unwrap();
                let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
                println!("iter {} captured {}x{} png={}KB b64={}KB", i, w, h, bytes.len()/1024, b64.len()/1024);
                drop(b64); drop(bytes); drop(image);
            }
            "rawonly" => {
                // xcap frame only, no png encode
                let monitors = xcap::Monitor::all().unwrap();
                let image = monitors[0].capture_image().unwrap();
                println!("iter {} captured {}x{} rawKB={}", i, image.width(), image.height(), image.as_raw().len()/1024);
                drop(image);
            }
            _ => println!("unknown mode"),
        }
        std::thread::sleep(std::time::Duration::from_millis(1200));
    }
    println!("done; sleeping for measurement");
    std::thread::sleep(std::time::Duration::from_secs(30));
}
