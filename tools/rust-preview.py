"""Build the native package on its target OS. Inputs are the shared UI and locked Cargo build."""
from pathlib import Path
from hashlib import sha256
import json, os, platform, plistlib, re, shutil, subprocess, sys, tempfile

ROOT = Path(__file__).resolve().parents[1]
CLIENT = ROOT / "outputs/client"
NATIVE = ROOT / "native"
VERSION = re.search(r'^version = "([0-9.]+)"', (NATIVE/"Cargo.toml").read_text(), re.M)[1]
NAME = "AI4Understanding"


def run(*args, **options):
    print("+", *args, flush=True)
    subprocess.run(args, check=True, **options)


def digest(p):
    return sha256(p.read_bytes()).hexdigest()


def notices(dirs, out):
    texts = []
    for path in sorted(set(dirs)):
        for p in sorted(path.iterdir()):
            if re.fullmatch(r'(licen[sc]e|notice|copying|copyright)([._-].*)?', p.name, re.I) and p.is_file():
                texts.append(path.name + " / " + p.name + "\n" + p.read_text("utf8", errors="replace"))
    if not texts:
        raise RuntimeError("Missing dependency notices")
    out.write_text("\n\n".join(texts), encoding="utf8")


def share(dest):
    dest.mkdir(parents=True, exist_ok=False)
    dist = CLIENT/"dist"
    for path in dist.rglob("*"):
        rel = path.relative_to(dist).as_posix()
        if path.is_symlink() or (path.is_file() and not (
            rel == "index.html" or rel.startswith(("assets/", "pdfjs/", "ebook/")))):
            raise ValueError(rel)
        if path.suffix.lower() in (".pdf",".map",".db",".log",".zip",".exe",".jsonl",".sqlite",".asar"):
            raise ValueError(rel)
    shutil.copytree(dist, dest/"dist")
    packages = [p.parent for p in (CLIENT/"node_modules/.pnpm").glob("*/node_modules/*/package.json")]
    packages += [p.parent for p in (CLIENT/"node_modules/.pnpm").glob("*/node_modules/@*/*/package.json")]
    notices([p for p in packages if not p.is_symlink()] + [CLIENT/"vendor/foliate-js"], dest/"UI-NOTICES.txt")
    shutil.copyfile(ROOT/"LICENSE", dest/"LICENSE")
    manifest = {p.relative_to(dest).as_posix():digest(p) for p in dest.rglob("*") if p.is_file()}
    (dest/"manifest.json").write_text(json.dumps(manifest, sort_keys=True))
    print("Shared UI", VERSION, len(manifest), digest(dest/"manifest.json"))


def payload(src, dst):
    manifest = json.loads((src/"manifest.json").read_text())
    actual = {p.relative_to(src).as_posix():digest(p) for p in src.rglob("*") if p.is_file() and p != src/"manifest.json"}
    if not actual or manifest != actual or any(p.is_symlink() for p in src.rglob("*")):
        raise ValueError("Payload verification failed")
    print("Verified UI", VERSION, len(manifest), digest(src/"manifest.json"))
    shutil.copytree(src, dst)
    triple = next(s.split(": ")[1] for s in subprocess.check_output(["rustc","-vV"],text=True).splitlines() if s.startswith("host:"))
    meta = json.loads(subprocess.check_output(["cargo","metadata","--locked","--filter-platform",triple,
        "--manifest-path",NATIVE/"Cargo.toml","--format-version","1"]))
    notices([Path(p["manifest_path"]).parent for p in meta["packages"] if p["source"]], dst/"RUST-NOTICES.txt")


def pdf():
    stream = "BT /F1 18 Tf 72 700 Td (Reader smoke) Tj ET\n"
    objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            f"<< /Length {len(stream)} >>\nstream\n{stream}endstream"]
    buf, offsets = "%PDF-1.4\n", []
    for i, obj in enumerate(objs, 1):
        offsets.append(len(buf))
        buf += f"{i} 0 obj\n{obj}\nendobj\n"
    xref = len(buf)
    buf += "xref\n0 6\n0000000000 65535 f \n"
    buf += "".join(f"{pos:010d} 00000 n \n" for pos in offsets)
    return (buf + f"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n").encode("ascii")


