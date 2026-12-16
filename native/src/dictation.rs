//! Foreground-only Windows dictation. Samples live only in the current worker.
//! Each worker owns its COM apartment and all of its speech objects.
mod online;

use std::{
    sync::mpsc::{self, Receiver, Sender, RecvTimeoutError, TryRecvError},
    time::{Duration, Instant},
};
use windows::{
    Win32::{Media::{Audio::*, Speech::*}, System::Com::*, UI::Shell::SHCreateMemStream},
    core::{Error, GUID, IUnknown, Interface, PCWSTR, PSTR, PWSTR, Result},
};

pub struct Session {
    pub id: u64,
    control: Sender<bool>,
    worker: std::thread::JoinHandle<()>,
}

impl Session {
    pub fn start(
        id: u64,
        online: Option<(std::path::PathBuf, tokio::runtime::Handle, serde_json::Value)>,
        reply: impl Fn(&str, &str) + Send + 'static,
    ) -> Option<Self> {
        let (control, commands) = mpsc::channel();
        let worker = std::thread::Builder::new().name("dictation".into()).spawn(move || {
            // Resolve the connection before opening the microphone. Never fall back
            // between local and online recognition without the user's choice.
            let remote = if let Some((root, runtime, choice)) = online {
                let Ok(request) = crate::profiles::speech_request(&root, &choice) else {
                    return reply("onlineConfig", "");
                };
                Some((request, runtime))
            } else { None };
            if cancelled(&commands) { return reply("cancelled", ""); }
            let samples = match capture(&commands, remote.is_some(), || reply("listening", "")) {
                Ok(Some(bytes)) => bytes,
                Ok(None) => return reply("cancelled", ""),
                Err(state) => return reply(state, ""),
            };
            if !audible(&samples) { return reply("silent", ""); }
            if cancelled(&commands) { return reply("cancelled", ""); }
            reply("processing", "");
            let result = if let Some((request, runtime)) = remote {
                online::run(request, runtime, samples, &commands)
            } else {
                apartment(|| {
                    if let Some(dir) = crate::voice_pack::directory() {
                        return crate::voice_pack::transcribe(&dir, &samples, &commands)
                            .map_err(|_| Error::empty());
                    }
                    recognize(&samples, &commands)
                }).map_err(|_| "unavailable")
            };
            match result {
                Ok(Some(text)) if !cancelled(&commands) => reply("done", &text),
                Ok(_) => reply("cancelled", ""),
                Err(state) => reply(state, ""),
            }
        }).ok()?;
        Some(Self { id, control, worker })
    }
    pub fn stop(&self, cancel: bool) { let _ = self.control.send(cancel); }
    pub fn finished(&self) -> bool { self.worker.is_finished() }
}

fn cancelled(commands: &Receiver<bool>) -> bool {
    !matches!(commands.try_recv(), Err(TryRecvError::Empty))
}

fn completed(event: std::result::Result<bool, RecvTimeoutError>, online: bool)
    -> std::result::Result<bool, &'static str>
{
    match event {
        Ok(false) => Ok(true),
        Ok(true) | Err(RecvTimeoutError::Disconnected) => Ok(false),
        Err(RecvTimeoutError::Timeout) if online => Err("onlineTimeout"),
        Err(RecvTimeoutError::Timeout) => Ok(true),
    }
}

fn apartment<T>(work: impl FnOnce() -> Result<T>) -> Result<T> {
    unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).ok()?; }
    let result = work();
    unsafe { CoUninitialize(); }
    result
}

// SAPI transfers ownership of the event's IUnknown and GetText buffer to us.
fn phrase(event: &SPEVENT) -> Result<String> {
    unsafe {
        let object = IUnknown::from_raw(event.lParam.0 as *mut _);
        let result: ISpRecoResult = object.cast()?;
        let mut words = PWSTR::null();
        result.GetText(u32::MAX, u32::MAX, true, &mut words, None)?;
        Ok(webview2_com::CoTaskMemPWSTR::from(words).to_string())
    }
}

const PCM: WAVEFORMATEX = WAVEFORMATEX {
    wFormatTag: WAVE_FORMAT_PCM as u16, nChannels: 1, nSamplesPerSec: 16_000,
    nAvgBytesPerSec: 32_000, nBlockAlign: 2, wBitsPerSample: 16, cbSize: 0,
};
const RATE: usize = PCM.nAvgBytesPerSec as usize;
const LIMIT: usize = 60;
const WAVE_FORMAT: GUID = GUID::from_u128(0xc31adbae_527f_4ff5_a230_f62bb61ff70c); // SPDFID_WaveFormatEx

