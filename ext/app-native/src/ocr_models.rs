//! Optional models are data only. The executable always comes from the app directory.
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, atomic::{AtomicBool, AtomicU32, Ordering::Relaxed}};
use std::time::Duration;
use ureq::tls::{RootCerts, TlsConfig};

static INSTALL: Mutex<()> = Mutex::new(());
static CANCEL: AtomicBool = AtomicBool::new(false);
static PROGRESS: AtomicU32 = AtomicU32::new(0);
const DISK: &str = "无法写入模型缓存，请检查可用空间和目录权限";
const NETWORK: &str = "无法从 ModelScope 下载 Small，请检查网络后重试";
const CHECKSUM: &str = "Small 文件校验失败，请重新下载";

pub fn cache() -> Result<PathBuf,String> {
    #[cfg(windows)]
    let root = std::env::var_os("LOCALAPPDATA").map(PathBuf::from)
        .filter(|p| p.is_absolute()).ok_or(DISK)?;
    #[cfg(target_os = "macos")]
    let root = std::env::var_os("HOME").map(PathBuf::from)
        .filter(|p| p.is_absolute()).map(|h| h.join("Library/Caches")).ok_or(DISK)?;
    #[cfg(not(any(windows, target_os = "macos")))]
    let root = std::env::var_os("XDG_CACHE_HOME").map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".cache")))
        .filter(|p| p.is_absolute()).ok_or(DISK)?;
    Ok(root.join("com.translate.app/ocr/ppocrv6-small-463ea9f"))
}

struct Model {
    name: String,
    url: String,
    size: u64,
    hash: String,
}

fn models() -> Vec<Model> {
    let manifest: Vec<serde_json::Value> = serde_json::from_str(include_str!("../../ocr-worker/models.json")).unwrap();
    manifest.iter().filter(|m| m["name"].as_str().unwrap().ends_with("_small.onnx"))
        .map(|m| Model {
            name: m["name"].as_str().unwrap().into(),
            url: m["url"].as_str().unwrap().into(),
            size: m["size"].as_u64().unwrap(),
            hash: m["sha256"].as_str().unwrap().into(),
        }).collect()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn valid(path: &Path, model: &Model) -> bool {
    let Ok(mut file) = File::open(path) else { return false };
    if file.metadata().map(|m| m.len()).ok() != Some(model.size) { return false; }
    let mut hash = Sha256::new();
    let mut buf = [0;65536];
    loop {
        match file.read(&mut buf) {
            Ok(0) => return hex(&hash.finalize()) == model.hash,
            Ok(n) => hash.update(&buf[..n]),
            Err(_) => return false,
        }
    }
}

pub fn ready() -> bool {
    let Ok(dir) = cache() else {return false};
    let files = models();
    files.len() == 2 && files.iter().all(|m| valid(&dir.join(&m.name),m))
}

pub fn cancel() { CANCEL.store(true,Relaxed); }
pub fn progress() -> u32 { PROGRESS.load(Relaxed) }

fn check_cancel() -> Result<(),String> {
    if CANCEL.load(Relaxed) { Err("已取消下载".into()) } else { Ok(()) }
}

fn save(dir: &Path, model: &Model, mut reader: impl Read, done:u64, total:u64) -> Result<(),String> {
    let part = dir.join(format!("{}.part",model.name));
    let result = (|| {
        let mut out = File::create(&part).map_err(|_|DISK)?;
        let mut count = 0;
        let mut digest = Sha256::new();
        let mut buf = [0;65536];
        loop {
            check_cancel()?;
            let n = reader.read(&mut buf).map_err(|_|NETWORK)?;
            if n==0 {break;}
            count += n as u64;
            if count > model.size {return Err(CHECKSUM.into());}
            digest.update(&buf[..n]);
            out.write_all(&buf[..n]).map_err(|_|DISK)?;
            PROGRESS.store((((done+count)*100/total).min(99)) as u32,Relaxed);
        }
        if count != model.size || hex(&digest.finalize()) != model.hash { return Err(CHECKSUM.into()); }
        out.sync_all().map_err(|_|DISK)?;
        drop(out);
        check_cancel()?;
        fs::rename(&part,dir.join(&model.name)).map_err(|_|DISK.to_string())
    })();
    if result.is_err() {let _ = fs::remove_file(&part);}
    result
}

pub fn install() -> Result<(),String> {
    let _guard = INSTALL.try_lock().map_err(|_|"Small 正在下载")?;
    CANCEL.store(false,Relaxed);
    PROGRESS.store(0,Relaxed);
    let dir = cache()?;
    fs::create_dir_all(&dir).map_err(|_|DISK)?;
    let files = models();
    if files.len()!=2 { return Err(CHECKSUM.into()); }
    let total = files.iter().map(|m|m.size).sum();
    let agent = ureq::Agent::config_builder()
        .https_only(true)
        .timeout_global(Some(Duration::from_secs(180)))
        .timeout_connect(Some(Duration::from_secs(15)))
        .timeout_recv_body(Some(Duration::from_secs(30)))
        .tls_config(TlsConfig::builder().root_certs(RootCerts::PlatformVerifier).build())
        .build().new_agent();
    let mut done = 0;
    for model in files {
        check_cancel()?;
        if !valid(&dir.join(&model.name), &model) {
            let mut response = agent.get(&model.url).call().map_err(|_|NETWORK)?;
            save(&dir,&model,response.body_mut().as_reader(),done,total)?;
        }
        done += model.size;
        PROGRESS.store((done*100/total) as u32,Relaxed);
    }
    check_cancel()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn small_manifest_contains_detector_and_recognizer() {
        let files = models();
        assert_eq!(files.len(),2);
        assert_eq!(files.iter().map(|m|m.size).sum::<u64>(),31_163_977);
        for part in ["det","rec"] {
            let name = format!("PP-OCRv6_{part}_small.onnx");
            assert!(files.iter().any(|m| m.name == name && m.url.starts_with("https://www.modelscope.cn/") && m.hash.len()==64));
        }
    }

    #[test]
    fn rejected_download_preserves_verified_file_and_cleans_partial_data() {
        let dir = std::env::temp_dir().join(format!("translate-model-test-{}",std::process::id()));
        fs::create_dir(&dir).unwrap();
        let model = Model {name:"example.onnx".into(),url:String::new(),size:4,hash:hex(&Sha256::digest(b"test"))};
        let path = dir.join(&model.name);
        save(&dir,&model,&b"test"[..],0,4).unwrap();
        for bad in [&b"xx"[..],b"fail",b"extra"] {
            assert!(save(&dir,&model,bad,0,4).is_err());
            assert!(valid(&path,&model));
            assert!(!dir.join("example.onnx.part").exists());
        }
        fs::remove_file(path).unwrap();
        fs::remove_dir(dir).unwrap();
    }
}