def smoke(exe, dist, tmp, *, installed=False):
    # Test a separate staging copy. The archive contains the pristine shared assets.
    profile = tmp/"blank"
    profile.mkdir()
    env = dict(os.environ, AI4U_LAB_TEST_ROOT=str(profile), AI4U_LAB_ISOLATED_PORT="1")
    for folder in (dist, profile):
        (folder/"sample.pdf").write_bytes(pdf())
    index = dist/"index.html"
    index.write_text(index.read_text().replace("<head>", '<head><script defer src="/smoke.js"></script>'))
    library, = (p.name for p in (dist/"assets").glob("pdf-*.js") if not p.name.startswith("pdf-color."))
    worker, = (p.name for p in (dist/"assets").glob("pdf.worker.min-*.mjs"))
    script = (ROOT/"tools/rust-smoke.js").read_text()
    (dist/"smoke.js").write_text(script.replace("__PDF_LIBRARY__","/assets/"+library)
                               .replace("__PDF_WORKER__","/assets/"+worker))
    if installed:
        # On disposable Linux runners only. Test the actual installed binary
        # at its AppArmor path, with a fixture UI. Never instrument the DEB.
        live = exe.parent/"app/dist"
        if os.environ.get("GITHUB_ACTIONS") != "true" or live != Path("/opt/ai4understanding-rust/app/dist"):
            raise RuntimeError("Installed smoke tests require a disposable Linux runner")
        for name in ("sample.pdf", "smoke.js"):
            if (live/name).exists():
                raise RuntimeError("Unexpected test file in installed package")
        shutil.copyfile(live/"index.html", tmp/"original.html")
    try:
        if installed:
            run("sudo","install","-m","0644",dist/"sample.pdf",dist/"smoke.js",index,live)
        proc = subprocess.run([exe], env=env, stdout=subprocess.PIPE, text=True, timeout=110)
    except subprocess.TimeoutExpired as e:
        print(e.stdout, flush=True)
        raise
    finally:
        if installed:
            run("sudo","install","-m","0644",tmp/"original.html",live/"index.html")
            run("sudo","rm","-f","--",live/"sample.pdf",live/"smoke.js")
    print(proc.stdout, flush=True)
    proc.check_returncode()
    if "WebKit smoke stage 9" not in proc.stdout or "WebKit close acknowledged" not in proc.stdout:
        raise RuntimeError("WebKit PDF, encrypted binding, Wiki or close test failed")


def mac(src, out, tmp, arch):
    app = tmp/(NAME+".app")
    contents = app/"Contents"
    resources = contents/"Resources"
    resources.mkdir(parents=True)
    exe = contents/"MacOS"/NAME
    exe.parent.mkdir()
    shutil.copy2(NATIVE/"target/release/ai4u-native",exe)
    payload(src, resources/"app")
    iconset = tmp/"AI4U.iconset"
    iconset.mkdir()
    for size in [16,32,128,256,512]:
        for scale in (1,2):
            n = str(size*scale)
            name = f"icon_{size}x{size}" + ("@2x" if scale==2 else "") + ".png"
            run("sips","-z",n,n,CLIENT/"desktop/icon.png","--out",iconset/name,stdout=subprocess.DEVNULL)
    run("iconutil","-c","icns",iconset,"-o",resources/"AI4U.icns")
    (contents/"Info.plist").write_bytes(plistlib.dumps(dict(CFBundleExecutable=NAME,
        CFBundleIdentifier="io.github.Eatastar.AI4Understanding.rust", CFBundleName=NAME,
        CFBundleDisplayName=NAME, CFBundlePackageType="APPL", CFBundleIconFile="AI4U",
        CFBundleVersion=VERSION, CFBundleShortVersionString=VERSION,
        NSHighResolutionCapable=True, LSMinimumSystemVersion="15.0", NSPrincipalClass="NSApplication",
        NSAppTransportSecurity={"NSAllowsLocalNetworking":True})))
    run("lipo",exe,"-verify_arch","arm64" if arch=="arm64" else "x86_64")
    run("otool","-L",exe)
    run("codesign","--force","--sign","-","--timestamp=none",app)
    run("codesign","--verify","--deep","--strict",app)
    package = out/f"{NAME}-{VERSION}-macOS-{arch}.zip"
    run("ditto","-c","-k","--keepParent","--norsrc",app,package)
    run("unzip","-tq",package)
    check = tmp/"test"
    run("ditto","-x","-k",package,check)
    run("codesign","--verify","--deep","--strict",check/app.name)
    smoke(check/exe.relative_to(tmp),check/app.name/"Contents/Resources/app/dist",tmp)
    return package


