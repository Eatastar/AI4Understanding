//! One explicitly completed utterance. No client filename, language hint,
//! document, draft or chat metadata is sent to the transcription service.
use super::{LIMIT, RATE};
use crate::{profiles, store::random};
use reqwest::RequestBuilder;
use std::{sync::mpsc, time::Duration};

pub(super) fn run(
    request: RequestBuilder,
    runtime: tokio::runtime::Handle,
    samples: Vec<u8>,
    commands: &mpsc::Receiver<bool>,
) -> Result<Option<String>, &'static str> {
    if super::cancelled(commands) { return Ok(None); }
    let job = runtime.spawn(async move { transcribe(request, &samples).await });
    while !job.is_finished() {
        if !matches!(commands.recv_timeout(Duration::from_millis(30)), Err(mpsc::RecvTimeoutError::Timeout)) {
            job.abort();
            return Ok(None);
        }
    }
    runtime.block_on(job).map_err(|_| "onlineFailed")?.map(Some)
}

fn multipart(samples: &[u8], boundary: &str) -> Vec<u8> {
    let len = samples.len() as u32;
    let mut body = Vec::with_capacity(samples.len() + 384);
    body.extend_from_slice(format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"speech.wav\"\r\nContent-Type: audio/wav\r\n\r\n"
    ).as_bytes());
    body.extend_from_slice(b"RIFF");
    body.extend_from_slice(&(36 + len).to_le_bytes());
    body.extend_from_slice(b"WAVEfmt \x10\0\0\0\x01\0\x01\0");
    body.extend_from_slice(&(RATE as u32 / 2).to_le_bytes());
    body.extend_from_slice(&(RATE as u32).to_le_bytes());
    body.extend_from_slice(b"\x02\0\x10\0data");
    body.extend_from_slice(&len.to_le_bytes());
    body.extend_from_slice(samples);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    body
}

pub(super) async fn transcribe(
    request: RequestBuilder,
    samples: &[u8],
) -> Result<String, &'static str> {
    if samples.is_empty() || samples.len() > LIMIT * RATE || samples.len() % 2 != 0 {
        return Err("onlineFailed");
    }
    let boundary = random();
    let response = request
        .timeout(Duration::from_secs(22))
        .header("content-type", format!("multipart/form-data; boundary={boundary}"))
        .body(multipart(samples, &boundary))
        .send()
        .await
        .map_err(|_| "onlineFailed")?;
    match response.status().as_u16() {
        401 | 403 => return Err("onlineConfig"),
        402 => return Err("onlineBalance"),
        429 | 503 => return Err("onlineBusy"),
        _ => {}
    }
    let bytes = profiles::payload(response, 128 * 1024).await.map_err(|_| "onlineFailed")?;
    let value: serde_json::Value = serde_json::from_slice(&bytes).map_err(|_| "onlineFailed")?;
    value["text"].as_str().map(|s| s.trim().to_owned()).ok_or("onlineFailed")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn single_file_is_pcm_wav_without_source_metadata() {
        let samples = [12, 43, 55, 66];
        let body = multipart(&samples, "unit");
        let start = body.windows(4).position(|v| v == b"RIFF").unwrap();
        let wav = &body[start..];
        assert_eq!(&wav[4..8], &40u32.to_le_bytes());
        assert_eq!(&wav[8..16], b"WAVEfmt ");
        assert_eq!(&wav[20..24], &[1, 0, 1, 0]);
        assert_eq!(&wav[24..28], &16000u32.to_le_bytes());
        assert_eq!(&wav[28..32], &32000u32.to_le_bytes());
        assert_eq!(&wav[32..40], b"\x02\0\x10\0data");
        assert_eq!(&wav[40..44], &4u32.to_le_bytes());
        assert_eq!(&wav[44..48], &samples);
        assert_eq!(&wav[48..], b"\r\n--unit--\r\n");
    }

    #[test]
    #[ignore = "requires explicit online access and a synthetic 16 kHz mono PCM fixture"]
    fn asr_online_synthetic() {
        let base = std::path::PathBuf::from(std::env::var_os("AI4U_TEST_SPEECH_PROFILE").unwrap());
        let wav = std::fs::read(std::env::var_os("AI4U_TEST_SPEECH_WAV").unwrap()).unwrap();
        assert_eq!(&wav[20..24], &[1, 0, 1, 0]);
        assert_eq!(&wav[24..28], &16000u32.to_le_bytes());
        assert_eq!(&wav[34..36], &16u16.to_le_bytes());
        let data = wav.windows(4).position(|w| w == b"data").unwrap();
        let len = u32::from_le_bytes(wav[data + 4..data + 8].try_into().unwrap()) as usize;
        let pcm = wav[data + 8..data + 8 + len].to_vec();
        let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
        let (_keep, commands) = mpsc::channel();
        let request = profiles::speech_request(&base).expect("No eligible official ASR connection");
        let now = std::time::Instant::now();
        let text = run(request, rt.handle().clone(), pcm, &commands).unwrap().unwrap();
        println!("Synthetic audio {} ms, request {} ms, {text}", len * 1000 / RATE, now.elapsed().as_millis());
        assert!(!text.is_empty());
    }
}
