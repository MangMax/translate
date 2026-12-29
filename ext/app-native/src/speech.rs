use std::sync::atomic::{AtomicU32, Ordering};
pub static GENERATION:AtomicU32=AtomicU32::new(0);
#[cfg(windows)]
pub fn play(text:String, tag:String, ticket:u32)->Result<String,String>{
    use windows::{core::{HSTRING,PCWSTR},Win32::{Media::Speech::*,System::Com::*}};
    // A dedicated blocking call owns its COM objects for the whole utterance.
    let initialized=unsafe{CoInitializeEx(None,COINIT_MULTITHREADED)}.is_ok();
    let result=(|| -> windows::core::Result<()> { unsafe {
        let voice:ISpVoice=CoCreateInstance(&SpVoice,None,CLSCTX_ALL)?;
        let lang=match tag.as_str(){
            "zh-Hans"=>"804","zh-Hant"=>"404","en"=>"409","ja"=>"411","ko"=>"412","fr"=>"40c","de"=>"407","es"=>"c0a",
            _=>""
        };
        if !lang.is_empty() {
            let category:ISpObjectTokenCategory=CoCreateInstance(&SpObjectTokenCategory,None,CLSCTX_ALL)?;
            category.SetId(SPCAT_VOICES,false)?;
            let tokens=category.EnumTokens(&HSTRING::from(format!("Language={lang}")), PCWSTR::null())?;
            if let Ok(token)=tokens.Item(0){ voice.SetVoice(&token)?; }
        }
        if ticket!=GENERATION.load(Ordering::SeqCst){return Ok(());}
        voice.Speak(&HSTRING::from(text),(SPF_ASYNC.0|SPF_IS_NOT_XML.0) as u32,None)?;
        loop {
            if ticket!=GENERATION.load(Ordering::SeqCst){
                voice.Speak(PCWSTR::null(),SPF_PURGEBEFORESPEAK.0 as u32,None)?;
                break;
            }
            voice.WaitUntilDone(80)?;
            let mut state=SPVOICESTATUS::default();
            voice.GetStatus(&mut state,std::ptr::null_mut())?;
            if state.dwRunningState==SPRS_DONE.0 as u32 {break;}
        }
        Ok(())
    }})();
    if initialized {unsafe{CoUninitialize()};}
    result.map(|_|"ok".to_string()).map_err(|e|e.to_string())
}
#[cfg(target_os = "macos")]
pub fn play(text: String, tag: String, ticket: u32) -> Result<String, String> {
    use std::process::{Command, Stdio};
    if ticket != GENERATION.load(Ordering::SeqCst) {
        return Ok("ok".into());
    }
    let voice = match tag.as_str() {
        "zh-Hans" => Some("Tingting"),
        "zh-Hant" => Some("Meijia"),
        "en" => Some("Samantha"),
        "ja" => Some("Kyoko"),
        "ko" => Some("Yuna"),
        "fr" => Some("Thomas"),
        "de" => Some("Anna"),
        "es" => Some("Monica"),
        _ => None,
    };
    let spawn = |v: Option<&str>| {
        let mut cmd = Command::new("/usr/bin/say");
        if let Some(name) = v {
            cmd.args(["-v", name]);
        }
        cmd.arg("--").arg(&text).stdout(Stdio::null()).stderr(Stdio::null()).spawn()
    };
    let mut child = match spawn(voice) {
        Ok(c) => c,
        Err(_) => spawn(None).map_err(|e| e.to_string())?,
    };
    loop {
        if ticket != GENERATION.load(Ordering::SeqCst) {
            let _ = child.kill();
            let _ = child.wait();
            return Ok("ok".into());
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() && voice.is_some() {
                    // Installed voice name may differ by macOS version; retry with default voice.
                    if let Ok(mut fallback) = spawn(None) {
                        while fallback.try_wait().ok() == Some(None) {
                            if ticket != GENERATION.load(Ordering::SeqCst) {
                                let _ = fallback.kill();
                                let _ = fallback.wait();
                                break;
                            }
                            std::thread::sleep(std::time::Duration::from_millis(50));
                        }
                    }
                }
                return Ok("ok".into());
            }
            Ok(None) => std::thread::sleep(std::time::Duration::from_millis(50)),
            Err(e) => return Err(e.to_string()),
        }
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn play(_:String,_:String,_:u32)->Result<String,String>{Err("unsupported".into())}

#[cfg(windows)]
pub fn play_pcm(data: String, rate: u32, ticket: u32) -> Result<String, String> {
    use base64::Engine;
    use windows::{core::PSTR, Win32::Media::Audio::*};
    if !(8000..=48000).contains(&rate) || data.len() > 24 * 1024 * 1024 {
        return Err("不支持的音频采样率或长度".into());
    }
    let mut bytes = base64::engine::general_purpose::STANDARD.decode(data)
        .map_err(|_| "语音数据无效")?;
    if bytes.is_empty() || bytes.len() % 2 != 0 {
        return Err("语音数据不完整".into());
    }
    let format = WAVEFORMATEX {
        wFormatTag: 1, nChannels: 1, nSamplesPerSec: rate, nAvgBytesPerSec: rate * 2,
        nBlockAlign: 2, wBitsPerSample: 16, cbSize: 0,
    };
    let mut header = WAVEHDR {
        lpData: PSTR(bytes.as_mut_ptr()), dwBufferLength: bytes.len() as u32, ..Default::default()
    };
    let size = std::mem::size_of::<WAVEHDR>() as u32;
    let mut device = HWAVEOUT::default();
    // The driver owns the header and sample buffer until unprepare succeeds.
    // The same worker owns both allocations through completion or reset.
    unsafe {
        if waveOutOpen(Some(&mut device), WAVE_MAPPER, &format, None, None, CALLBACK_NULL) != 0 {
            return Err("无法打开音频输出设备".into());
        }
        if waveOutPrepareHeader(device, &mut header, size) != 0 {
            waveOutClose(device);
            return Err("音频初始化失败".into());
        }
        let current = || ticket == GENERATION.load(Ordering::SeqCst);
        let failed = current() && waveOutWrite(device, &mut header, size) != 0;
        const WAVERR_STILLPLAYING: u32 = 33;
        while waveOutUnprepareHeader(device, &mut header, size) == WAVERR_STILLPLAYING {
            if !current() { waveOutReset(device); }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        waveOutClose(device);
        if failed { return Err("播放失败，请检查音频输出".into()); }
    }
    Ok("ok".into())
}

#[cfg(target_os = "macos")]
pub fn play_pcm(data: String, rate: u32, ticket: u32) -> Result<String, String> {
    use base64::Engine;
    use std::io::Write;
    use std::process::{Command, Stdio};
    if !(8000..=48000).contains(&rate) || data.len() > 24 * 1024 * 1024 {
        return Err("不支持的音频采样率或长度".into());
    }
    let pcm = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|_| "语音数据无效")?;
    if pcm.is_empty() || pcm.len() % 2 != 0 {
        return Err("语音数据不完整".into());
    }
    if ticket != GENERATION.load(Ordering::SeqCst) {
        return Ok("ok".into());
    }
    let data_len = pcm.len() as u32;
    let mut wav = Vec::with_capacity(44 + pcm.len());
    wav.extend_from_slice(b"RIFF");
    wav.extend_from_slice(&(36u32.saturating_add(data_len)).to_le_bytes());
    wav.extend_from_slice(b"WAVEfmt ");
    wav.extend_from_slice(&16u32.to_le_bytes());
    wav.extend_from_slice(&1u16.to_le_bytes()); // PCM
    wav.extend_from_slice(&1u16.to_le_bytes()); // mono
    wav.extend_from_slice(&rate.to_le_bytes());
    wav.extend_from_slice(&(rate * 2).to_le_bytes());
    wav.extend_from_slice(&2u16.to_le_bytes());
    wav.extend_from_slice(&16u16.to_le_bytes());
    wav.extend_from_slice(b"data");
    wav.extend_from_slice(&data_len.to_le_bytes());
    wav.extend_from_slice(&pcm);

    let path = std::env::temp_dir().join(format!("translate-tts-{}-{ticket}.wav", std::process::id()));
    struct Guard(std::path::PathBuf);
    impl Drop for Guard {
        fn drop(&mut self) { let _ = std::fs::remove_file(&self.0); }
    }
    let _guard = Guard(path.clone());
    let mut file = std::fs::File::create(&path).map_err(|e| e.to_string())?;
    file.write_all(&wav).map_err(|e| e.to_string())?;
    drop(file);

    let mut child = Command::new("/usr/bin/afplay")
        .arg(&path)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("无法启动音频播放: {e}"))?;
    loop {
        if ticket != GENERATION.load(Ordering::SeqCst) {
            let _ = child.kill();
            let _ = child.wait();
            return Ok("ok".into());
        }
        match child.try_wait() {
            Ok(Some(_)) => return Ok("ok".into()),
            Ok(None) => std::thread::sleep(std::time::Duration::from_millis(25)),
            Err(e) => return Err(e.to_string()),
        }
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn play_pcm(_: String, _: u32, _: u32) -> Result<String, String> { Err("unsupported".into()) }
