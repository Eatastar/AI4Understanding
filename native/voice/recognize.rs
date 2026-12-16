//! Optional Windows x64 worker. Reads at most 60 s of 16 kHz mono PCM from
//! stdin and returns only UTF-8 text. No temporary recording or audio device.
use std::ffi::{CStr, c_char, c_void};
use std::io::{Read, Write};

type Ptr = *const c_void;
type Str = *const c_char;

// Windows x64 ABI of sherpa-onnx v1.12.23, sherpa-onnx/c-api/c-api.h.
// The reader verifies the exact DLLs used to build this optional worker.
// Unused substructures remain zeroed, including their alignment padding.
#[repr(C)]
struct Config {
    sample_rate: i32,
    feature_dim: i32,
    transducer: [Str; 3],
    paraformer: Str,
    nemo_ctc: Str,
    whisper: [usize; 5],
    tdnn: Str,
    tokens: Str,
    threads: i32,
    debug: i32,
    provider: Str,
    model_type: Str,
    modeling_unit: Str,
    bpe: Str,
    telespeech: Str,
    sense_voice_model: Str,
    language: Str,
    use_itn: i32,
    moonshine: [Str; 4],
    fire_red: [Str; 2],
    dolphin: Str,
    zipformer: Str,
    canary: [usize; 5],
    wenet: Str,
    omnilingual: Str,
    medasr: Str,
    funasr_nano: [usize; 8],
    lm: [usize; 2],
    decoding_method: Str,
    max_paths: i32,
    hotwords: Str,
    hotword_score: f32,
    rules: [Str; 2],
    blank_penalty: f32,
    homophones: [Str; 3],
}

#[link(name = "sherpa-onnx-c-api", kind = "raw-dylib")]
unsafe extern "C" {
    fn SherpaOnnxCreateOfflineRecognizer(config: *const Config) -> Ptr;
    fn SherpaOnnxDestroyOfflineRecognizer(recognizer: Ptr);
    fn SherpaOnnxCreateOfflineStream(recognizer: Ptr) -> Ptr;
    fn SherpaOnnxDestroyOfflineStream(stream: Ptr);
    fn SherpaOnnxAcceptWaveformOffline(stream: Ptr, rate: i32, samples: *const f32, len: i32);
    fn SherpaOnnxDecodeOfflineStream(recognizer: Ptr, stream: Ptr);
    fn SherpaOnnxGetOfflineStreamResult(stream: Ptr) -> *const Str;
    fn SherpaOnnxDestroyOfflineRecognizerResult(result: *const Str);
}

fn transcribe(samples: &[f32]) -> Option<String> {
    let mut config: Config = unsafe { std::mem::zeroed() };
    config.sample_rate = 16_000;
    config.feature_dim = 80;
    config.threads = 3;
    config.provider = c"cpu".as_ptr();
    config.decoding_method = c"greedy_search".as_ptr();
    config.tokens = c"tokens.txt".as_ptr();
    config.sense_voice_model = c"model.int8.onnx".as_ptr();
    config.language = c"auto".as_ptr();
    config.use_itn = 1;
    unsafe {
        let recognizer = SherpaOnnxCreateOfflineRecognizer(&config);
        if recognizer.is_null() { return None; }
        let stream = SherpaOnnxCreateOfflineStream(recognizer);
        let mut text = None;
        if !stream.is_null() {
            SherpaOnnxAcceptWaveformOffline(stream, 16_000, samples.as_ptr(), samples.len() as i32);
            SherpaOnnxDecodeOfflineStream(recognizer, stream);
            let result = SherpaOnnxGetOfflineStreamResult(stream);
            if !result.is_null() {
                // The first field of OfflineRecognizerResult is const char *text.
                if !(*result).is_null() {
                    text = CStr::from_ptr(*result).to_str().ok().map(str::to_owned);
                }
                SherpaOnnxDestroyOfflineRecognizerResult(result);
            }
            SherpaOnnxDestroyOfflineStream(stream);
        }
        SherpaOnnxDestroyOfflineRecognizer(recognizer);
        text
    }
}

fn main() -> std::io::Result<()> {
    const MAX: usize = 60 * 16_000 * 2;
    let mut pcm = Vec::new();
    std::io::stdin().take((MAX + 1) as u64).read_to_end(&mut pcm)?;
    if pcm.len() > MAX || pcm.len() < 3200 || pcm.len() % 2 != 0 {
        return Err(std::io::ErrorKind::InvalidInput.into());
    }
    let samples: Vec<_> = pcm.chunks_exact(2)
        .map(|v| i16::from_le_bytes([v[0], v[1]]) as f32 / 32768.0)
        .collect();
    let text = transcribe(&samples).ok_or(std::io::ErrorKind::InvalidData)?;
    std::io::stdout().write_all(text.trim().as_bytes())
}
