//! Desktop session shared by the system WebKit hosts. Native callbacks run on the
//! main thread. Blocking storage and hashing stay on the existing Rust service.
use crate::{LabResult, desktop, grant, origin, service::Service, store};
use base64::{Engine, engine::general_purpose::STANDARD as B64};
use ring::{
    aead,
    rand::{SecureRandom, SystemRandom},
};
use serde_json::{Value, json};
use std::{
    cell::{Cell, RefCell},
    env,
    ffi::{CStr, CString, c_char},
    fs,
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::Instant,
};

pub struct Window(pub usize);
pub const REPLY: u32 = 1;
pub const LOST: u32 = 2;
unsafe extern "C" {
    fn ui_run(launch: *const c_char, profile: *const c_char, testing: bool);
    fn ui_eval(script: *const c_char);
    fn ui_error(text: *const c_char);
    fn ui_confirm_exit(text: *const c_char) -> bool;
    fn ui_exit();
    fn ui_wake(message: u32);
    fn ui_timeout(attempt: u32);
    fn ui_key(candidate: *const c_char, out: *mut c_char) -> bool;
    fn ui_capture(id: u64, x: i32, y: i32, width: i32, height: i32, scale: f64);
}

thread_local! {
    static SERVICE: RefCell<Option<Service>> = const {RefCell::new(None)};
    static FILES: RefCell<Vec<(Instant,PathBuf)>> = const {RefCell::new(Vec::new())};
    static READY: Cell<bool> = const {Cell::new(false)};
    static SAVING: Cell<Option<u32>> = const {Cell::new(None)};
    static SEQ: Cell<u32> = const {Cell::new(0)};
}
static LAUNCH: OnceLock<String> = OnceLock::new();
pub fn proof() -> &'static str {
    static PROOF: OnceLock<String> = OnceLock::new();
    PROOF.get_or_init(store::random)
}

pub fn wake(_: usize, message: u32) {
    unsafe { ui_wake(message) }
}

fn reply(data: &str) {
    if let Ok(js) = CString::new(format!("window.__ai4uReply?.({data})")) {
        unsafe { ui_eval(js.as_ptr()) }
    }
}

fn warn(text: &str) {
    if let Ok(s) = CString::new(text) {
        unsafe { ui_error(s.as_ptr()) }
    }
}

#[unsafe(no_mangle)]
extern "C" fn reader_wake(message: u32) {
    if message == LOST {
        warn(desktop::warning(true));
    }
    if message == REPLY {
        SERVICE.with_borrow(|svc| {
            if let Some(svc) = svc {
                for msg in svc.replies.try_iter() {
                    reply(&msg);
                }
            }
        });
    }
}

#[unsafe(no_mangle)]
extern "C" fn reader_close() {
    if SAVING.get().is_some() {
        return;
    }
    if !READY.get() {
        unsafe { ui_exit() };
        return;
    }
    let attempt = SEQ.get().wrapping_add(1);
    SEQ.set(attempt);
    SAVING.set(Some(attempt));
    unsafe { ui_timeout(attempt) };
    reply("\"close\"");
}

#[unsafe(no_mangle)]
extern "C" fn reader_timeout(attempt: u32) {
    if SAVING.get() != Some(attempt) {
        return;
    }
    // Invalidate this attempt before entering a native modal event loop.
    SAVING.set(None);
    reply("\"cancel\"");
    let warning = CString::new(desktop::warning(false)).unwrap();
    if unsafe { ui_confirm_exit(warning.as_ptr()) } {
        unsafe { ui_exit() }
    }
}

#[unsafe(no_mangle)]
unsafe extern "C" fn reader_local(uri: *const c_char) -> bool {
    !uri.is_null()
        && unsafe { CStr::from_ptr(uri) }
            .to_str()
            .ok()
            .is_some_and(|s| LAUNCH.get().is_some_and(|launch| crate::allowed(s, launch)))
}

#[unsafe(no_mangle)]
unsafe extern "C" fn reader_external(uri: *const c_char) -> bool {
    !uri.is_null()
        && unsafe { CStr::from_ptr(uri) }
            .to_str()
            .ok()
            .and_then(desktop::external_url)
            .is_some()
}

#[unsafe(no_mangle)]
unsafe extern "C" fn reader_file(file: *const c_char) {
    if file.is_null() {
        return;
    }
    let Ok(path) = unsafe { CStr::from_ptr(file) }.to_str() else {
        return;
    };
    if !Path::new(path).is_absolute() {
        return;
    }
    FILES.with_borrow_mut(|files| {
        files.retain(|(t, _)| t.elapsed().as_secs() < 300);
        if files.len() >= 128 {
            files.remove(0);
        }
        files.push((Instant::now(), PathBuf::from(path)));
    });
}

fn take_file(name: &str) -> Option<String> {
    FILES.with_borrow_mut(|files| {
        let i = files.iter().rposition(|(t, p)| {
            t.elapsed().as_secs() < 300 && p.file_name().and_then(|f| f.to_str()) == Some(name)
        })?;
        files.remove(i).1.into_os_string().into_string().ok()
    })
}

