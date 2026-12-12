//! Only standard editable Win32 controls support checked, undoable replacement.
use windows::Win32::{Foundation::{HWND,LPARAM,WPARAM},UI::WindowsAndMessaging::*};
use std::sync::Mutex;
const EM_GETSEL:u32=0xb0;
const EM_REPLACESEL:u32=0xc2;
#[derive(PartialEq)]
struct Selection { hwnd:usize, parent:usize, pid:u32, range:usize, text:String }
static SOURCE:Mutex<Option<Selection>>=Mutex::new(None);

fn send(hwnd: HWND, msg:u32, w:usize,l:isize)->Option<usize>{
    let mut out=0usize;
    let ok=unsafe{SendMessageTimeoutW(hwnd,msg,WPARAM(w),LPARAM(l),SMTO_ABORTIFHUNG,400,Some(&mut out))};
    (ok.0!=0).then_some(out)
}

fn inspect(hwnd:HWND)->Option<Selection>{
    if hwnd.0.is_null(){return None;}
    let mut buf=[0u16;128];
    let len=unsafe{GetClassNameW(hwnd,&mut buf)};
    let class=String::from_utf16_lossy(&buf[..len as usize]).to_lowercase();
    if !matches!(class.as_str(),"edit"|"richedit20w"|"richedit50w"|"richeditd2dpt"){return None;}
    if unsafe{GetWindowLongW(hwnd,GWL_STYLE)} & (ES_READONLY|ES_PASSWORD) != 0 {return None;}
    let mut pid=0;
    unsafe{GetWindowThreadProcessId(hwnd,Some(&mut pid))};
    let parent=unsafe{GetAncestor(hwnd,GA_ROOT)}.0 as usize;
    let range=send(hwnd,EM_GETSEL,0,0)?;
    let (a,b)=(range&65535,range>>16);
    if a>=b || b>65535 {return None;}
    let length=send(hwnd,WM_GETTEXTLENGTH,0,0)?;
    if length>1_000_000 {return None;}
    let mut content=vec![0u16;length+1];
    let count=send(hwnd,WM_GETTEXT,content.len(),content.as_mut_ptr() as isize)?;
    if count<b {return None;}
    let text=String::from_utf16(&content[a..b]).ok()?;
    Some(Selection{hwnd:hwnd.0 as usize,parent,pid,range,text})
}
pub fn capture(hwnd: HWND) {
    *SOURCE.lock().unwrap()=inspect(hwnd);
}
pub fn replace(original:String, value:String)->Result<String,String>{
    let expected=SOURCE.lock().unwrap().take().ok_or("当前应用不支持安全替换，请复制译文")?;
    let hwnd=HWND(expected.hwnd as _);
    if expected.text.trim()!=original || inspect(hwnd).as_ref()!=Some(&expected) || value.is_empty() || value.contains('\0'){
        return Err("原窗口或选区已改变，已取消替换".into());
    }
    let encoded:Vec<u16>=value.encode_utf16().chain([0]).collect();
    send(hwnd,EM_REPLACESEL,1,encoded.as_ptr() as isize).ok_or("替换超时，请检查原窗口")?;
    Ok("ok".into())
}

#[test]
fn checks_selection_before_writing() {
    use windows::core::w;
    unsafe {
        let edit = CreateWindowExW(WINDOW_EX_STYLE::default(), w!("EDIT"), w!("first second"), WS_POPUP,0,0,100,50,None,None,None,None).unwrap();
        send(edit,0xb1,0,5).unwrap();
        capture(edit);
        send(edit,0xb1,6,12).unwrap();
        assert!(replace("first".into(),"wrong".into()).is_err());
        capture(edit);
        replace("second".into(),"正确".into()).unwrap();
        let mut buf=[0u16;100];
        let n=GetWindowTextW(edit,&mut buf);
        DestroyWindow(edit).unwrap();
        assert_eq!(String::from_utf16_lossy(&buf[..n as usize]),"first 正确");
    }
}
