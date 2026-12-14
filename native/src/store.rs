#[cfg(windows)]
use crate::LabResult;
#[cfg(unix)]
use crate::unix::protect;
use base64::{Engine, engine::general_purpose::STANDARD as B64};
use serde_json::{Value as V, json};
use sha2::{Digest, Sha256};
#[cfg(windows)]
use std::os::windows::fs::MetadataExt;
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
#[cfg(windows)]
use windows::{
    Win32::{
        Foundation::{HLOCAL, LocalFree},
        Security::Cryptography::*,
    },
    core::PCWSTR,
};
pub type Res<T> = Result<T, String>;
pub const MAX_FILE: u64 = 150 * 1024 * 1024;
pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
pub fn random() -> String {
    let mut value = [0; 32];
    #[cfg(unix)]
    File::open("/dev/urandom")
        .and_then(|mut f| f.read_exact(&mut value))
        .expect("system RNG");
    #[cfg(windows)]
    unsafe {
        BCryptGenRandom(None, &mut value, BCRYPT_USE_SYSTEM_PREFERRED_RNG)
            .ok()
            .expect("system RNG")
    };
    hex(&value)
}
fn hex(raw: &[u8]) -> String {
    raw.iter().map(|b| format!("{b:02x}")).collect()
}
pub fn hash(bytes: &[u8]) -> String {
    hex(&Sha256::digest(bytes))
}
pub fn valid(hash: &str) -> bool {
    hash.len() == 64
        && hash
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
pub fn id() -> String {
    let s = random();
    format!(
        "{}-{}-4{}-a{}-{}",
        &s[..8],
        &s[8..12],
        &s[13..16],
        &s[17..20],
        &s[20..32]
    )
}
pub fn check(ok: bool, msg: &str) -> Res<()> {
    if ok { Ok(()) } else { Err(msg.into()) }
}
pub fn strv(v: &V) -> &str {
    v.as_str().unwrap_or_default()
}
pub fn number(v: &V) -> Res<u64> {
    v.as_u64().ok_or("数字格式无效。".into())
}
pub fn array(v: &V) -> Res<&Vec<V>> {
    v.as_array().ok_or("列表格式无效。".into())
}
pub fn parse(bytes: &[u8]) -> Res<V> {
    serde_json::from_slice(bytes).map_err(|_| "资料格式无效。".into())
}
pub fn io_err(_: std::io::Error) -> String {
    "本机文件操作失败，请检查可用空间和读写权限。".into()
}
pub fn load(p: &Path, max: u64) -> Res<Vec<u8>> {
    let mut f = File::open(p).map_err(io_err)?;
    let size = f.metadata().map_err(io_err)?.len();
    check(size <= max, "文件超过大小限制。")?;
    let mut buf = Vec::with_capacity(size as usize);
    (&mut f)
        .take(size + 1)
        .read_to_end(&mut buf)
        .map_err(io_err)?;
    check(buf.len() == size as usize, "文件读取过程中发生变化。")?;
    Ok(buf)
}
pub fn atomic(path: &Path, data: &[u8]) -> Res<()> {
    let parent = path.parent().ok_or("无法确定保存目录。")?;
    fs::create_dir_all(parent).map_err(io_err)?;
    let tmp = parent.join(format!(".write-{}", id()));
    let mut f = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&tmp)
        .map_err(io_err)?;
    let write = f.write_all(data).and_then(|_| f.sync_all());
    drop(f);
    let saved = write.and_then(|_| fs::rename(&tmp, path));
    if saved.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    saved.map_err(io_err)
}
#[cfg(windows)]
fn protect(input: &mut [u8], seal: bool) -> LabResult<Vec<u8>> {
    let blob = CRYPT_INTEGER_BLOB {
        cbData: input.len().try_into()?,
        pbData: input.as_mut_ptr(),
    };
    let mut out = CRYPT_INTEGER_BLOB::default();
    unsafe {
        if seal {
            CryptProtectData(
                &blob,
                PCWSTR::null(),
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )?;
        } else {
            CryptUnprotectData(
                &blob,
                None,
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )?;
        }
        let bytes = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        let _ = LocalFree(Some(HLOCAL(out.pbData.cast())));
        Ok(bytes)
    }
}

