"""Offline update checks. Never install a package or request a live release."""
import hashlib
import io
import json
from pathlib import Path
import stat
import sys
import unittest
from unittest.mock import patch
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'pulse-panel@local.gnome/widgets/collectors'))
import update


def bundle(extra=None, **metadata):
    info = {'uuid': update.UUID, 'version-name': '1.2.0', 'shell-version': ['50']}
    info.update(metadata)
    data = io.BytesIO()
    with zipfile.ZipFile(data, 'w') as archive:
        archive.writestr('metadata.json', json.dumps(info))
        archive.writestr('extension.js', '// placeholder')
        if extra is not None:
            archive.writestr(extra, 'extra')
    return data.getvalue()


def release(data, **options):
    asset = dict(id=14, name='pulse-panel.zip', digest='sha256:' + hashlib.sha256(data).hexdigest())
    return dict(tag_name='v1.2.0', assets=[asset], **options)


class UpdateTests(unittest.TestCase):
    def test_numeric_version_order_and_stable_only(self):
        self.assertGreater(update.version('1.10.0'), update.version('1.9.9'))
        for invalid in ['v1.1.0', '1.1', '1.1.0-rc', '1.02.0']:
            with self.assertRaises(ValueError):
                update.version(invalid)
        with self.assertRaises(ValueError):
            update.inspect_release(release(bundle(), prerelease=True), '1.1.0')
        self.assertFalse(update.inspect_release(release(bundle()), '1.2.0')['available'])

    def test_checksum_file_fallback_matches_exact_filename(self):
        data = bundle()
        details = release(data)
        details['assets'][0].pop('digest')
        details['assets'].append({'name': 'SHA256SUMS', 'id': 42})
        digest = hashlib.sha256(data).hexdigest()
        with patch.object(update, 'download_asset', return_value=f'{digest}  {update.ARCHIVE}\n'.encode()):
            self.assertEqual(update.inspect_release(details, '1.0.0')['digest'], digest)
        with patch.object(update, 'download_asset', return_value=f'{digest}  wrong.zip\n'.encode()):
            with self.assertRaises(ValueError):
                update.inspect_release(details, '1.0.0')

    def test_package_identity_shell_compatibility_and_paths(self):
        update.validate(bundle(), '1.2.0', '50')
        link = zipfile.ZipInfo('link')
        link.external_attr = (stat.S_IFLNK | 0o777) << 16
        for data in [bundle('../other'), bundle('/tmp/other'), bundle('a\\b'), bundle(link),
                     bundle(uuid='different'), bundle(**{'version-name': '1.3.0'}),
                     bundle(**{'shell-version': ['49']})]:
            with self.assertRaises(ValueError):
                update.validate(data, '1.2.0', '50')
        with patch.object(update, 'MAX_UNPACKED', 64):
            with self.assertRaises(ValueError):
                update.validate(bundle(), '1.2.0', '50')

    def test_only_confirmed_release_can_be_installed(self):
        data = bundle()
        asset = update.inspect_release(release(data), '1.1.0')
        with patch.object(update, 'download_asset', return_value=data) as fetch, \
                patch.object(update, 'install_archive') as install:
            with self.assertRaises(ValueError):
                update.install(asset, '1.3.0', '50')
            fetch.assert_not_called()
            with self.assertRaises(ValueError):
                update.install(dict(asset, digest='0' * 64), '1.1.0', '50')
            install.assert_not_called()
            update.install(asset, '1.1.0', '50')
            install.assert_called_once_with(data)

    def test_redirects_stay_on_github(self):
        for url in ['http://api.github.com', 'https://other.invalid/release', 'file:///tmp/archive']:
            with self.assertRaises(ValueError):
                update.require_github(url)
        update.require_github('https://release-assets.githubusercontent.com/asset')


if __name__ == '__main__':
    unittest.main()
