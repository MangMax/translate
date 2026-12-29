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

#[cfg(target_os = "macos")]
pub fn protect(value: String, decrypt: bool) -> Result<String, String> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    use sha2::{Digest, Sha256};

    const SERVICE: &str = "com.translate.app.vault";
    const ACCOUNT: &str = "master-key";
    const MAGIC: &[u8; 4] = b"TRM1";

    fn hex_decode_32(s: &str) -> Option<[u8; 32]> {
        let s = s.trim();
        if s.len() != 64 { return None; }
        let mut out = [0u8; 32];
        for i in 0..32 {
            out[i] = u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).ok()?;
        }
        Some(out)
    }

    fn random_bytes(buf: &mut [u8]) -> Result<(), String> {
        use std::io::Read;
        let mut f = std::fs::File::open("/dev/urandom").map_err(|e| e.to_string())?;
        f.read_exact(buf).map_err(|e| e.to_string())
    }

    fn keychain_master_key() -> Result<[u8; 32], String> {
        use std::process::Command;
        if let Ok(out) = Command::new("/usr/bin/security")
            .args(["find-generic-password", "-s", SERVICE, "-a", ACCOUNT, "-w"])
            .output()
        {
            if out.status.success() {
                if let Ok(text) = String::from_utf8(out.stdout) {
                    if let Some(key) = hex_decode_32(&text) {
                        return Ok(key);
                    }
                }
            }
        }
        let mut key = [0u8; 32];
        random_bytes(&mut key)?;
        let hex: String = key.iter().map(|b| format!("{b:02x}")).collect();
        let status = Command::new("/usr/bin/security")
            .args(["add-generic-password", "-U", "-s", SERVICE, "-a", ACCOUNT, "-w", &hex])
            .status()
            .map_err(|e| format!("keychain: {e}"))?;
        if !status.success() {
            return Err("无法写入 macOS 钥匙串".into());
        }
        Ok(key)
    }

    fn hmac_sha256(key: &[u8; 32], chunks: &[&[u8]]) -> [u8; 32] {
        let mut ipad = [0x36u8; 64];
        let mut opad = [0x5cu8; 64];
        for i in 0..32 {
            ipad[i] ^= key[i];
            opad[i] ^= key[i];
        }
        let mut inner = Sha256::new();
        inner.update(ipad);
        for c in chunks { inner.update(c); }
        let mut outer = Sha256::new();
        outer.update(opad);
        outer.update(inner.finalize());
        outer.finalize().into()
    }

    fn xor_stream(key: &[u8; 32], nonce: &[u8; 16], data: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(data.len());
        let mut counter: u32 = 0;
        for chunk in data.chunks(32) {
            let mut h = Sha256::new();
            h.update(b"trm1-ctr");
            h.update(key);
            h.update(nonce);
            h.update(counter.to_be_bytes());
            let block = h.finalize();
            for (b, k) in chunk.iter().zip(block.iter()) {
                out.push(b ^ k);
            }
            counter = counter.wrapping_add(1);
        }
        out
    }

    let key = keychain_master_key()?;
    if !decrypt {
        let mut nonce = [0u8; 16];
        random_bytes(&mut nonce)?;
        let cipher = xor_stream(&key, &nonce, value.as_bytes());
        let tag = hmac_sha256(&key, &[MAGIC, &nonce, &cipher]);
        let mut blob = Vec::with_capacity(4 + 16 + 32 + cipher.len());
        blob.extend_from_slice(MAGIC);
        blob.extend_from_slice(&nonce);
        blob.extend_from_slice(&tag);
        blob.extend_from_slice(&cipher);
        Ok(STANDARD.encode(blob))
    } else {
        let raw = STANDARD.decode(value).map_err(|e| e.to_string())?;
        if raw.len() < 52 || &raw[..4] != MAGIC {
            return Err("密文格式无效".into());
        }
        let nonce: [u8; 16] = raw[4..20].try_into().unwrap();
        let expected_tag = &raw[20..52];
        let cipher = &raw[52..];
        let actual_tag = hmac_sha256(&key, &[MAGIC, &nonce, cipher]);
        let diff = expected_tag.iter().zip(actual_tag.iter()).fold(0u8, |acc, (a, b)| acc | (a ^ b));
        if diff != 0 {
            return Err("凭据校验失败".into());
        }
        let plain = xor_stream(&key, &nonce, cipher);
        String::from_utf8(plain).map_err(|e| e.to_string())
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn protect(_: String, _: bool) -> Result<String,String> { Err("此平台没有可用的凭据保护".into()) }

#[test]
#[cfg(any(windows, target_os = "macos"))]
fn dpapi_roundtrip() {
    let cipher=protect("测试🔑".into(),false).unwrap();
    assert_ne!(cipher,"测试🔑");
    assert_eq!(protect(cipher,true).unwrap(),"测试🔑");
    assert!(protect("invalid".into(),true).is_err());
}