// Do not turn the recognizer off halfway through its last phrase. First release
// the default recording device, then let SAPI consume a complete memory stream.
fn capture(commands: &Receiver<bool>, online: bool, ready: impl FnOnce())
    -> std::result::Result<Option<Vec<u8>>, &'static str>
{
    let mut bytes = vec![0u8; RATE * LIMIT];
    let mut header = WAVEHDR {
        lpData: PSTR(bytes.as_mut_ptr()),
        dwBufferLength: bytes.len() as u32,
        ..Default::default()
    };
    let ptr = &raw mut header;
    let size = size_of::<WAVEHDR>() as u32;
    let mut device = HWAVEIN::default();
    unsafe {
        if waveInOpen(Some(&mut device), WAVE_MAPPER, &PCM, None, None, CALLBACK_NULL) != 0 {
            return Err("unavailable");
        }
        if waveInPrepareHeader(device, ptr, size) != 0 {
            waveInClose(device);
            return Err("unavailable");
        }
        let started = waveInAddBuffer(device, ptr, size) == 0 && waveInStart(device) == 0;
        let send = if started {
            ready();
            completed(commands.recv_timeout(Duration::from_secs(LIMIT as u64)), online)
        } else { Err("unavailable") };
        // The header and allocation must outlive the device's access to both.
        waveInStop(device);
        waveInReset(device);
        waveInUnprepareHeader(device, ptr, size);
        waveInClose(device);
        if !send? { return Ok(None); }
    }
    bytes.truncate(header.dwBytesRecorded as usize);
    Ok(Some(bytes))
}

fn audible(samples: &[u8]) -> bool {
    samples.chunks_exact(2).any(|s| i16::from_le_bytes([s[0], s[1]]).unsigned_abs() > 16)
}

fn recognize(samples: &[u8], commands: &Receiver<bool>) -> Result<Option<String>> {
    let mut audio = Vec::with_capacity(samples.len() + RATE);
    audio.extend_from_slice(samples);
    audio.resize(audio.len() + RATE, 0);
    unsafe {
        let memory = SHCreateMemStream(Some(&audio)).ok_or_else(Error::empty)?;
        let stream: ISpStream = CoCreateInstance(&SpStream, None, CLSCTX_INPROC_SERVER)?;
        stream.SetBaseStream(&memory, &WAVE_FORMAT, &PCM)?;
        let engine: ISpRecognizer = CoCreateInstance(&SpInprocRecognizer, None, CLSCTX_INPROC_SERVER)?;
        engine.SetInput(&stream, false)?;
        let context = engine.CreateRecoContext()?;
        context.SetNotifyWin32Event()?;
        // SPFEI_FLAGCHECK and only the two events we consume.
        let mask = (1u64 << SPEI_RESERVED1.0) | (1u64 << SPEI_RESERVED2.0)
            | (1u64 << SPEI_RECOGNITION.0) | (1u64 << SPEI_END_SR_STREAM.0);
        context.SetInterest(mask, mask)?;
        let grammar = context.CreateGrammar(1)?;
        grammar.LoadDictation(PCWSTR::null(), SPLO_STATIC)?;
        if !matches!(commands.try_recv(), Err(TryRecvError::Empty)) { return Ok(None); }
        grammar.SetDictationState(SPRS_ACTIVE)?;
        let mut text = String::new();
        let deadline = Instant::now() + Duration::from_secs(25);
        loop {
            if !matches!(commands.try_recv(), Err(TryRecvError::Empty)) {
                engine.SetRecoState(SPRST_INACTIVE_WITH_PURGE)?;
                return Ok(None);
            }
            if Instant::now() >= deadline { return Err(Error::empty()); }
            context.WaitForNotifyEvent(40)?;
            loop {
                let mut event = SPEVENT::default();
                let mut count = 0;
                context.GetEvents(1, &mut event, &mut count)?;
                if count == 0 { break; }
                let kind = SPEVENTENUM(event._bitfield & 0xffff);
                if kind == SPEI_END_SR_STREAM { return Ok(Some(text)); }
                if kind == SPEI_RECOGNITION && event.lParam.0 != 0 &&
                    event._bitfield >> 16 == SPET_LPARAM_IS_OBJECT.0 {
                    let words = phrase(&event)?;
                    if text.ends_with(|c: char| c.is_ascii_alphanumeric())
                        && words.starts_with(|c: char| c.is_ascii_alphanumeric()) {
                        text.push(' ');
                    }
                    text.push_str(&words);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_deliberate_stop_can_upload() {
        assert_eq!(completed(Ok(false), true), Ok(true));
        assert_eq!(completed(Ok(true), true), Ok(false));
        assert_eq!(completed(Err(RecvTimeoutError::Disconnected), true), Ok(false));
        assert_eq!(completed(Err(RecvTimeoutError::Timeout), true), Err("onlineTimeout"));
        assert_eq!(completed(Err(RecvTimeoutError::Timeout), false), Ok(true));
        assert!(!audible(&[0; 3200]));
    }

    #[test]
    #[ignore = "requires an installed Windows dictation language and a synthetic PCM WAV"]
    fn local_speech_from_fixture() {
        let wav = std::env::var("AI4U_TEST_SPEECH_WAV").unwrap();
        let bytes = std::fs::read(wav).unwrap();
        let data = bytes.windows(4).position(|v| v == b"data").unwrap() + 8;
        let samples = &bytes[data..];
        assert!(audible(samples));
        let (_keep, commands) = mpsc::channel();
        let text = apartment(|| recognize(samples, &commands)).unwrap().unwrap();
        println!("Synthetic speech: {text}");
        assert!(!text.trim().is_empty());
    }
}
