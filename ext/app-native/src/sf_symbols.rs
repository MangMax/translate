//! Native macOS SF Symbols renderer backed directly by AppKit's
//! `NSImage.imageWithSystemSymbolName(_:accessibilityDescription:)`.
//! Keeps the open-source repository 100% free of Apple proprietary assets while
//! rendering genuine system-native Retina SF Symbols on macOS at runtime.

#[cfg(target_os = "macos")]
mod mac {
    use base64::{Engine, engine::general_purpose::STANDARD};
    use std::collections::HashMap;
    use std::ffi::{c_char, c_void, CString};
    use std::sync::{Mutex, OnceLock};

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct NSPoint {
        x: f64,
        y: f64,
    }
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct NSSize {
        width: f64,
        height: f64,
    }
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct NSRect {
        origin: NSPoint,
        size: NSSize,
    }

    #[link(name = "objc", kind = "dylib")]
    unsafe extern "C" {
        fn objc_getClass(name: *const c_char) -> *mut c_void;
        fn sel_registerName(name: *const c_char) -> *mut c_void;
        fn objc_msgSend();
        fn objc_autoreleasePoolPush() -> *mut c_void;
        fn objc_autoreleasePoolPop(pool: *mut c_void);
    }

    #[link(name = "AppKit", kind = "framework")]
    unsafe extern "C" {}

    type Id = *mut c_void;
    type Sel = *mut c_void;

    unsafe fn cls(name: &str) -> Id {
        let c = CString::new(name).unwrap();
        objc_getClass(c.as_ptr())
    }

    unsafe fn sel(name: &str) -> Sel {
        let c = CString::new(name).unwrap();
        sel_registerName(c.as_ptr())
    }

    unsafe fn msg0(obj: Id, s: Sel) -> Id {
        let f: unsafe extern "C" fn(Id, Sel) -> Id = std::mem::transmute(objc_msgSend as *const ());
        f(obj, s)
    }

    unsafe fn msg1_id(obj: Id, s: Sel, a: Id) -> Id {
        let f: unsafe extern "C" fn(Id, Sel, Id) -> Id = std::mem::transmute(objc_msgSend as *const ());
        f(obj, s, a)
    }

    unsafe fn msg2_id(obj: Id, s: Sel, a: Id, b: Id) -> Id {
        let f: unsafe extern "C" fn(Id, Sel, Id, Id) -> Id = std::mem::transmute(objc_msgSend as *const ());
        f(obj, s, a, b)
    }

    unsafe fn msg1_cstr(obj: Id, s: Sel, a: *const c_char) -> Id {
        let f: unsafe extern "C" fn(Id, Sel, *const c_char) -> Id = std::mem::transmute(objc_msgSend as *const ());
        f(obj, s, a)
    }

    unsafe fn msg2_f64(obj: Id, s: Sel, a: f64, b: f64) -> Id {
        let f: unsafe extern "C" fn(Id, Sel, f64, f64) -> Id = std::mem::transmute(objc_msgSend as *const ());
        f(obj, s, a, b)
    }

    unsafe fn msg4_f64(obj: Id, s: Sel, a: f64, b: f64, c: f64, d: f64) -> Id {
        let f: unsafe extern "C" fn(Id, Sel, f64, f64, f64, f64) -> Id = std::mem::transmute(objc_msgSend as *const ());
        f(obj, s, a, b, c, d)
    }

    unsafe fn ns_string(s: &str) -> Id {
        let c = CString::new(s).unwrap();
        msg1_cstr(cls("NSString"), sel("stringWithUTF8String:"), c.as_ptr())
    }

    fn parse_css_color(input: &str) -> (f64, f64, f64, f64) {
        let s = input.trim();
        if let Some(hex) = s.strip_prefix('#') {
            let bytes: Option<(u8, u8, u8, u8)> = match hex.len() {
                6 => Some((
                    u8::from_str_radix(&hex[0..2], 16).ok().unwrap_or(255),
                    u8::from_str_radix(&hex[2..4], 16).ok().unwrap_or(255),
                    u8::from_str_radix(&hex[4..6], 16).ok().unwrap_or(255),
                    255,
                )),
                8 => Some((
                    u8::from_str_radix(&hex[0..2], 16).ok().unwrap_or(255),
                    u8::from_str_radix(&hex[2..4], 16).ok().unwrap_or(255),
                    u8::from_str_radix(&hex[4..6], 16).ok().unwrap_or(255),
                    u8::from_str_radix(&hex[6..8], 16).ok().unwrap_or(255),
                )),
                _ => None,
            };
            if let Some((r, g, b, a)) = bytes {
                return (r as f64 / 255.0, g as f64 / 255.0, b as f64 / 255.0, a as f64 / 255.0);
            }
        }
        if let Some(inner) = s
            .strip_prefix("rgba(")
            .or_else(|| s.strip_prefix("rgb("))
            .and_then(|v| v.strip_suffix(')'))
        {
            let parts: Vec<f64> = inner
                .split(',')
                .filter_map(|p| p.trim().parse::<f64>().ok())
                .collect();
            if parts.len() >= 3 {
                let a = parts.get(3).copied().unwrap_or(1.0).clamp(0.0, 1.0);
                return (
                    (parts[0] / 255.0).clamp(0.0, 1.0),
                    (parts[1] / 255.0).clamp(0.0, 1.0),
                    (parts[2] / 255.0).clamp(0.0, 1.0),
                    a,
                );
            }
        }
        (1.0, 1.0, 1.0, 0.92)
    }

