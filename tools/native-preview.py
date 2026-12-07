"""Build and smoke-test native desktop previews using the published portable JS app.

The Windows ZIP and the upstream Electron archives are pinned independently.
The build reads just the ASAR from the Windows ZIP. No profile or local build
directory is used. Run on the same OS and architecture as the package.
"""

import argparse
import hashlib
import json
import os
import platform
import plistlib
import shutil
import stat
import struct
import subprocess
import tempfile
from pathlib import Path
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[1]
CLIENT = ROOT / "outputs/client"
META = json.loads((CLIENT / "package.json").read_bytes())
APP = "AI4Understanding"
VERSION = "0.1.46-preview.95"
ELECTRON = "44.9.0"
DEB_VERSION = VERSION.replace("-preview.", "~preview.")
WINDOWS_SHA = "663d878a54e4c95a98e92ed72d47755a9098564081e521145acec196cae940fc"
ASAR_SHA = "80dfdc5453b6727baedda756e9a6c02711c72d180a89ee53953e8fd4caaaf266"
RUNTIMES = {
    "macOS-arm64": "12d873a5ae98a6598e730402e9278c5d132e97ea1a4405a7713bec2a3e83921f",
    "macOS-x64": "fd9d60a1d6cbe98105c3cdd345f7dcca0961364650e6fbbf49d13e58b0f34786",
    "Linux-x64": "ecced7ecb55697f92ca870939c5988557faa8acd8c222c232cae5913d318c8b9",
    "Linux-arm64": "37fe4dfc34a6dd35d65816864cc6ba9484565cda5ad6d29022e0ee3969e0ea15",
}


def check(condition, message):
    if not condition:
        raise ValueError(message)