// All encrypted data is scoped to the current user and this app.
// Each use has a separate prefix. Never accept a plaintext path from the page.
pub fn seal(scope: &str, s: &str) -> Res<String> {
    let mut text = format!("AI4U-native-v1|{scope}|{s}").into_bytes();
    #[cfg(unix)]
    let message = "无法加密本机数据。请检查系统钥匙串是否已解锁。 / Unlock your system keyring and try again.";
    #[cfg(windows)]
    let message = "无法加密本机数据。";
    Ok(B64.encode(protect(&mut text, true).map_err(|_| message)?))
}
pub fn open(scope: &str, data: &str) -> Res<String> {
    let mut buf = B64.decode(data).map_err(|_| "无法读取加密数据。")?;
    check(!buf.is_empty() && buf.len() < 524288, "文件凭据无效。")?;
    let plain = protect(&mut buf, false).map_err(|_| "当前用户无法解密。")?;
    let s = String::from_utf8(plain).map_err(|_| "加密数据无效。")?;
    s.strip_prefix(&format!("AI4U-native-v1|{scope}|"))
        .map(String::from)
        .ok_or("凭据类型不匹配。".into())
}
fn path_for(v: &V) -> Res<PathBuf> {
    let s = strv(&v["path"]);
    let p = PathBuf::from(s);
    check(
        p.is_absolute()
            && (!cfg!(windows)
                || (!s.starts_with(['\\', '/']) && !s.get(2..).unwrap_or("").contains(':')))
            && matches!(
                p.extension()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase()
                    .as_str(),
                "pdf" | "epub" | "mobi" | "azw3" | "txt" | "md" | "markdown"
            ),
        "本地文件无效。",
    )?;
    let m = fs::symlink_metadata(&p).map_err(|_| "missing")?;
    #[cfg(unix)]
    check(m.is_file(), "missing")?;
    #[cfg(windows)]
    check(m.is_file() && m.file_attributes() & 0x400 == 0, "missing")?;
    check(m.len() == number(&v["size"])?, "changed")?;
    Ok(p)
}
pub fn verify(path: &Path, size: u64, h: &str) -> Res<()> {
    check(valid(h) && size <= MAX_FILE, "无效的文件摘要。")?;
    let mut f = File::open(path).map_err(io_err)?.take(size + 1);
    let mut digest = Sha256::new();
    let n = std::io::copy(&mut f, &mut digest).map_err(io_err)?;
    check(n == size && hex(&digest.finalize()) == h, "附件校验失败。")
}
pub fn bind(v: &V) -> Res<String> {
    let p = path_for(v)?;
    verify(&p, number(&v["size"])?, strv(&v["hash"]))?;
    seal(
        "file",
        &json!({"path":p,"hash":v["hash"],"size":v["size"]}).to_string(),
    )
}
pub fn checked_bytes(p: &Path, n: u64, h: &str) -> Res<Vec<u8>> {
    check(n <= MAX_FILE && valid(h), "附件无效。")?;
    let b = load(p, n)?;
    check(b.len() == n as usize && hash(&b) == h, "changed")?;
    Ok(b)
}
pub fn linked(root: &Path, v: &V) -> Res<(Vec<u8>, &'static str)> {
    let n = number(&v["size"])?;
    let h = strv(&v["hash"]);
    check(n > 0 && n <= MAX_FILE && valid(h), "附件信息无效。")?;
    let read = || {
        let raw = open("file", strv(&v["token"]))?;
        let saved = parse(raw.as_bytes())?;
        check(
            v["hash"] == saved["hash"] && v["size"] == saved["size"],
            "missing",
        )?;
        checked_bytes(&path_for(&saved)?, n, h)
    };
    match read() {
        Ok(bytes) => Ok((bytes, "")),
        Err(e) => {
            let issue = if e == "changed" { "changed" } else { "missing" };
            let copy = checked_bytes(
                &root.join("Backups/Attachments").join(format!("{h}.bin")),
                n,
                h,
            )
            .unwrap_or_default();
            Ok((copy, issue))
        }
    }
}