    static CACHE: OnceLock<Mutex<HashMap<(String, u32, String), String>>> = OnceLock::new();

    pub fn render_symbol(name: &str, size: u32, color: &str) -> String {
        let clamped = size.clamp(10, 64);
        let key = (name.to_owned(), clamped, color.to_owned());
        let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
        if let Ok(map) = cache.lock() {
            if let Some(hit) = map.get(&key) {
                return hit.clone();
            }
        }

        let uri = render_uncached(name, clamped, color).unwrap_or_default();
        if let Ok(mut map) = cache.lock() {
            if map.len() > 512 {
                map.clear();
            }
            map.insert(key, uri.clone());
        }
        uri
    }

    fn render_uncached(name: &str, size: u32, color: &str) -> Option<String> {
        unsafe {
            let pool = objc_autoreleasePoolPush();
            let result = render_in_pool(name, size, color);
            objc_autoreleasePoolPop(pool);
            result
        }
    }

    unsafe fn render_in_pool(name: &str, size: u32, color: &str) -> Option<String> {
        let ns_name = ns_string(name);
        let base_img = msg2_id(
            cls("NSImage"),
            sel("imageWithSystemSymbolName:accessibilityDescription:"),
            ns_name,
            std::ptr::null_mut(),
        );
        if base_img.is_null() {
            return None;
        }

        let (r, g, b, a) = parse_css_color(color);
        let ns_color = msg4_f64(
            cls("NSColor"),
            sel("colorWithSRGBRed:green:blue:alpha:"),
            r,
            g,
            b,
            a,
        );

        // Optically size the symbol slightly below the box edge so glyphs never clip.
        let pt_size = (size as f64) * 0.84;
        let size_cfg = msg2_f64(
            cls("NSImageSymbolConfiguration"),
            sel("configurationWithPointSize:weight:"),
            pt_size,
            0.0, // NSFontWeightRegular
        );
        let color_cfg = msg1_id(
            cls("NSImageSymbolConfiguration"),
            sel("configurationWithHierarchicalColor:"),
            ns_color,
        );
        let combined_cfg = if !size_cfg.is_null() && !color_cfg.is_null() {
            msg1_id(size_cfg, sel("configurationByApplyingConfiguration:"), color_cfg)
        } else if !size_cfg.is_null() {
            size_cfg
        } else {
            color_cfg
        };

        let img = if !combined_cfg.is_null() {
            let configured = msg1_id(base_img, sel("imageWithSymbolConfiguration:"), combined_cfg);
            if !configured.is_null() { configured } else { base_img }
        } else {
            base_img
        };

        // Read the symbol's natural point size to center it with preserved aspect ratio.
        let get_size: unsafe extern "C" fn(Id, Sel) -> NSSize =
            std::mem::transmute(objc_msgSend as *const ());
        let nat = get_size(img, sel("size"));
        let box_pt = size as f64;
        let px = (size * 2) as isize; // @2x Retina

        // Allocate an RGBA NSBitmapImageRep at @2x pixels.
        let alloc_rep = msg0(cls("NSBitmapImageRep"), sel("alloc"));
        if alloc_rep.is_null() {
            return None;
        }
        let init_rep: unsafe extern "C" fn(
            Id, Sel, *mut *mut u8, isize, isize, isize, isize, i8, i8, Id, isize, isize,
        ) -> Id = std::mem::transmute(objc_msgSend as *const ());
        let rep = init_rep(
            alloc_rep,
            sel("initWithBitmapDataPlanes:pixelsWide:pixelsHigh:bitsPerSample:samplesPerPixel:hasAlpha:isPlanar:colorSpaceName:bytesPerRow:bitsPerPixel:"),
            std::ptr::null_mut(),
            px,
            px,
            8,
            4,
            1,
            0,
            ns_string("NSDeviceRGBColorSpace"),
            0,
            0,
        );
        if rep.is_null() {
            return None;
        }
        let set_size: unsafe extern "C" fn(Id, Sel, NSSize) =
            std::mem::transmute(objc_msgSend as *const ());
        set_size(rep, sel("setSize:"), NSSize { width: box_pt, height: box_pt });

        let ctx = msg1_id(
            cls("NSGraphicsContext"),
            sel("graphicsContextWithBitmapImageRep:"),
            rep,
        );
        if ctx.is_null() {
            let _: Id = msg0(rep, sel("release"));
            return None;
        }

        let _: Id = msg0(cls("NSGraphicsContext"), sel("saveGraphicsState"));
        let _: Id = msg1_id(cls("NSGraphicsContext"), sel("setCurrentContext:"), ctx);

        // Compute centered aspect-fit rect inside the `box_pt x box_pt` canvas.
        let (draw_w, draw_h) = if nat.width > 0.1 && nat.height > 0.1 {
            let max_dim = box_pt * 0.94;
            let scale = (max_dim / nat.width).min(max_dim / nat.height).min(1.0);
            (nat.width * scale, nat.height * scale)
        } else {
            (box_pt * 0.85, box_pt * 0.85)
        };
        let dst = NSRect {
            origin: NSPoint {
                x: (box_pt - draw_w) * 0.5,
                y: (box_pt - draw_h) * 0.5,
            },
            size: NSSize { width: draw_w, height: draw_h },
        };
        let zero = NSRect {
            origin: NSPoint { x: 0.0, y: 0.0 },
            size: NSSize { width: 0.0, height: 0.0 },
        };

        // NSCompositingOperationSourceOver = 2
        let draw_img: unsafe extern "C" fn(Id, Sel, NSRect, NSRect, usize, f64) =
            std::mem::transmute(objc_msgSend as *const ());
        draw_img(img, sel("drawInRect:fromRect:operation:fraction:"), dst, zero, 2, 1.0);

        let _: Id = msg0(ctx, sel("flushGraphics"));
        let _: Id = msg0(cls("NSGraphicsContext"), sel("restoreGraphicsState"));

        // NSBitmapImageFileTypePNG = 4
        let rep_png: unsafe extern "C" fn(Id, Sel, usize, Id) -> Id =
            std::mem::transmute(objc_msgSend as *const ());
        let empty_dict = msg0(cls("NSDictionary"), sel("dictionary"));
        let png_data = rep_png(rep, sel("representationUsingType:properties:"), 4, empty_dict);
        let _: Id = msg0(rep, sel("release"));
        if png_data.is_null() {
            return None;
        }

        let get_len: unsafe extern "C" fn(Id, Sel) -> usize =
            std::mem::transmute(objc_msgSend as *const ());
        let get_bytes: unsafe extern "C" fn(Id, Sel) -> *const u8 =
            std::mem::transmute(objc_msgSend as *const ());
        let len = get_len(png_data, sel("length"));
        let ptr = get_bytes(png_data, sel("bytes"));
        if ptr.is_null() || len < 16 {
            return None;
        }
        let slice = std::slice::from_raw_parts(ptr, len);
        Some(format!("data:image/png;base64,{}", STANDARD.encode(slice)))
    }
}

