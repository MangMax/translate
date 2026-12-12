#[cfg(windows)]
pub fn protect(value: String, decrypt: bool) -> Result<String, String> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    use windows::Win32::{Foundation::{HLOCAL, LocalFree}, Security::Cryptography::*};
    let mut bytes = if decrypt { STANDARD.decode(value).map_err(|e| e.to_string())? } else { value.into_bytes() };
    let input = CRYPT_INTEGER_BLOB { cbData: bytes.len() as u32, pbData: bytes.as_mut_ptr() };
    let mut out = CRYPT_INTEGER_BLOB::default();
    // DPAPI allocates the output. Copy it before releasing with LocalFree.
    unsafe {
        if decrypt {
            CryptUnprotectData(&input, None, None, None, None, 1, &mut out)
        } else {
            CryptProtectData(&input, None, None, None, None, 1, &mut out)
        }.map_err(|e| e.to_string())?;
        let data = std::slice::from_raw_parts(out.pbData, out.cbData as usize);
        let result = if decrypt {String::from_utf8(data.to_vec()).map_err(|e| e.to_string())} else {Ok(STANDARD.encode(data))};
        let _ = LocalFree(Some(HLOCAL(out.pbData.cast())));
        result
    }
}
#[cfg(not(windows))]
pub fn protect(_: String, _: bool) -> Result<String,String> { Err("此平台没有可用的凭据保护".into()) }

#[test]
#[cfg(windows)]
fn dpapi_roundtrip() {
    let cipher=protect("测试🔑".into(),false).unwrap();
    assert_ne!(cipher,"测试🔑");
    assert_eq!(protect(cipher,true).unwrap(),"测试🔑");
    assert!(protect("invalid".into(),true).is_err());
}
