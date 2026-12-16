#![cfg_attr(windows, windows_subsystem = "windows")]

mod annotation_export;
mod backup;
mod desktop;
#[cfg(windows)]
mod dictation;
#[cfg(windows)]
mod caption;
#[cfg(windows)]
mod voice_pack;
mod library;
mod model;
mod profiles;
mod reading;
mod search;
mod service;
mod store;

#[cfg(windows)]
include!("windows_main.rs");
#[cfg(unix)]
mod unix;
#[cfg(unix)]
use unix::{LOST, REPLY};
#[cfg(unix)]
fn main() {
    unix::main();
}

use serde_json::{Value, json};
use std::env;
type LabResult<T> = std::result::Result<T, Box<dyn std::error::Error>>;
fn local_port() -> u16 {
    // Isolated smoke tests must never attach to an open personal library.
    if env::var_os("AI4U_LAB_TEST_ROOT").is_some()
        && env::var("AI4U_LAB_ISOLATED_PORT").as_deref() == Ok("1")
    {
        43939
    } else {
        43938
    }
}
fn origin() -> String {
    format!("http://127.0.0.1:{}/", local_port())
}
fn allowed(uri: &str, launch: &str) -> bool {
    uri == origin() || uri == launch || uri == format!("{}open", origin())
}
fn grant(request: &Value, native_path: Option<String>) -> Option<Value> {
    let path = native_path?;
    let hash = request["hash"].as_str()?;
    let id = request["id"].as_u64()?;
    let size = request["size"].as_u64()?;
    if path.is_empty()
        || size == 0
        || hash.len() != 64
        || !hash.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return None;
    }
    // Build the entire record here. Ignore any path, token or command supplied
    // by JavaScript. The helper checks the file's actual bytes before sealing it.
    Some(json!({"id":id, "path":path, "hash":hash, "size":size}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn navigation_is_local_to_this_launch() {
        let launch = format!("{}open#one", origin());
        assert!(allowed(&launch, &launch));
        assert!(allowed(&origin(), &launch));
        for uri in [
            "file:///C:/abc",
            "https://example.org",
            "http://127.0.0.1:43938@sample.org/",
            "http://127.0.0.1:43938/open#two",
            "http://127.0.0.1:43938/api",
        ] {
            assert!(!allowed(uri, &launch));
        }
    }
    #[test]
    fn web_messages_cannot_inject_a_file_path() {
        let mut message =
            json!({"cmd":"bind","id":12,"path":"C:/fake.pdf","size":14,"hash":"a".repeat(64)});
        assert!(grant(&message, None).is_none());
        let trusted = grant(&message, Some("C:/real.pdf".into())).unwrap();
        assert_eq!(trusted["path"], "C:/real.pdf");
        assert!(trusted.get("cmd").is_none());
        message["hash"] = json!("malformed");
        assert!(grant(&message, Some("C:/real.pdf".into())).is_none());
    }
}
