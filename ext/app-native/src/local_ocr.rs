//! One local CPU worker at a time. The child exits on EOF or after 90 seconds idle.
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Mutex};

struct Worker {
    size: String,
    child: Child,
}

impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

static WORKER: Mutex<Option<Worker>> = Mutex::new(None);

fn launch(size: &str) -> Result<Worker,String> {
    let root = std::env::current_exe().map_err(|e| e.to_string())?;
    let exe_dir = root.parent().ok_or("无法定位应用")?;
    let bin_name = if cfg!(windows) { "translate-ocr.exe" } else { "translate-ocr" };
    // Inside a macOS .app bundle, resources live at Contents/Resources/ocr while
    // the executable sits at Contents/MacOS/<app>.
    let mut folder = exe_dir.join("ocr");
    if !folder.join(bin_name).is_file() {
        let mac_res = exe_dir.join("../Resources/ocr");
        if mac_res.join(bin_name).is_file() {
            folder = mac_res;
        }
    }
    let mut command = Command::new(folder.join(bin_name));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let models = if size == "small" { super::ocr_models::cache()? } else { folder };
    let child = command.arg(size).current_dir(models)
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn().map_err(|_| "找不到本地 OCR 组件，请完整解压或切换到系统 OCR")?;
    Ok(Worker { size: size.to_owned(), child })
}

pub fn recognize(data: &str, size: &str) -> Result<String,String> {
    if !matches!(size, "tiny" | "small") || data.len() > 72*1024*1024 ||
        data.contains(['\r','\n']) {
        return Err("无效的识别请求".into());
    }
    let mut slot = WORKER.lock().map_err(|_| "识别服务不可用")?;
    let mut worker = match slot.take() {
        Some(mut w) if w.size == size => {
            if w.child.try_wait().ok() == Some(None) { w } else { launch(size)? }
        }
        _ => launch(size)?,
    };
    let mut input = worker.child.stdin.take().ok_or("输入管道不可用")?;
    let mut output = worker.child.stdout.take().ok_or("输出管道不可用")?;
    let bytes = data.to_owned();
    let (tx,rx)=mpsc::sync_channel(1);
    std::thread::spawn(move || {
        let mut line=String::new();
        if writeln!(input,"{bytes}").and_then(|_| input.flush()).is_ok()
            && BufReader::new(&mut output).read_line(&mut line).is_ok() && !line.is_empty() {
            let _=tx.send((input,output,line));
        }
    });
    let (input,output,line) = rx.recv_timeout(std::time::Duration::from_secs(35))
        .map_err(|_| "本地 OCR 进程退出或超时，请检查模型文件")?;
    worker.child.stdin=Some(input);
    worker.child.stdout=Some(output);
    *slot=Some(worker);
    let result:serde_json::Value=serde_json::from_str(&line).map_err(|_| "本地 OCR 响应格式错误")?;
    if let Some(msg)=result["error"].as_str() {return Err(msg.into());}
    Ok(line)
}
