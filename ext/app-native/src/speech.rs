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
#[cfg(not(windows))]
pub fn play(_:String,_:String,_:u32)->Result<String,String>{Err("unsupported".into())}
