"""Render the AI4U SVG into the checked-in native app icons."""

import argparse
import os
import subprocess
from pathlib import Path
from shutil import which
from tempfile import TemporaryDirectory

from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
LOGO = ROOT / 'public' / 'assets' / 'ai4u-logo.svg'
DESTINATION = ROOT.parents[1] / 'native' / 'assets'
ICON_SIZES = (16, 24, 32, 48, 64, 128, 256)


def find_browser():
    for name in ('chromium', 'google-chrome', 'chrome', 'msedge'):
        browser = which(name)
        if browser:
            return browser
    if os.name == 'nt':
        program_files = os.environ.get('ProgramFiles(x86)', 'C:/Program Files (x86)')
        browser = Path(program_files) / 'Microsoft' / 'Edge' / 'Application' / 'msedge.exe'
        if browser.is_file():
            return str(browser)
    return None


def render_logo(browser):
    with TemporaryDirectory(prefix='ai4u-brand-') as temporary:
        directory = Path(temporary).resolve()
        html = directory / 'logo.html'
        html.write_text(
            '<!doctype html><meta charset="UTF-8"><style>html,body{margin:0;overflow:hidden}'
            'svg{display:block;width:512px;height:512px}</style>' + LOGO.read_text(encoding='utf-8'),
            encoding='utf-8',
        )
        raster = directory / 'logo.png'
        subprocess.run([
            browser, '--headless', '--disable-gpu', '--disable-background-networking',
            '--no-first-run', '--hide-scrollbars', '--force-device-scale-factor=1',
            '--window-size=512,512', '--default-background-color=00000000',
            f'--user-data-dir={directory / "profile"}', f'--screenshot={raster}', html.as_uri(),
        ], check=True, timeout=45, stdout=subprocess.DEVNULL)
        with Image.open(raster) as source:
            image = source.convert('RGBA')
    if image.size != (512, 512) or image.getpixel((0, 0))[3] != 0:
        raise RuntimeError('Expected a 512×512 logo with transparent corners')
    return image


def write_icons(logo):
    DESTINATION.mkdir(exist_ok=True)
    logo.save(DESTINATION / 'icon.png')
    logo.save(DESTINATION / 'icon.ico', sizes=[(size, size) for size in ICON_SIZES])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser', help='Path to a Chromium-based browser for offline SVG rendering')
    args = parser.parse_args()
    browser = args.browser or find_browser()
    if not browser:
        parser.error('Pass the path to a Chromium-based browser with --browser')
    logo = render_logo(browser)
    write_icons(logo)


if __name__ == '__main__':
    main()
