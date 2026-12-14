"""Create the signed resource pack served from updates/latest.qtp on both mirrors."""

import argparse
import io
import os
from pathlib import Path
import re
import subprocess
import tempfile
from xml.etree import ElementTree
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parents[1]
ASSETS = ('index.html', 'style.css', 'physics.js', 'rules.js', 'view.js', 'game.js')
ANDROID = '{http://schemas.android.com/apk/res/android}'
VERSION = re.compile(r'(0|[1-9][0-9]{0,8})(\.(0|[1-9][0-9]{0,8})){2}')
MAX_BYTES = 512 * 1024


def version_tuple(value):
    if not VERSION.fullmatch(value):
        raise ValueError('Use a version such as 0.7.1.')
    return tuple(map(int, value.split('.')))


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT, encoding='utf-8')


def check_native_base(base, manifest):
    base_manifest = ElementTree.fromstring(git('show', f'{base}:app/AndroidManifest.xml'))
    if base_manifest.get(ANDROID + 'versionCode') != manifest.get(ANDROID + 'versionCode'):
        raise ValueError('The native base must match the APK targeted by the resource pack.')
    paths = ('app', 'build-apk.ps1')
    changed = set(git('diff', '--name-only', base, '--', *paths).splitlines())
    changed.update(git('ls-files', '--others', '--exclude-standard', '--', *paths).splitlines())
    native = changed - {f'app/assets/{name}' for name in ASSETS}
    if native:
        raise ValueError('These changes need an APK release:\n' + '\n'.join(sorted(native)))


def archive(files):
    output = io.BytesIO()
    with ZipFile(output, 'w') as zipped:
        for name, data in files.items():
            zipped.writestr(ZipInfo(name), data, ZIP_DEFLATED)
    result = output.getvalue()
    if len(result) > MAX_BYTES or sum(map(len, files.values())) > MAX_BYTES:
        raise ValueError('The resource pack exceeds the APK loader limit.')
    return result


def prior_version(path):
    with ZipFile(path) as bundle:
        with ZipFile(io.BytesIO(bundle.read('payload.zip'))) as payload:
            _, code, version = payload.read('version.txt').decode('utf-8').splitlines()
    return code, version


def build(args):
    manifest = ElementTree.parse(ROOT / 'app/AndroidManifest.xml').getroot()
    native_version = manifest.get(ANDROID + 'versionName')
    native_code = manifest.get(ANDROID + 'versionCode')
    version = version_tuple(args.version)
    if version <= version_tuple(native_version):
        raise ValueError('The game version must be newer than the native APK version.')
    check_native_base(args.base or f'v{native_version}', manifest)
    if args.output.is_file():
        previous_code, previous_version = prior_version(args.output)
        if previous_code == native_code and version <= version_tuple(previous_version):
            raise ValueError('Choose a new version above the currently published game pack.')

    notes = args.notes_file.read_text(encoding='utf-8-sig').strip()
    if not notes:
        raise ValueError('Provide update notes.')
    public_key = subprocess.check_output(['openssl', 'pkey', '-in', args.key, '-pubout', '-outform', 'DER'])
    if public_key != (ROOT / 'app/assets/hot-update-public.der').read_bytes():
        raise ValueError('The signing key does not match the public key in the APK.')

    files = {'version.txt': f'qingtai-hot-v1\n{native_code}\n{args.version}\n'.encode(), 'notes.txt': notes.encode()}
    files.update({name: (ROOT / 'app/assets' / name).read_bytes() for name in ASSETS})
    # Guests load the exact asset set served by the host, including this identifier.
    marker = f"'/{native_version}'".encode()
    if files['game.js'].count(marker) != 1:
        raise ValueError('Check the LAN version marker in game.js against the APK version.')
    files['game.js'] = files['game.js'].replace(marker, f"'/{args.version}'".encode())
    with tempfile.TemporaryDirectory(prefix='qingtai-hot-') as temporary:
        payload = Path(temporary) / 'payload.zip'
        payload.write_bytes(archive(files))
        signature = subprocess.check_output(['openssl', 'dgst', '-sha256', '-sign', args.key, payload])
        bundle = archive({'payload.zip': payload.read_bytes(), 'payload.sig': signature})

    args.output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=args.output.parent, delete=False) as staging:
        staging.write(bundle)
    staged = Path(staging.name)
    try:
        staged.replace(args.output)
    finally:
        staged.unlink(missing_ok=True)
    print(f'Signed game v{args.version} for APK v{native_version} ({len(bundle)} bytes)')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--version', required=True)
    parser.add_argument('--notes-file', required=True, type=Path)
    parser.add_argument('--base', help='Exact commit or tag used to build the native APK')
    parser.add_argument('--output', type=Path, default=ROOT / 'updates/latest.qtp')
    parser.add_argument('--key', type=Path, default=os.environ.get('QINGTAI_HOT_SIGNING_KEY'))
    options = parser.parse_args()
    if options.key is None:
        local = os.environ.get('LOCALAPPDATA')
        if local is None:
            parser.error('Set --key or QINGTAI_HOT_SIGNING_KEY.')
        options.key = Path(local) / 'CueRoomBuild/release-keys/qingtai-content-rsa.pem'
    try:
        build(options)
    except (OSError, ValueError, subprocess.CalledProcessError) as failure:
        parser.exit(1, f'{failure}\n')
