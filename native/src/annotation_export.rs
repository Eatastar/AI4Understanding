//! Export Markdown, optionally including selected figure crops and the unchanged document.
//! The renderer cannot choose a path or overwrite an existing file.
use crate::store::{MAX_FILE, Res, check, io_err, linked, parse, strv};
use serde_json::{Value, json};
use std::{
    fs::{self, OpenOptions},
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
};

#[cfg(windows)]
fn downloads() -> Option<PathBuf> {
    use windows::Win32::{System::Com::CoTaskMemFree, UI::Shell::*};
    unsafe {
        let path = SHGetKnownFolderPath(&FOLDERID_Downloads, KF_FLAG_DEFAULT, None).ok()?;
        let s = path.to_string().ok();
        CoTaskMemFree(Some(path.0 as _));
        s.map(PathBuf::from)
    }
}

#[cfg(target_os = "macos")]
fn downloads() -> Option<PathBuf> {
    std::env::var_os("HOME").map(|home| PathBuf::from(home).join("Downloads"))
}

#[cfg(target_os = "linux")]
fn downloads() -> Option<PathBuf> {
    use std::{ffi::{CStr, OsStr, c_char}, os::unix::ffi::OsStrExt};
    unsafe extern "C" { fn ui_download_directory() -> *const c_char; }
    unsafe {
        let p = ui_download_directory();
        (!p.is_null()).then(|| PathBuf::from(OsStr::from_bytes(CStr::from_ptr(p).to_bytes())))
    }.or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join("Downloads")))
}

pub fn save(library: &Path, body: &[u8]) -> Res<Value> {
    // Keep isolated sessions out of the user's real Downloads folder as well.
    let dir = match std::env::var_os("AI4U_LAB_TEST_ROOT") {
        Some(test) => PathBuf::from(test).join("Downloads"),
        None => downloads().ok_or("无法找到下载目录。")?,
    };
    check(dir.is_absolute(), "无效的下载目录。")?;
    save_in(library, &dir, body)
}

fn save_in(library: &Path, dir: &Path, body: &[u8]) -> Res<Value> {
    let split = body.iter().position(|b| *b == b'\n').ok_or("无效的导出资料。")?;
    let request = parse(&body[..split])?;
    let mut embedded = &body[split + 1..];
    // Images precede the optional PDF. Never accept filenames from Markdown or the renderer.
    let mut images = Vec::new();
    if let Some(sizes) = request.get("images") {
        let sizes = sizes.as_array().ok_or("无效的截图列表。")?;
        check(sizes.len() <= 10000, "截图过多。")?;
        for size in sizes {
            let n = size.as_u64().and_then(|n| usize::try_from(n).ok()).ok_or("无效的截图长度。")?;
            let (image, rest) = embedded.split_at_checked(n).ok_or("截图不完整。")?;
            let ext = if image.starts_with(b"\x89PNG\r\n\x1a\n") {
                "png"
            } else if image.starts_with(b"\xff\xd8\xff") {
                "jpg"
            } else if image.starts_with(b"RIFF") && image.get(8..12) == Some(b"WEBP") {
                "webp"
            } else {
                return Err("无效的截图格式。".into());
            };
            images.push((ext, image));
            embedded = rest;
        }
    }
    let original;
    let pdf = if request["pdf"] == true {
        let bytes = if request["link"].is_null() {
            embedded
        } else {
            check(embedded.is_empty(), "重复的附件。")?;
            original = linked(library, &request["link"])?.0;
            &original[..]
        };
        if bytes.len() > MAX_FILE as usize || !bytes[..bytes.len().min(1024)].windows(5).any(|w| w == b"%PDF-") {
            return Ok(json!({"missing":true}));
        }
        Some(bytes)
    } else {
        check(embedded.is_empty() && request["link"].is_null(), "多余的附件。")?;
        None
    };
    let folder = write_set(dir, strv(&request["name"]), strv(&request["markdown"]), pdf, &images)?;
    Ok(json!({ "folder": folder }))
}

