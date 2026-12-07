"""Share the application from a finished Windows ZIP with the native builders.

stage reads local files only. build verifies the supplied ASAR before fetching
the target's official Electron runtime. No command fetches this project's releases.
"""

import argparse
import hashlib
import json
import os
import platform
import plistlib
import re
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
VERSION = META["version"]
ELECTRON = "44.9.0"
DEB_VERSION = VERSION.replace("-preview.", "~preview.")
RUNTIMES = {
    "macOS-arm64": "12d873a5ae98a6598e730402e9278c5d132e97ea1a4405a7713bec2a3e83921f",
    "macOS-x64": "fd9d60a1d6cbe98105c3cdd345f7dcca0961364650e6fbbf49d13e58b0f34786",
    "Linux-x64": "ecced7ecb55697f92ca870939c5988557faa8acd8c222c232cae5913d318c8b9",
    "Linux-arm64": "37fe4dfc34a6dd35d65816864cc6ba9484565cda5ad6d29022e0ee3969e0ea15",
}


def check(condition, message):
    if not condition:
        raise ValueError(message)


def stream_sha(fp):
    h = hashlib.sha256()
    for part in iter(lambda: fp.read(1024 * 1024), b""):
        h.update(part)
    return h.hexdigest()


def sha(path):
    with path.open("rb") as fp:
        return stream_sha(fp)


def run(*args, **opts):
    return subprocess.run(args, check=True, **opts)


def fetch(temp, base, name, digest):
    path = temp / name
    run("curl", "--fail", "--silent", "--show-error", "--location", "--retry", "3",
        "--proto", "=https", "--proto-redir", "=https", "--output", path, base + "/" + name)
    check(sha(path) == digest, f"Unexpected SHA-256 for {name}")
    return path


def app_payload(data):
    _, header_size, _, json_size = struct.unpack_from("<4I", data)
    files = json.loads(data[16:16 + json_size])["files"]
    def portable(entries):
        return all(not (entry.get("unpacked") or name.lower().endswith((".node", ".dll", ".so", ".dylib")))
                   and portable(entry.get("files", {})) for name, entry in entries.items())
    check(portable(files), "The Windows application needs platform-specific or unpacked files")
    pkg = files["package.json"]
    start = 8 + header_size + int(pkg["offset"])
    info = json.loads(data[start:start + pkg["size"]])
    check((info["version"], info["productName"], info["buildId"], info["buildTime"]) ==
          (VERSION, APP, META["buildId"], META["buildTime"]), "Application identity mismatch")
    check(info.get("desktopDistribution") is True and not info.get("dependencies")
          and info["main"] in files and "licenses" in files,
          "Expected the self-contained desktop payload")
    return data


def read_payload(path, expected_sha):
    check(re.fullmatch(r"[0-9a-f]{64}", expected_sha), "Expected a Windows build SHA-256")
    data = path.read_bytes()
    check(hashlib.sha256(data).hexdigest() == expected_sha, "Application payload SHA-256 mismatch")
    return app_payload(data)


def stage(windows, output):
    expected_name = f"{APP}-{VERSION}-Windows-x64.zip"
    check(windows.name == expected_name, "Expected the current version's Windows ZIP")
    checksum = windows.with_name(windows.name + ".sha256")
    sidecar = checksum.read_text(encoding="utf-8-sig").split()
    with windows.open("rb") as fp:
        digest = stream_sha(fp)
        check(sidecar == [digest, expected_name], "Windows ZIP checksum or filename mismatch")
        fp.seek(0)
        with ZipFile(fp) as archive:
            check(not any(name.startswith("resources/app.asar.unpacked/") for name in archive.namelist()),
                  "The Windows application needs unpacked files")
            entries = [item for item in archive.infolist() if item.filename == "resources/app.asar"]
            check(len(entries) == 1, "Expected exactly one resources/app.asar in the Windows ZIP")
            data = app_payload(archive.read(entries[0]))
    # Do not overwrite the input ZIP or its checksum if an incorrect output is supplied.
    check(output.resolve() not in (windows.resolve(), checksum.resolve()),
          "Use a separate output file for app.asar")
    output.write_bytes(data)
    return hashlib.sha256(data).hexdigest()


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


def build(temp, output, target, mac, arch, staged_payload, expected_sha):
    payload = read_payload(staged_payload, expected_sha)
    print("Verified Windows app.asar SHA-256", expected_sha, flush=True)
    upstream = "https://github.com/electron/electron/releases/download/v" + ELECTRON
    runtime = fetch(temp, upstream, f"electron-v{ELECTRON}-{'darwin' if mac else 'linux'}-{arch}.zip",
                    RUNTIMES[target])
    if mac:
        make_mac(temp, runtime, payload, output)
    else:
        make_linux(temp, runtime, payload, output, "amd64" if arch == "x64" else "arm64")
    output.with_name(output.name + ".sha256").write_text(f"{sha(output)}  {output.name}\n")


def smoke(temp, output, mac, arch, expected_sha):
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
        check(sha(app / "Contents/Resources/app.asar") == expected_sha, "Wrong macOS payload")
        # Launch Services follows the same bundle entry point as Finder.
        run("open", "-n", "-W", "--env", f"MARGIN_TEST_USER_DATA={profile}", "--env",
            f"MARGIN_SMOKE_REPORT={report}", app, "--args", "--smoke-test", "--hidden", timeout=120)
    else:
        check(os.getuid() != 0, "The smoke test must run as an ordinary user")
        install = Path("/opt/ai4understanding")
        check(sha(install / "resources/app.asar") == expected_sha, "Wrong installed payload")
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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="operation", required=True)
    staging = commands.add_parser("stage", help="Extract the ASAR from a local Windows ZIP and print its SHA-256")
    staging.add_argument("windows_zip", type=Path)
    staging.add_argument("out", type=Path)
    for command in ("build", "test"):
        sub = commands.add_parser(command)
        sub.add_argument("target", choices=RUNTIMES)
        sub.add_argument("out", type=Path)
        sub.add_argument("--payload-sha256", required=True, help="SHA-256 recorded by the Windows build")
        if command == "build":
            sub.add_argument("--payload", required=True, type=Path, help="ASAR extracted from that same Windows ZIP")
    args = parser.parse_args()
    if args.operation == "stage":
        print(stage(args.windows_zip, args.out))
        return
    os_name, architecture = args.target.split("-")
    is_mac = os_name == "macOS"
    check(platform.system() == ("Darwin" if is_mac else "Linux"), "Wrong build OS")
    check(platform.machine() in (("aarch64", "arm64") if architecture == "arm64" else ("x86_64",)), "Wrong CPU")
    check((META["productName"], META["devDependencies"]["electron"]) ==
          (APP, ELECTRON), "Update the pinned Electron runtime checksums for this build")
    args.out.mkdir(parents=True, exist_ok=True)
    package = args.out.resolve() / f"{APP}-{VERSION}-{args.target}.{'zip' if is_mac else 'deb'}"
    with tempfile.TemporaryDirectory(prefix="ai4u-preview-") as work:
        if args.operation == "build":
            build(Path(work), package, args.target, is_mac, architecture, args.payload, args.payload_sha256)
        else:
            smoke(Path(work), package, is_mac, architecture, args.payload_sha256)


if __name__ == "__main__":
    main()
