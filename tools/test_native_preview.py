"""Offline regression tests for sharing the finished Windows application."""

import hashlib
import importlib.util
import json
import struct
import subprocess
import sys
import tempfile
import unittest
import warnings
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

spec = importlib.util.spec_from_file_location("native_preview", Path(__file__).with_name("native-preview.py"))
preview = importlib.util.module_from_spec(spec)
spec.loader.exec_module(preview)


def asar(**changes):
    pkg = dict(productName=preview.APP, version=preview.VERSION, buildId=preview.META["buildId"],
               buildTime=preview.META["buildTime"], main="main.cjs", desktopDistribution=True)
    pkg.update(changes)
    data = json.dumps(pkg).encode()
    header = json.dumps({"files": {"package.json": {"size": len(data), "offset": "0"},
                                   pkg["main"]: {"size": 0, "offset": str(len(data))},
                                   "licenses": {"files": {}}}}).encode()
    pad = (-len(header)) % 4
    return struct.pack("<4I", 4, 8 + len(header) + pad, 4 + len(header) + pad, len(header)) + header + bytes(pad) + data


class WindowsPayloadTest(unittest.TestCase):
    def setUp(self):
        self.work = tempfile.TemporaryDirectory()
        self.addCleanup(self.work.cleanup)
        self.root = Path(self.work.name)
        self.zip = self.root / f"{preview.APP}-{preview.VERSION}-Windows-x64.zip"
        self.sidecar = self.zip.with_name(self.zip.name + ".sha256")
        self.output = self.root / "app.asar"
        self.data = asar()
        self.digest = hashlib.sha256(self.data).hexdigest()
        self.write_zip([("resources/app.asar", self.data)])

    def write_zip(self, entries):
        with warnings.catch_warnings(), ZipFile(self.zip, "w") as z:
            warnings.simplefilter("ignore", UserWarning)
            for name, data in entries:
                z.writestr(name, data)
        self.sidecar.write_text(f"{preview.sha(self.zip)}  {self.zip.name}\n")

    def test_exact_bytes_from_final_zip(self):
        with patch.object(preview, "fetch", side_effect=AssertionError("Unexpected network request")):
            self.assertEqual(preview.stage(self.zip, self.output), self.digest)
            self.assertEqual(preview.read_payload(self.output, self.digest), self.data)

    def test_requires_matching_checksum_and_filename(self):
        for contents in ("0" * 64 + "  " + self.zip.name, preview.sha(self.zip) + "  other.zip"):
            with self.subTest(contents=contents):
                self.sidecar.write_text(contents)
                with self.assertRaisesRegex(ValueError, "checksum"):
                    preview.stage(self.zip, self.output)
        self.sidecar.unlink()
        with self.assertRaises(FileNotFoundError):
            preview.stage(self.zip, self.output)
        self.assertFalse(self.output.exists())

    def test_rejects_missing_or_duplicate_or_unpacked_app(self):
        item = ("resources/app.asar", self.data)
        for entries in ([], [item, item], [item, ("resources/app.asar.unpacked/native.node", b"x")]):
            with self.subTest(count=len(entries)):
                self.write_zip(entries)
                with self.assertRaises(ValueError):
                    preview.stage(self.zip, self.output)
                self.assertFalse(self.output.exists())

    def test_rejects_other_version_build_or_native_addon(self):
        for override in ({"version": "0.0.0"}, {"buildId": "another-build"}, {"buildTime": "another-time"},
                         {"main": "native.node"}, {"desktopDistribution": False}):
            with self.subTest(override=override):
                self.write_zip([("resources/app.asar", asar(**override))])
                with self.assertRaises(ValueError):
                    preview.stage(self.zip, self.output)
                self.assertFalse(self.output.exists())

    def test_prevents_replacing_windows_delivery(self):
        for target in (self.zip, self.sidecar):
            before = target.read_bytes()
            with self.assertRaisesRegex(ValueError, "separate output"):
                preview.stage(self.zip, target)
            self.assertEqual(target.read_bytes(), before)

    def test_missing_or_damaged_transfer_stops_before_network(self):
        def build(digest):
            preview.build(self.root, self.root / "test.deb", "Linux-x64", False, "x64", self.output, digest)
        with patch.object(preview, "fetch", side_effect=AssertionError("Unexpected network request")) as fetch:
            with self.assertRaises(FileNotFoundError):
                build(self.digest)
            self.output.write_bytes(self.data + b"x")
            for expected in ("", "0" * 64, self.digest):
                with self.assertRaisesRegex(ValueError, "SHA-256"):
                    build(expected)
            fetch.assert_not_called()

    def test_each_native_builder_receives_identical_bytes(self):
        preview.stage(self.zip, self.output)
        for target in preview.RUNTIMES:
            os_name, arch = target.split("-")
            mac = os_name == "macOS"
            out = self.root / (target + (".zip" if mac else ".deb"))
            def package(temp, runtime, payload, output, *args):
                self.assertEqual(payload, self.data)
                output.write_bytes(b"Synthetic native package")
            with self.subTest(target=target), patch.object(preview, "fetch", return_value=self.root / "runtime") as fetch, \
                 patch.object(preview, "make_mac" if mac else "make_linux", side_effect=package):
                preview.build(self.root, out, target, mac, arch, self.output, self.digest)
                fetch.assert_called_once_with(self.root, "https://github.com/electron/electron/releases/download/v" + preview.ELECTRON,
                                              f"electron-v{preview.ELECTRON}-{'darwin' if mac else 'linux'}-{arch}.zip",
                                              preview.RUNTIMES[target])
                self.assertEqual(out.with_name(out.name + ".sha256").read_text().split(), [preview.sha(out), out.name])

    def test_cli_requires_explicit_source(self):
        for args in (["stage", str(self.output)], ["build", "Linux-x64", str(self.root)],
                     ["build", "Linux-x64", str(self.root), "--payload", str(self.output)]):
            res = subprocess.run([sys.executable, "-B", preview.__file__, *args], capture_output=True, text=True)
            self.assertEqual(res.returncode, 2)
            self.assertIn("required", res.stderr)


if __name__ == "__main__":
    unittest.main()