fn capture(msg: &Value, id: u64) {
    if let Some(c) = desktop::clip(msg) {
        let n = |key: &str| c[key].as_u64().unwrap() as i32;
        unsafe {
            ui_capture(
                id,
                n("x"),
                n("y"),
                n("width"),
                n("height"),
                c["scale"].as_f64().unwrap(),
            )
        }
    } else {
        reply(&json!({"id":id,"crop":null}).to_string())
    }
}

#[unsafe(no_mangle)]
unsafe extern "C" fn reader_crop(id: u64, bytes: *const u8, length: usize) {
    let resize = length > 1048576;
    let crop = if !bytes.is_null() && !resize && length > 0 {
        Some(B64.encode(unsafe { std::slice::from_raw_parts(bytes, length) }))
    } else {
        None
    };
    reply(&json!({"id":id,"crop":crop,"resize":resize}).to_string())
}

#[unsafe(no_mangle)]
unsafe extern "C" fn reader_message(text: *const c_char) {
    if text.is_null() {
        return;
    }
    let raw = unsafe { CStr::from_ptr(text) }.to_bytes();
    if raw.len() > 4096 {
        return;
    }
    let Ok(v) = serde_json::from_slice::<Value>(raw) else {
        return;
    };
    // This message is only used in a disposable test profile on a separate port.
    // There is no test script or fixture in the published UI.
    if local_test() && v["cmd"] == "testNote" {
        let note: String = store::strv(&v["text"]).chars().take(240).collect();
        println!("Isolated WebKit check {note:?}");
        return;
    }
    if local_test() && v["cmd"] == "testStage" {
        let stage = v["stage"].as_i64().unwrap_or(-1);
        println!("WebKit smoke stage {stage}");
        if stage == 9 && READY.get() {
            reader_close()
        }
        if stage < 0 {
            unsafe { ui_exit() }
        }
        return;
    }
    if v["proof"].as_str() != Some(proof()) {
        return;
    }
    match v["cmd"].as_str().unwrap_or_default() {
        "ready" => READY.set(true),
        "saved" if SAVING.take().is_some() => {
            if local_test() {
                println!("WebKit close acknowledged");
            }
            unsafe { ui_exit() }
        }
        "failed" => {
            if let Some(n) = SAVING.get() {
                reader_timeout(n)
            }
        }
        "locale" => desktop::set_locale(store::strv(&v["locale"])),
        "capture" => {
            if let Some(id) = v["id"].as_u64() {
                capture(&v, id)
            }
        }
        "bind" => {
            if let Some(id) = v["id"].as_u64() {
                let sent = grant(&v, take_file(store::strv(&v["name"]))).is_some_and(|request| {
                    SERVICE.with_borrow(|svc| svc.as_ref().is_some_and(|s| s.bind(&request)))
                });
                if !sent {
                    reply(&json!({"id":id,"token":null}).to_string())
                }
            }
        }
        _ => {}
    }
}

// Store one device key in Keychain / Secret Service. A missing or locked vault
// never causes credentials to be saved in plaintext or existing data to be reset.
fn master() -> LabResult<&'static aead::LessSafeKey> {
    static KEY: OnceLock<aead::LessSafeKey> = OnceLock::new();
    static INIT: Mutex<()> = Mutex::new(());
    if let Some(key) = KEY.get() {
        return Ok(key);
    }
    let _lock = INIT.lock().map_err(|_| "Key store unavailable")?;
    if let Some(key) = KEY.get() {
        return Ok(key);
    }
    let candidate = CString::new(store::random())?;
    let mut raw = [0u8; 65];
    if !unsafe { ui_key(candidate.as_ptr(), raw.as_mut_ptr().cast()) } {
        return Err("Unlock the system keyring and retry.".into());
    }
    let encoded = std::str::from_utf8(&raw[..64])?;
    if !store::valid(encoded) {
        return Err("Invalid local key".into());
    }
    let mut bytes = [0u8; 32];
    for (i, v) in bytes.iter_mut().enumerate() {
        *v = u8::from_str_radix(&encoded[i * 2..i * 2 + 2], 16)?;
    }
    let key = aead::UnboundKey::new(&aead::AES_256_GCM, &bytes).map_err(|_| "Invalid key")?;
    bytes.fill(0);
    raw.fill(0);
    Ok(KEY.get_or_init(|| aead::LessSafeKey::new(key)))
}

