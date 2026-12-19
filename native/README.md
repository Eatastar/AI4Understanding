# AI4Understanding · Rust 0.2.21

The Rust service and reader UI are shared across the desktop hosts. Windows uses WebView2, Linux uses GTK 3 with WebKitGTK 4.1, and macOS uses Cocoa with WKWebView. Node.js and pnpm build the static UI. They are not included in the native packages.

On Ubuntu install `libsdl2-dev` to build. The DEB depends on the system `libsdl2-2.0-0` library. When WebKit lacks a Gamepad API, the focused reader receives standard button positions and stick values from SDL. CI exercises SDL hotplug with a virtual controller and checks the cursor and guide in the packaged WebKit app using simulated input. Physical devices and Bluetooth drivers still need hardware testing.

The macOS and Linux profiles are independent of the Electron version. File access starts with a native file selection and a matching SHA-256 digest. Dragged files without a native file grant use the existing embedded copy fallback. The local service listens only on loopback and starts with a one-use ticket. Credential and path tokens are encrypted using AES-256-GCM, with a per-user key stored by Keychain or Secret Service. Unlock the system keyring to save model connections. Windows uses DPAPI.

## Reading with an Xbox controller

Press a button to wake the controller while a book is open. The reader accepts the standard Gamepad API layout and the 15-button Bluetooth Xbox layout that Windows WebView2 can expose without a standard mapping. Use the right stick to scroll and LB or RB to move between chapters or PDF pages. Aim the left stick at the first character, press A, then move to the last character. Use the left and right D-pad buttons to fine-tune either end. Press A again to open the question or B to cancel. A selection stays within one chapter or PDF page and needs selectable text.

Press A on a highlight to reopen it. If annotations overlap, use the D-pad to choose one and press A. Use X to start a new selection inside a highlight. In an annotation, left and right cycle through notes at the same location. Find the controller guide in the home menu or reading settings, or press Menu (≡) while reading.

In a chat, annotation or follow-up on Windows, press X to start dictation and X again to finish. B cancels. Review the text and press A to send. Scrolling vertically with the right stick hides the pointer. Move the left stick to bring it back. B returns to the document. Y opens the deletion dialog, where A confirms and B cancels.

Dictation defaults to AI4U-Voice or Windows desktop speech recognition. The waveform icon next to Translate opens **Dictation settings**. For online recognition, choose a saved official [DeepSeek speech API](https://api-docs.deepseek.com/zh-cn/guides/asr/) connection or a service compatible with the [audio transcription endpoint](https://developers.openai.com/api/docs/guides/speech-to-text). For the latter, enter the service’s transcription model. The request sends a WAV file and model to `/audio/transcriptions` and expects a JSON `text` field. Chat and translation keep their model selections.

The controller guide toggles online recognition with X. Without an explicit choice, this shortcut and earlier opt-ins use the active official DeepSeek connection, or the only eligible official DeepSeek connection. With an explicit choice, a changed destination or missing profile requires review. The reader never retries with another provider.

Stop within 60 seconds. Online recognition sends only the current recording to the selected service and may incur charges. Cancelling, switching away while recording or timing out discards the recording before upload. Cancelling after submission ignores the result but cannot recall audio already sent.

### Optional local speech pack on Windows x64

Place `AI4U-Voice` beside the versioned reader folder (shared across previews) or inside it next to the EXE. Only launch the reader. It verifies the pack before starting an offline worker. After each question, the worker releases its model memory. A damaged pack is rejected. There is no automatic network fallback.

The separate worker in `voice/recognize.rs` targets the Windows x64 C ABI of [sherpa-onnx v1.12.23](https://github.com/k2-fsa/sherpa-onnx/releases/tag/v1.12.23). It accepts 16 kHz mono signed 16-bit PCM via stdin. It returns UTF-8 text via stdout. For the local preview use the three DLLs from the shared MT Release no-TTS archive with [SenseVoiceSmall](https://github.com/FunAudioLLM/SenseVoice) INT8 (2024-07-17, model and tokens). Keep the upstream license files and model attribution with the pack.

Build the worker separately with `rustc --edition=2024 -C opt-level=s -C strip=symbols -C panic=abort voice/recognize.rs -o AI4U-Voice.exe`. The SHA-256 list in `src/voice_pack.rs` identifies the tested pack, including the precise worker binary. If rebuilding, verify the worker against synthetic speech and refresh its digest before building the host. Keep model weights and binaries out of the source tree.

## Windows builds

Build the UI in [outputs/client](../outputs/client/README.md) with `AI4U_NATIVE_VERSION` set to the Cargo version. Leave `AI4U_WEBKIT` unset for WebView2. Use the Windows GNU Rust toolchain and MinGW binutils from this directory. With the compiled resource file in the Cargo target directory, run the following commands in PowerShell.

```powershell
cargo test --release --locked
windres -i lab.rc -O coff -o target/lab.o
cargo rustc --release --locked --bin ai4u-native -- -C "link-arg=$PWD\target\lab.o"
```

Place the executable as `AI4U-Native.exe` next to `AI4U.ico` (from `assets/icon.ico`), the matching x64 `WebView2Loader.dll` from the locked WebView2 dependency, the project license and dependency notices. Copy the built UI to `app/dist` in that same directory. Use a fresh staging directory for every release.

## macOS and Linux builds

See [the workflow](../.github/workflows/rust-previews.yml) for the exact steps. Build the web assets once under `outputs/client` with `AI4U_WEBKIT=1` and `AI4U_NATIVE_VERSION` set to the version in Cargo.toml. Run `python3 tools/rust-preview.py share /path/to/new-ui-directory` from the repository root. On each target run `cargo test --release --locked` and `cargo build --release --locked` in this directory. Use a native build host with the system WebKit SDK, a disposable user profile, a working keyring and a desktop display for packaging. Build the Linux packages on Ubuntu 24.04 LTS. For each architecture, CI installs the same DEB on 24.04 and 26.04 and runs a separate UI smoke test under a temporary user profile. On Ubuntu 24.04, WebKit needs user namespaces to create its sandbox. The DEB supplies an AppArmor profile for the installed executable at `/opt/ai4understanding-rust/AI4Understanding`. Package installation and removal load and unload this one profile on AppArmor systems. The global namespace policy stays in place. On macOS set `MACOSX_DEPLOYMENT_TARGET=15.0`.

The packaging command `python3 tools/rust-preview.py pack /path/to/ui TARGET /path/to/output` verifies the UI manifest and the machine architecture. The four targets are Linux-x64, Linux-arm64, macOS-x64 and macOS-arm64. It creates the archive before adding a temporary PDF and test script to an extracted copy for the launch test. Only the archive and its checksum are retained. No installation or public release download is needed for this check.
