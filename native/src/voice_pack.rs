//! Optional, version-pinned offline recognizer shared by sibling reader folders.
//! Accept PCM only. No model paths, executable names or arguments from the UI.
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{self, Write},
    os::windows::{fs::OpenOptionsExt, process::CommandExt},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::mpsc::{Receiver, TryRecvError},
    time::{Duration, Instant},
};

const FILES: [(&str, &str); 6] = [
    ("AI4U-Voice.exe", "457d7c89a17ef7872f89a8ae98095564c4ddd264d157c28d467d26820070e583"),
    ("sherpa-onnx-c-api.dll", "3c2848250d2fc9c3b39290d02b05765d38b06ee17154fb7a5a8a6f752fc4eb45"),
    ("onnxruntime.dll", "102e19d55820d7609bb6deb67074a0a6cbfabb6be474b9b3013022b1459b71c7"),
    ("onnxruntime_providers_shared.dll", "ffc0d2b1c177b70a08e9ed01bcfa86c822b6b1b45cfa8ddf0d672d05b7adb900"),
    ("tokens.txt", "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc"),
    ("model.int8.onnx", "c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51"),
];

pub fn directory() -> Option<PathBuf> {
    let app = std::env::current_exe().ok()?;
    let dir = app.parent()?;
    [dir.join("AI4U-Voice"), dir.parent()?.join("AI4U-Voice")]
        .into_iter().find(|p| p.is_dir())
}

// Hold read-only handles until the worker exits. The model also needs to be
// authentic before the ONNX parser sees it. Do not accept extra DLLs.
fn verify(root: &Path) -> io::Result<Vec<File>> {
    for entry in fs::read_dir(root)? {
        let name = entry?.file_name();
        let name = name.to_string_lossy();
        if !name.ends_with(".txt") && !FILES.iter().any(|(file, _)| name == *file) {
            return Err(io::ErrorKind::InvalidData.into());
        }
    }
    let mut files = Vec::new();
    for (name, digest) in FILES {
        let mut file = File::options().read(true).share_mode(1).open(root.join(name))?;
        let mut hash = Sha256::new();
        io::copy(&mut file, &mut hash)?;
        if format!("{:x}", hash.finalize()) != digest {
            return Err(io::ErrorKind::InvalidData.into());
        }
        files.push(file);
    }
    Ok(files)
}

pub fn transcribe(root: &Path, samples: &[u8], control: &Receiver<bool>) -> io::Result<Option<String>> {
    let _files = verify(root)?;
    let cancelled = || !matches!(control.try_recv(), Err(TryRecvError::Empty));
    if cancelled() { return Ok(None); }
    let system = std::env::var_os("SystemRoot").ok_or(io::ErrorKind::NotFound)?;
    let temp = std::env::temp_dir();
    let mut worker = Command::new(root.join(FILES[0].0))
        .current_dir(root)
        .env_clear().env("SystemRoot", &system).env("WINDIR", &system)
        .env("PATH", Path::new(&system).join("System32"))
        .env("TMP", &temp).env("TEMP", &temp)
        .creation_flags(0x08000000) // CREATE_NO_WINDOW
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn()?;
    let input = worker.stdin.take().unwrap().write_all(samples);
    let until = Instant::now() + Duration::from_secs(25);
    loop {
        if input.is_err() || cancelled() || Instant::now() >= until {
            let _ = worker.kill();
            let _ = worker.wait();
            input?;
            if Instant::now() >= until { return Err(io::ErrorKind::TimedOut.into()); }
            return Ok(None);
        }
        if worker.try_wait()?.is_some() { break; }
        std::thread::sleep(Duration::from_millis(30));
    }
    let output = worker.wait_with_output()?;
    if !output.status.success() { return Err(io::ErrorKind::InvalidData.into()); }
    let text = String::from_utf8(output.stdout).map_err(|_| io::ErrorKind::InvalidData)?;
    Ok(Some(text))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn incomplete_pack_never_runs() {
        let root = std::env::temp_dir().join(format!("ai4u-no-pack-{}", std::process::id()));
        assert!(verify(&root).is_err());
    }
    #[test]
    #[ignore = "requires the matching Windows pack and a synthetic PCM WAV"]
    fn offline_speech_from_fixture() {
        let wav = std::env::var("AI4U_TEST_SPEECH_WAV").unwrap();
        let root = Path::new(&wav).parent().unwrap().join("AI4U-Voice");
        let audio = fs::read(&wav).unwrap();
        let data = audio.windows(4).position(|v| v == b"data").unwrap() + 8;
        let (_sender, rx) = std::sync::mpsc::channel();
        let result = transcribe(&root, &audio[data..], &rx).unwrap().unwrap();
        println!("Synthetic speech: {result}");
        assert!(!result.is_empty());
    }
}