pub fn render_sf_symbol(name: &str, size: u32, color: &str) -> String {
    #[cfg(target_os = "macos")]
    {
        mac::render_symbol(name, size, color)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (name, size, color);
        String::new()
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    use base64::{Engine, engine::general_purpose::STANDARD};

    #[test]
    fn renders_native_sf_symbols_as_valid_png() {
        for sym in ["gearshape", "pin", "sparkles", "viewfinder", "speaker.wave.2", "checkmark"] {
            let uri = render_sf_symbol(sym, 16, "#FFFFFF");
            assert!(uri.starts_with("data:image/png;base64,"), "missing symbol {sym}");
            let raw = STANDARD.decode(&uri["data:image/png;base64,".len()..]).unwrap();
            assert!(raw.starts_with(b"\x89PNG\r\n\x1a\n"), "invalid PNG for {sym}");
            assert!(raw.len() > 80, "suspiciously tiny PNG for {sym}");
            let img = image::load_from_memory(&raw).expect("decode rendered SF Symbol PNG").to_rgba8();
            assert_eq!(img.dimensions(), (32, 32));
            let visible_pixels = img.pixels().filter(|p| p[3] > 20 && p[0] > 180).count();
            assert!(visible_pixels > 12, "rendered SF Symbol {sym} appears blank ({visible_pixels} pixels)");
        }
    }
}
