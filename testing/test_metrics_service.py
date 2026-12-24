"""These tests run without privileges or hardware."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch, Mock

BASE = Path(__file__).resolve().parents[1] / 'support/metrics'


def module(name):
    spec = importlib.util.spec_from_file_location(name, BASE / (name + '.py'))
    obj = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(obj)
    return obj


metrics = module('metrics')
installer = module('install')


class MetricsTests(unittest.TestCase):
    def test_energy_requires_two_good_samples_of_same_package_set(self):
        sample = metrics.Energy()
        self.assertIsNone(sample.watts(1, {'a': (1000000, 100000000)}))
        self.assertEqual(sample.watts(6, {'a': (51000000, 100000000)}), 10)
        self.assertEqual(sample.watts(11, {'a': (1000000, 100000000)}), 10)
        self.assertIsNone(sample.watts(16, {}))
        self.assertIsNone(sample.watts(21, {'b': (1000, 10000)}))

    def test_packages_exclude_subdomains(self):
        with tempfile.TemporaryDirectory() as tmp:
            for i, name in enumerate(['package-0', 'core', 'uncore']):
                path = Path(tmp) / f'intel-rapl:{i}'
                path.mkdir()
                for key, value in [('name', name), ('energy_uj', '5'), ('max_energy_range_uj', '50')]:
                    (path / key).write_text(value)
            self.assertEqual(metrics.read_energy(Path(tmp)), {'package-0': (5, 50)})

    def test_smart_allows_only_whole_physical_disks(self):
        for name in ['../sda', 'sda1', 'nvme0n1p2', 'loop0', 'md0', '-d', 'nvme1', 'sdz;id']:
            self.assertFalse(metrics.DISK.fullmatch(name))
        for name in ['sda', 'sdaa', 'nvme1n1']:
            self.assertTrue(metrics.DISK.fullmatch(name))

    @patch.object(metrics.subprocess, 'run')
    def test_no_serial_or_invented_health(self, run):
        run.return_value = Mock(stdout=b'{"serial_number":"hidden","smart_status":{"passed":false}}')
        self.assertEqual(metrics.health('sda'), 'FAIL')
        cmd = run.call_args.args[0]
        self.assertEqual(cmd[0], '/usr/sbin/smartctl')
        self.assertIn('standby,2,2', cmd)
        self.assertIn('-H', cmd)
        run.return_value.stdout = b'{"smart_status":{"passed":1}}'
        self.assertIsNone(metrics.health('sda'))
        run.return_value.stdout = b'invalid'
        self.assertIsNone(metrics.health('nvme0n1'))
        self.assertIsNone(metrics.health('../sda'))
        self.assertEqual(run.call_count, 3)

    def test_snapshot_replaces_without_partial_writes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            metrics.publish(root, 2, {'sda': 'PASS'})
            metrics.publish(root, 42, {'sda': 'FAIL'})
            path = root / 'metrics.json'
            self.assertEqual(path.stat().st_mode & 0o777, 0o640)
            data = json.loads(path.read_text())
            self.assertEqual(set(data), {'time', 'cpuPower', 'smart'})
            self.assertEqual(data['cpuPower'], 42)
            self.assertEqual(data['smart'], {'sda': 'FAIL'})
            self.assertEqual(list(root.iterdir()), [path])

    def test_private_primary_group_only(self):
        user = Mock(pw_uid=1025, pw_gid=1025, pw_name='sample')
        with patch.object(installer.pwd, 'getpwuid', return_value=user), \
             patch.object(installer.pwd, 'getpwall', return_value=[user]), \
             patch.object(installer.grp, 'getgrgid', return_value=Mock(gr_mem=[])) as group:
            self.assertEqual(installer.private_group(1025), 1025)
            group.return_value = Mock(gr_mem=['other'])
            with self.assertRaises(SystemExit):
                installer.private_group(1025)

    def test_foreign_installation_not_overwritten(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'foreign'
            path.write_text('existing unrelated program')
            with self.assertRaises(SystemExit):
                installer.check_target(path)
            link = path.parent / 'link'
            link.symlink_to(path)
            with self.assertRaises(SystemExit):
                installer.check_target(link)


if __name__ == '__main__':
    unittest.main()