fn write_set(dir: &Path, stem: &str, markdown: &str, pdf: Option<&[u8]>, images: &[(&str, &[u8])]) -> Res<String> {
    check(!stem.is_empty() && stem.len() <= 160 && !stem.starts_with('.')
        && !stem.ends_with(['.', ' ']) && !stem.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        && !stem.chars().any(char::is_control) && markdown.starts_with("# "), "无效的导出资料。")?;
    fs::create_dir_all(dir).map_err(io_err)?;
    // Claim a fresh directory, even if the original PDF is already in Downloads.
    for n in 1..=10000 {
        let name = if n == 1 { format!("AI4U - {stem}") } else { format!("AI4U - {stem} ({n})") };
        let folder = dir.join(&name);
        #[cfg(windows)]
        let created_folder = fs::create_dir(&folder);
        #[cfg(unix)]
        let created_folder = {
            use std::os::unix::fs::DirBuilderExt;
            fs::DirBuilder::new().mode(0o700).create(&folder)
        };
        match created_folder {
            Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(io_err(e)),
            Ok(()) => {}
        }
        let mut created = vec![];
        let mut write = |filename: String, content: &[u8]| {
            let path = folder.join(filename);
            let mut file = OpenOptions::new().create_new(true).write(true).open(&path)?;
            created.push(path);
            file.write_all(content)?;
            file.sync_all()
        };
        let result = write(format!("{stem}.annotations.md"), markdown.as_bytes())
            .and_then(|_| pdf.map_or(Ok(()), |data| write(format!("{stem}.pdf"), data)))
            .and_then(|_| images.iter().enumerate().try_for_each(|(i, (ext, data))| {
                write(format!("figure-{:03}.{ext}", i + 1), data)
            }));
        if let Err(e) = result {
            for path in created { let _ = fs::remove_file(path); }
            let _ = fs::remove_dir(&folder);
            return Err(io_err(e));
        }
        return Ok(name);
    }
    Err("无法创建导出文件夹。".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn embedded_pdf_and_multiline_notes_round_trip_without_text_conversion() {
        let temp = std::env::temp_dir().join(crate::store::id());
        let md = "# Study\n\n$E_0$\n\n我的问题";
        let data = b"%PDF-1.7\n%\xff\xfe\x00\x80\n%%EOF";
        let request = json!({"name":"Study","markdown":md,"pdf":true});
        let mut payload = format!("{request}\n").into_bytes();
        payload.extend_from_slice(data);
        let result = save_in(&temp, &temp, &payload).unwrap();
        let path = temp.join(result["folder"].as_str().unwrap());
        assert_eq!(fs::read(path.join("Study.pdf")).unwrap(), data);
        assert_eq!(fs::read_to_string(path.join("Study.annotations.md")).unwrap(), md);
        fs::remove_dir_all(temp).unwrap();
    }

    #[test]
    fn crops_are_numbered_and_binary_boundaries_checked_before_creating_files() {
        let temp = std::env::temp_dir().join(crate::store::id());
        let data = b"\x89PNG\r\n\x1a\nxRIFFxxxxWEBP\xff\xd8\xff\n%PDF-1.7";
        let payload = |sizes| {
            let request = json!({"name":"paper","markdown":"# test","pdf":true,"images":sizes});
            [format!("{request}\n").as_bytes(), data].concat()
        };
        for invalid in [json!([0]), json!([-1]), json!([9, 1000]), json!([8, 12]), json!("file")] {
            assert!(save_in(&temp, &temp, &payload(invalid)).is_err());
            assert!(!temp.exists());
        }
        let result = save_in(&temp, &temp, &payload(json!([9, 12, 4]))).unwrap();
        let path = temp.join(result["folder"].as_str().unwrap());
        assert_eq!(fs::read(path.join("figure-001.png")).unwrap(), &data[..9]);
        assert_eq!(fs::read(path.join("figure-002.webp")).unwrap(), &data[9..21]);
        assert_eq!(fs::read(path.join("figure-003.jpg")).unwrap(), &data[21..25]);
        assert_eq!(fs::read(path.join("paper.pdf")).unwrap(), &data[25..]);
        fs::remove_dir_all(temp).unwrap();
    }

    #[test]
    fn missing_or_unrequested_pdf_writes_nothing() {
        let temp = std::env::temp_dir().join(crate::store::id());
        let request = json!({"name":"Study","markdown":"# Notes","pdf":true});
        let payload = format!("{request}\n");
        assert_eq!(save_in(&temp, &temp, payload.as_bytes()).unwrap()["missing"], true);
        let extra = payload.replace("true","false") + "%PDF-1.7";
        assert!(save_in(&temp, &temp, extra.as_bytes()).is_err());
        assert!(!temp.exists());
    }

    #[test]
    fn annotation_files_never_replace_the_original_or_previous_exports() {
        let temp = std::env::temp_dir().join(crate::store::id());
        let first = write_set(&temp, "数学", "# one", Some(b"%PDF-1.7\n"), &[]).unwrap();
        let second = write_set(&temp, "数学", "# two", None, &[]).unwrap();
        assert_ne!(first, second);
        assert_eq!(fs::read_to_string(temp.join(&first).join("数学.annotations.md")).unwrap(), "# one");
        assert_eq!(fs::read(temp.join(first).join("数学.pdf")).unwrap(), b"%PDF-1.7\n");
        assert_eq!(fs::read_dir(temp.join(second)).unwrap().count(), 1);
        for bad in ["../book", r"X:\path", r"notes\a", "", "foo.", "file:stream"] {
            assert!(write_set(&temp, bad, "# two", None, &[]).is_err());
        }
        fs::remove_dir_all(temp).unwrap();
    }
}