fn crypt(key: &aead::LessSafeKey, input: &mut [u8], seal: bool) -> LabResult<Vec<u8>> {
    let aad = aead::Aad::from(b"AI4U native vault v1");
    if seal {
        let mut iv = [0u8; 12];
        SystemRandom::new()
            .fill(&mut iv)
            .map_err(|_| "RNG failure")?;
        let mut data = input.to_vec();
        key.seal_in_place_append_tag(aead::Nonce::assume_unique_for_key(iv), aad, &mut data)
            .map_err(|_| "Encryption failed")?;
        Ok([iv.as_slice(), &data].concat())
    } else {
        if input.len() < 28 {
            return Err("Invalid data".into());
        }
        let (iv, data) = input.split_at_mut(12);
        let nonce = aead::Nonce::try_assume_unique_for_key(iv).map_err(|_| "Invalid nonce")?;
        Ok(key
            .open_in_place(nonce, aad, data)
            .map_err(|_| "Invalid data")?
            .to_vec())
    }
}
pub fn protect(input: &mut [u8], seal: bool) -> LabResult<Vec<u8>> {
    crypt(master()?, input, seal)
}

fn profile_dir() -> LabResult<PathBuf> {
    if let Some(root) = env::var_os("AI4U_LAB_TEST_ROOT") {
        return Ok(root.into());
    }
    let home = PathBuf::from(env::var_os("HOME").ok_or("HOME is required")?);
    #[cfg(target_os = "macos")]
    let base = home.join("Library/Application Support");
    #[cfg(target_os = "linux")]
    let base = env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .unwrap_or_else(|| home.join(".local/share"));
    Ok(base.join("AI4Understanding-Rust"))
}

fn local_test() -> bool {
    env::var_os("AI4U_LAB_TEST_ROOT").is_some() && crate::local_port() == 43939
}
fn run() -> LabResult<()> {
    let profile = profile_dir()?;
    if !profile.is_absolute() {
        return Err("Invalid profile folder".into());
    }
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(&profile)?;
    let lock = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .mode(0o600)
        .open(profile.join("reader.lock"))?;
    lock.try_lock()
        .map_err(|_| "AI4Understanding is already running.")?;
    let exe = env::current_exe()?;
    let dir = exe.parent().ok_or("Application folder missing")?;
    #[cfg(target_os = "macos")]
    let dir = &dir.join("../Resources");
    if !dir.join("app/dist/index.html").is_file() {
        return Err("Missing reader files. Extract the entire application.".into());
    }
    let mut service = Service::start(Window(0), dir, &profile)?;
    let launch = format!("{}open#{}", origin(), service.ticket()?);
    let _ = LAUNCH.set(launch.clone());
    let url = CString::new(launch)?;
    let path = CString::new(profile.as_os_str().as_encoded_bytes())?;
    if local_test() {
        let fixture = profile.join("sample.pdf");
        if fixture.is_file() {
            let path = CString::new(fixture.as_os_str().as_encoded_bytes())?;
            unsafe { reader_file(path.as_ptr()) }
        }
    }
    SERVICE.with_borrow_mut(|s| *s = Some(service));
    unsafe {
        ui_run(
            url.as_ptr(),
            path.as_ptr(),
            env::var_os("AI4U_LAB_TEST_ROOT").is_some(),
        )
    };
    SERVICE.with_borrow_mut(|s| s.take());
    Ok(())
}
pub fn main() {
    if let Err(e) = run() {
        if local_test() {
            eprintln!("{e}");
            std::process::exit(1)
        }
        warn(&e.to_string());
        std::process::exit(1)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn different_nonces_and_reject_tampering() {
        let key =
            aead::LessSafeKey::new(aead::UnboundKey::new(&aead::AES_256_GCM, &[7u8; 32]).unwrap());
        let mut sealed = crypt(&key, &mut [42], true).unwrap();
        assert_ne!(sealed, crypt(&key, &mut [42], true).unwrap());
        assert_eq!(crypt(&key, &mut sealed.clone(), false).unwrap(), [42]);
        sealed[12] ^= 1;
        assert!(crypt(&key, &mut sealed, false).is_err());
        assert!(crypt(&key, &mut [], false).is_err());
    }
    #[cfg(target_os = "linux")]
    #[test]
    fn unavailable_vault_never_stores_plaintext() {
        if env::var_os("AI4U_CHECK_UNAVAILABLE_VAULT").is_some() {
            assert!(store::seal("model", "synthetic").is_err());
            return;
        }
        let status = std::process::Command::new(env::current_exe().unwrap())
            .arg("--exact")
            .arg("unix::tests::unavailable_vault_never_stores_plaintext")
            .env(
                "DBUS_SESSION_BUS_ADDRESS",
                "unix:path=/nonexistent/ai4u-test",
            )
            .env("AI4U_CHECK_UNAVAILABLE_VAULT", "1")
            .status()
            .unwrap();
        assert!(status.success());
    }
    #[test]
    fn native_grants_are_exact_and_single_use() {
        let name = c"/tmp/sample.pdf";
        unsafe { reader_file(name.as_ptr()) }
        assert_eq!(take_file("other.pdf"), None);
        assert_eq!(take_file("sample.pdf").as_deref(), Some("/tmp/sample.pdf"));
        assert_eq!(take_file("sample.pdf"), None);
    }
}