def apparmor(deb):
    # Ubuntu 24.04 restricts the user namespaces needed by WebKit's sandbox.
    # Grant userns to this single root-owned executable at its installed path.
    profile = "etc/apparmor.d/ai4understanding-rust"
    (deb/profile).parent.mkdir(parents=True)
    (deb/profile).write_text("""abi <abi/4.0>,
include <tunables/global>

profile ai4understanding-rust /opt/ai4understanding-rust/AI4Understanding flags=(unconfined) {
  userns,
  include if exists <local/ai4understanding-rust>
}
""")
    control = deb/"DEBIAN"
    (control/"conffiles").write_text(f"/{profile}\n")
    for name, action, options in (("postinst","configure","-r -W -T"), ("prerm","remove","-R")):
        script = control/name
        script.write_text(f"""#!/bin/sh
set -e
if [ "$1" = "{action}" ] && [ -f /{profile} ] && command -v apparmor_parser >/dev/null && aa-enabled -q; then
  apparmor_parser {options} /{profile}
fi
""")
        script.chmod(0o755)


def linux(src, out, tmp, arch):
    deb = tmp/"deb"
    root = deb/"opt/ai4understanding-rust"
    root.mkdir(parents=True)
    exe = root/NAME
    shutil.copy2(NATIVE/"target/release/ai4u-native",exe)
    payload(src, root/"app")
    desk = deb/"usr/share/applications/ai4understanding-rust.desktop"
    desk.parent.mkdir(parents=True)
    desk.write_text("[Desktop Entry]\nType=Application\nName=AI4Understanding (Rust)\n"
                    "Exec=/opt/ai4understanding-rust/AI4Understanding\nIcon=ai4understanding-rust\n"
                    "Categories=Education;Viewer;\nTerminal=false\n")
    icon=deb/"usr/share/pixmaps/ai4understanding-rust.png"
    icon.parent.mkdir(parents=True)
    shutil.copyfile(CLIENT/"desktop/icon.png",icon)
    control=deb/"DEBIAN/control"
    control.parent.mkdir()
    cpu = "arm64" if arch=="arm64" else "amd64"
    libc = subprocess.check_output(["getconf","GNU_LIBC_VERSION"],text=True).split()[-1]
    if not re.fullmatch(r"[0-9]+\.[0-9]+",libc):
        raise RuntimeError("Unknown glibc version")
    control.write_text(f"Package: ai4understanding-rust\nVersion: {VERSION}\nArchitecture: {cpu}\n"
        "Maintainer: Eatastar <noreply@github.com>\nSection: education\nPriority: optional\n"
        f"Depends: libc6 (>= {libc}), libgcc-s1, libwebkit2gtk-4.1-0 (>= 2.48), libgtk-3-0t64, libsecret-1-0, libssl3t64, libsdl2-2.0-0 (>= 2.30), ca-certificates\n"
        "Recommends: gnome-keyring, fonts-noto-cjk\n"
        "Description: AI4Understanding reading and personal wiki preview (Rust)\n")
    apparmor(deb)
    package=out/f"{NAME}-{VERSION}-Linux-{arch}.deb"
    run("dpkg-deb","--root-owner-group","--build",deb,package)
    run("dpkg-deb","--info",package)
    run("dpkg-deb","--extract",package,tmp/"test")
    testexe=tmp/"test"/exe.relative_to(deb)
    if digest(testexe)!=digest(exe) or "not found" in subprocess.check_output(["ldd",testexe],text=True):
        raise RuntimeError("Invalid Linux runtime")
    return package


def main():
    _, action, source, *args = sys.argv
    src = Path(source).resolve()
    if action=="share":
        return share(src)
    if action=="test-installed":
        exe = Path("/opt/ai4understanding-rust")/NAME
        with tempfile.TemporaryDirectory() as tmp:
            check = Path(tmp)/"package"
            run("dpkg-deb", "--extract", src, check)
            package_exe = check/exe.relative_to("/")
            if digest(exe) != digest(package_exe):
                raise RuntimeError("Installed executable differs from DEB")
            smoke(exe, package_exe.parent/"app/dist", Path(tmp), installed=True)
        return
    target, output = args
    out = Path(output).resolve()
    out.mkdir(parents=True,exist_ok=True)
    arch = {"x86_64":"x64","arm64":"arm64","aarch64":"arm64"}[platform.machine()]
    system = {"Linux":"Linux","Darwin":"macOS"}[platform.system()]
    if action!="pack" or target!=f"{system}-{arch}":
        raise ValueError("Use a native runner for each build")
    with tempfile.TemporaryDirectory() as tmp:
        f = (linux if system=="Linux" else mac)(src,out,Path(tmp),arch)
        checksum = digest(f)
        f.with_name(f.name+".sha256").write_text(f"{checksum}  {f.name}\n")
        print(f.name, f.stat().st_size, checksum)


if __name__=="__main__":
    main()
