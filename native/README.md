# AI4Understanding · Rust 0.2.11

The Rust service and reader UI are shared across the desktop hosts. Windows uses WebView2, Linux uses GTK 3 with WebKitGTK 4.1, and macOS uses Cocoa with WKWebView. Node.js and pnpm build the static UI. They are not included in the native packages.

The macOS and Linux profiles are independent of the Electron version. File access starts with a native file selection and a matching SHA-256 digest. Dragged files without a native file grant use the existing embedded copy fallback. The local service listens only on loopback and starts with a one-use ticket. Credential and path tokens are encrypted using AES-256-GCM, with a per-user key stored by Keychain or Secret Service. Unlock the system keyring to save model connections. Windows uses DPAPI.

## Native builds

See [the workflow](../.github/workflows/rust-previews.yml) for the exact steps. Build the web assets once under `outputs/client` with `AI4U_WEBKIT=1` and `AI4U_NATIVE_VERSION` set to the version in Cargo.toml. Run `python3 tools/rust-preview.py share /path/to/new-ui-directory` from the repository root. On each target run `cargo test --release --locked` and `cargo build --release --locked` in this directory. Use a native build host with the system WebKit SDK, a disposable user profile, a working keyring and a desktop display for packaging. Use Ubuntu 26.04 LTS for the Linux builds. The DEBs rely on the system WebKit sandbox and include no host policy or install scripts. On macOS set `MACOSX_DEPLOYMENT_TARGET=15.0`.

The packaging command `python3 tools/rust-preview.py pack /path/to/ui TARGET /path/to/output` verifies the UI manifest and the machine architecture. The four targets are Linux-x64, Linux-arm64, macOS-x64 and macOS-arm64. It creates the archive before adding a temporary PDF and test script to an extracted copy for the launch test. Only the archive and its checksum are retained. No installation or public release download is needed for this check.
