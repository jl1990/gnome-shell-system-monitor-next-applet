"""User-initiated Pulse Panel releases. No background requests or credentials."""
import hashlib
import io
import json
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, ProxyHandler, Request
import zipfile

UUID = 'pulse-panel@local.gnome'
ARCHIVE = 'pulse-panel.zip'
API = 'https://api.github.com/repositories/1510057573/releases'
MAX_ARCHIVE = 16 * 1024 * 1024
MAX_UNPACKED = 48 * 1024 * 1024


def version(text):
    if not re.fullmatch(r'(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)', text):
        raise ValueError('Expected stable semantic version')
    return tuple(map(int, text.split('.')))


def require_github(url):
    endpoint = urlsplit(url)
    if endpoint.scheme != 'https' or endpoint.netloc not in {
        'api.github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'
    }:
        raise ValueError('Unexpected release host')


class GitHubRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        require_github(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch(url, accept, limit):
    require_github(url)
    req = Request(url, headers={'User-Agent': 'agent-client', 'Accept': accept})
    opener = build_opener(ProxyHandler({}), GitHubRedirect())
    with opener.open(req, timeout=15) as response:
        payload = response.read(limit + 1)
    if len(payload) > limit:
        raise ValueError('Oversized response')
    return payload


def download_asset(asset_id, limit):
    if type(asset_id) is not int or asset_id <= 0:
        raise ValueError('Invalid asset ID')
    return fetch(f'{API}/assets/{asset_id}', 'application/octet-stream', limit)


def inspect_release(release, installed):
    if release.get('draft') or release.get('prerelease') or not release['tag_name'].startswith('v'):
        raise ValueError('Expected published release')
    target = release['tag_name'][1:]
    if version(target) <= version(installed):
        return {'available': False, 'version': installed}
    assets = {asset['name']: asset for asset in release['assets']}
    archive = assets[ARCHIVE]
    digest = archive.get('digest')
    if not digest:
        sums = download_asset(assets['SHA256SUMS']['id'], 65536).decode('utf-8')
        matches = re.findall(r'^([0-9a-f]{64}) [ *]' + re.escape(ARCHIVE) + r'$', sums, re.M)
        if len(matches) != 1:
            raise ValueError('Expected one package checksum')
        digest = 'sha256:' + matches[0]
    if not re.fullmatch(r'sha256:[0-9a-f]{64}', digest):
        raise ValueError('Invalid package checksum')
    return {'available': True, 'version': target, 'asset': archive['id'], 'digest': digest[7:]}


def validate(data, target, shell):
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        entries = archive.infolist()
        if len(entries) > 1024 or sum(f.file_size for f in entries) > MAX_UNPACKED:
            raise ValueError('Package exceeds limits')
        names = set()
        for entry in entries:
            name = entry.filename.rstrip('/')
            kind = stat.S_IFMT(entry.external_attr >> 16)
            if (name in names or '\\' in name or entry.orig_filename != entry.filename or
                    any(part in ('', '.', '..') for part in name.split('/')) or
                    kind not in (0, stat.S_IFREG, stat.S_IFDIR) or entry.flag_bits & 1):
                raise ValueError('Invalid ZIP entry')
            names.add(name)
        if 'extension.js' not in names or archive.testzip() is not None:
            raise ValueError('Incomplete package')
        metadata = json.loads(archive.read('metadata.json'))
        if metadata['uuid'] != UUID or metadata['version-name'] != target or shell not in metadata['shell-version']:
            raise ValueError('Extension identity or compatibility mismatch')


def install_archive(data):
    with tempfile.TemporaryDirectory(prefix='pulse-update-') as folder:
        path = Path(folder) / ARCHIVE
        path.write_bytes(data)
        subprocess.run(['gnome-extensions', 'install', '--force', str(path)],
                       check=True, capture_output=True, timeout=30)


def install(confirmation, installed, shell):
    if version(confirmation['version']) <= version(installed):
        raise ValueError('Not a newer release')
    data = download_asset(confirmation['asset'], MAX_ARCHIVE)
    if hashlib.sha256(data).hexdigest() != confirmation['digest']:
        raise ValueError('Package changed')
    validate(data, confirmation['version'], shell)
    install_archive(data)


def main():
    metadata = Path(__file__).resolve().parents[2] / 'metadata.json'
    installed = json.loads(metadata.read_text(encoding='utf-8'))['version-name']
    command = sys.argv[1]
    if command not in ('check', 'install'):
        raise ValueError('Unknown command')
    release = json.loads(fetch(API + '/latest', 'application/vnd.github+json', 1024 * 1024))
    result = inspect_release(release, installed)
    if command == 'install':
        # The release may have changed between the two user confirmations.
        if not result['available'] or result != json.loads(sys.argv[2]):
            raise ValueError('Release changed')
        shell = subprocess.check_output(['gnome-shell', '--version'], text=True, timeout=5)
        install(result, installed, re.search(r'\b[0-9]+\b', shell).group())
        result = {'installed': True}
    print(json.dumps(result))


if __name__ == '__main__':
    try:
        main()
    except Exception:
        # Keep local paths and signed asset URLs out of logs.
        sys.exit(1)