def sha(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for part in iter(lambda: f.read(1024 * 1024), b""):
            h.update(part)
    return h.hexdigest()


def run(*args, **opts):
    return subprocess.run(args, check=True, **opts)


def fetch(temp, base, name, digest):
    path = temp / name
    run("curl", "--fail", "--silent", "--show-error", "--location", "--retry", "3",
        "--proto", "=https", "--proto-redir", "=https", "--output", path, base + "/" + name)
    check(sha(path) == digest, f"Unexpected SHA-256 for {name}")
    return path


def app_payload(data):
    check(hashlib.sha256(data).hexdigest() == ASAR_SHA, "Unexpected application payload")
    _, header_size, _, json_size = struct.unpack_from("<4I", data)
    files = json.loads(data[16:16 + json_size])["files"]
    pkg = files["package.json"]
    start = 8 + header_size + int(pkg["offset"])
    info = json.loads(data[start:start + pkg["size"]])
    check((info["version"], info["productName"], info["buildId"]) ==
          (VERSION, APP, META["buildId"]), "Application identity mismatch")
    check(not info.get("dependencies") and info["main"] in files and "licenses" in files,
          "Expected the self-contained desktop payload")
    return data


def make_mac(temp, runtime, payload, output):
    unpack = temp / "electron"
    run("ditto", "-x", "-k", runtime, unpack)
    app = temp / (APP + ".app")
    (unpack / "Electron.app").rename(app)
    contents = app / "Contents"
    resources = contents / "Resources"
    (resources / "default_app.asar").unlink()
    (resources / "app.asar").write_bytes(payload)
    for name in ("LICENSE", "LICENSES.chromium.html"):
        shutil.copyfile(unpack / name, resources / ("Electron-" + name))
    (contents / "MacOS/Electron").rename(contents / "MacOS" / APP)
    info = contents / "Info.plist"
    plist = plistlib.loads(info.read_bytes())
    plist.update(CFBundleName=APP, CFBundleDisplayName=APP, CFBundleExecutable=APP,
                 CFBundleIdentifier="com.marginchat.desktop", CFBundleIconFile="AI4U.icns",
                 CFBundleShortVersionString=VERSION.split("-")[0],
                 CFBundleVersion=VERSION.rsplit(".", 1)[1], CFBundleGetInfoString=VERSION)
    info.write_bytes(plistlib.dumps(plist))
    icons = temp / "AI4U.iconset"
    icons.mkdir()
    for s in (16, 32, 128, 256, 512):
        for scale, suffix in ((1, ""), (2, "@2x")):
            run("sips", "-z", str(s * scale), str(s * scale), CLIENT / "desktop/icon.png",
                "--out", icons / f"icon_{s}x{s}{suffix}.png", stdout=subprocess.DEVNULL)
    run("iconutil", "-c", "icns", "-o", resources / "AI4U.icns", icons)
    # The upstream development ZIP has Mach-O signatures but omits the nested
    # bundles' resource seals. Seal each bundle from the inside out on the Mac.
    frameworks = contents / "Frameworks"
    nested = []
    for path in frameworks.rglob("*"):
        if path.is_symlink():
            continue
        if path.suffix == ".dylib" or path.name in ("app_shim_loader", "chrome_crashpad_handler", "ShipIt"):
            nested.append(path)
        elif path.is_dir() and path.suffix in (".framework", ".app", ".xpc"):
            nested.append(path)
    for item in [*sorted(nested, key=lambda p: len(p.parts), reverse=True), app]:
        run("codesign", "--force", "--sign", "-", "--timestamp=none", item)
    run("codesign", "--verify", "--deep", "--strict", app)
    run("ditto", "-c", "-k", "--keepParent", "--norsrc", app, output)


def make_linux(temp, runtime, payload, output, arch):
    root = temp / "debian"
    app = root / "opt/ai4understanding"
    app.mkdir(parents=True)
    run("unzip", "-q", runtime, "-d", app)
    (app / "electron").rename(app / "ai4understanding")
    (app / "resources/default_app.asar").unlink()
    (app / "resources/app.asar").write_bytes(payload)
    # dpkg assigns root ownership. Chromium can use its upstream sandbox helper
    # on desktops that restrict unprivileged user namespaces.
    (app / "chrome-sandbox").chmod(0o4755)
    bindir = root / "usr/bin"
    bindir.mkdir(parents=True)
    (bindir / "ai4understanding").symlink_to("../../opt/ai4understanding/ai4understanding")
    icon = root / "usr/share/icons/hicolor/512x512/apps/ai4understanding.png"
    icon.parent.mkdir(parents=True)
    shutil.copyfile(CLIENT / "desktop/icon.png", icon)
    menu = root / "usr/share/applications/ai4understanding.desktop"
    menu.parent.mkdir(parents=True)
    menu.write_text("[Desktop Entry]\nType=Application\nName=AI4Understanding\n"
                    "Comment=Read papers and build a personal wiki\nExec=/usr/bin/ai4understanding\n"
                    "Icon=ai4understanding\nTerminal=false\nCategories=Education;Office;\n")
    control = root / "DEBIAN/control"
    control.parent.mkdir()
    control.write_text(f"""Package: ai4understanding
Version: {DEB_VERSION}
Architecture: {arch}
Maintainer: Eatastar <95568948+Eatastar@users.noreply.github.com>
Section: education
Priority: optional
Depends: libc6, libgtk-3-0 | libgtk-3-0t64, libnss3, libnspr4, libasound2 | libasound2t64, libgbm1, libx11-6, libxcomposite1, libxdamage1, libxext6, libxfixes3, libxrandr2, libxkbcommon0, libdrm2, libdbus-1-3, libcups2 | libcups2t64, libatk-bridge2.0-0 | libatk-bridge2.0-0t64
Homepage: https://github.com/Eatastar/AI4Understanding
Description: AI-assisted PDF reader and personal wiki (preview)
 Read and annotate papers, discuss a passage and organize sources in a wiki.
""")
    run("dpkg-deb", "-Zxz", "-z3", "--root-owner-group", "--build", root, output)


def published_payload(temp):
    project = "https://github.com/Eatastar/AI4Understanding/releases/download/v" + VERSION
    windows = fetch(temp, project, f"{APP}-{VERSION}-Windows-x64.zip", WINDOWS_SHA)
    with ZipFile(windows) as archive:
        return app_payload(archive.read("resources/app.asar"))


def build(temp, output, target, mac, arch, staged_payload=None):
    upstream = "https://github.com/electron/electron/releases/download/v" + ELECTRON
    payload = published_payload(temp) if staged_payload is None else app_payload(staged_payload.read_bytes())
    runtime = fetch(temp, upstream, f"electron-v{ELECTRON}-{'darwin' if mac else 'linux'}-{arch}.zip",
                    RUNTIMES[target])
    if mac:
        make_mac(temp, runtime, payload, output)
    else:
        make_linux(temp, runtime, payload, output, "amd64" if arch == "x64" else "arm64")
    output.with_name(output.name + ".sha256").write_text(f"{sha(output)}  {output.name}\n")


def smoke(temp, output, mac, arch):
    check(output.with_name(output.name + ".sha256").read_text().split() ==
          [sha(output), output.name], "Delivery checksum mismatch")
    profile, report = temp / "blank profile", temp / "startup.json"
    env = {"MARGIN_TEST_USER_DATA": str(profile), "MARGIN_SMOKE_REPORT": str(report)}
    if mac:
        unpack = temp / "Finder test"
        run("ditto", "-x", "-k", output, unpack)
        app = unpack / (APP + ".app")
        check(list(unpack.iterdir()) == [app], "Unexpected ZIP contents")
        exe = app / "Contents/MacOS" / APP
        cpu = subprocess.check_output(["lipo", "-archs", exe], text=True).strip()
        check(cpu == ("x86_64" if arch == "x64" else "arm64"), "Unexpected Mach-O architecture")
        run("codesign", "--verify", "--deep", "--strict", app)
        check(sha(app / "Contents/Resources/app.asar") == ASAR_SHA, "Wrong macOS payload")
        # Launch Services follows the same bundle entry point as Finder.
        run("open", "-n", "-W", "--env", f"MARGIN_TEST_USER_DATA={profile}", "--env",
            f"MARGIN_SMOKE_REPORT={report}", app, "--args", "--smoke-test", "--hidden", timeout=120)
    else:
        check(os.getuid() != 0, "The smoke test must run as an ordinary user")
        install = Path("/opt/ai4understanding")
        check(sha(install / "resources/app.asar") == ASAR_SHA, "Wrong installed payload")
        helper = (install / "chrome-sandbox").stat()
        check(helper.st_uid == 0 and stat.S_IMODE(helper.st_mode) == 0o4755, "Incorrect sandbox helper mode")
        run("desktop-file-validate", "/usr/share/applications/ai4understanding.desktop")
        run("xvfb-run", "-a", "/usr/bin/ai4understanding", "--smoke-test", "--hidden",
            env={**os.environ, **env}, timeout=120)
    r = json.loads(report.read_bytes())
    for key in ("packaged", "started", "rendererLoaded", "defaultDemo", "demoStreaming",
                "unauthorizedBlocked", "noPackagedKey", "exitSaveAcknowledged", "passed"):
        check(r.get(key) is True, f"Smoke test failed: {key}, {r}")
    check(r["rendererErrors"] == 0 and not r.get("rendererCrash"), "Renderer failed")
    print("Verified native desktop preview:", output.name, sha(output), json.dumps(r))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=["build", "test", "stage"])
    parser.add_argument("target", choices=RUNTIMES, nargs="?")
    parser.add_argument("out", type=Path)
    parser.add_argument("--payload", type=Path, help="Staged Windows app.asar with the pinned digest")
    args = parser.parse_args()
    if args.operation == "stage":
        check(args.target is None and args.payload is None, "Stage only accepts an output file")
        with tempfile.TemporaryDirectory(prefix="ai4u-stage-") as work:
            args.out.write_bytes(published_payload(Path(work)))
        raise SystemExit(0)
    check(args.target is not None, "Select the native build target")
    os_name, architecture = args.target.split("-")
    is_mac = os_name == "macOS"
    check(platform.system() == ("Darwin" if is_mac else "Linux"), "Wrong build OS")
    check(platform.machine() in (("aarch64", "arm64") if architecture == "arm64" else ("x86_64",)), "Wrong CPU")
    check((META["version"], META["productName"], META["devDependencies"]["electron"]) ==
          (VERSION, APP, ELECTRON), "Update the pinned release inputs for this build")
    args.out.mkdir(parents=True, exist_ok=True)
    package = args.out.resolve() / f"{APP}-{VERSION}-{args.target}.{'zip' if is_mac else 'deb'}"
    with tempfile.TemporaryDirectory(prefix="ai4u-preview-") as work:
        if args.operation == "build":
            build(Path(work), package, args.target, is_mac, architecture, args.payload)
        else:
            smoke(Path(work), package, is_mac, architecture)
