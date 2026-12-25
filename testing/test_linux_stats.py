"""Deterministic fake procfs/sysfs tests for the Linux reader."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'pulse-panel@local.gnome/widgets'))
from collectors.linux import Linux, smart_health, text


class LinuxTests(unittest.TestCase):
    def setUp(self):
        tree = tempfile.TemporaryDirectory()
        self.addCleanup(tree.cleanup)
        self.root = Path(tree.name)
        self.now = 10
        self.reader = Linux(self.root, lambda: self.now)

    def put(self, path, text):
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(str(text) + '\n')

    def metrics(self, **changes):
        path = 'run/pulse-panel/metrics.json'
        data = dict(time=99, cpuPower=51.2, smart={'sda': 'FAIL'})
        self.put(path, json.dumps({**data, **changes}))
        (self.root / path).chmod(0o640)
        return self.root / path

    @staticmethod
    def owned_by_root(fd):
        attrs = list(os.stat(fd))
        attrs[4] = 0
        return os.stat_result(attrs)

    @patch('collectors.linux.time.time', return_value=100)
    def test_service_fills_power_and_health_gaps(self, _):
        self.metrics()
        self.put('proc/diskstats', '8 0 sda 1 0 0 0 1 0 0 0 0 10 0')
        with patch('collectors.linux.os.fstat', self.owned_by_root):
            self.assertEqual(self.reader.sample(False)['cpuPower'], 51.2)
            self.assertEqual(self.reader.sample(True)['disks'][0]['smart'], 'FAIL')
            self.metrics(smart={'sda': 'not supported'})
            self.assertIsNone(self.reader.sample(True)['disks'][0]['smart'])
            with patch.object(self.reader, '_cpu_power', return_value=0):
                self.assertEqual(self.reader.sample(False)['cpuPower'], 0)

    @patch('collectors.linux.time.time', return_value=100)
    def test_service_rejects_bad_source(self, _):
        path = self.metrics()
        with patch('collectors.linux.os.fstat') as info:
            info.return_value.st_uid = 1001
            self.assertIsNone(self.reader.sample(False)['cpuPower'])
        with patch('collectors.linux.os.fstat', self.owned_by_root):
            for mode in (0o660, 0o644):
                path.chmod(mode)
                self.assertIsNone(self.reader.sample(False)['cpuPower'])
            for changes in (dict(time=79), dict(time=101), dict(time=True),
                            dict(cpuPower=-2), dict(cpuPower=float('inf')),
                            dict(cpuPower=True), dict(extra='x' * 65536)):
                self.metrics(**changes)
                self.assertIsNone(self.reader.sample(False)['cpuPower'])
            self.metrics()
            path.symlink_to(path.rename(path.with_suffix('.target')))
            self.assertIsNone(self.reader.sample(False)['cpuPower'])

    def test_partial_and_lightweight(self):
        self.put('proc/stat', 'cpu3 10 0 0 90 0 0 0 0')
        data = self.reader.sample(False)
        for key in ('cores', 'temperatures', 'disks', 'networks', 'throttling'):
            self.assertEqual(data[key], [])
        self.assertIsNone(data['cpuPower'])
        self.assertIsNone(self.reader.sample(True)['cores'][0]['mhz'])

    def test_fans_only_in_details_keep_stopped_and_labeled_channels(self):
        base = 'sys/class/hwmon/hwmon1/'
        self.put(base + 'name', 'chip')
        self.put(base + 'fan1_input', 0)
        self.put(base + 'fan2_input', 1201)
        self.put(base + 'fan2_label', 'Header A')
        self.put(base + 'fan3_input', -1)
        self.put(base + 'fan4_input', 'invalid')
        self.put(base + 'fan5_input', '1_000')
        self.put(base + 'fan_aux_input', 1300)
        with patch('collectors.linux.text', wraps=text) as read:
            self.assertEqual(self.reader.sample(False)['fans'], [])
            self.assertFalse(any(c.args[0].name.startswith('fan') for c in read.call_args_list))
        self.assertEqual(self.reader.sample(True)['fans'], [
            dict(name='chip · fan1', rpm=0), dict(name='chip · Header A', rpm=1201)])
        (self.root / base / 'fan1_input').unlink()
        self.assertEqual(self.reader.sample(True)['fans'], [dict(name='chip · Header A', rpm=1201)])

    def test_fan_hotplug_and_duplicate_chips(self):
        self.assertEqual(self.reader.sample(True)['fans'], [])
        for i in [0, 1]:
            base = f'sys/class/hwmon/hwmon{i}/'
            self.put(base + 'name', 'chip')
            self.put(base + 'fan1_input', 900)
        self.now += 61
        self.assertEqual(len({f['name'] for f in self.reader.sample(True)['fans']}), 2)

    def test_cpu_avoids_double_counting_guests(self):
        self.put('proc/stat', 'cpu0 20 0 5 10 5 0 0 0 5 0')
        self.put('sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq', 3400000)
        self.assertIsNone(self.reader.sample(True)['cores'][0]['load'])
        self.put('proc/stat', 'cpu0 25 0 5 24 6 0 0 0 10 0')
        self.now += 1
        self.assertEqual(self.reader.sample(True)['cores'], [{'id': 0, 'load': 25, 'mhz': 3400}])

    def test_disk_deltas_and_temperature(self):
        self.put('proc/diskstats', '8 0 sda 1 0 0 0 1 0 0 0 0 10 0\n8 1 sda1 1 0 0 0 1 0 0 0 0 10 0')
        self.put('sys/class/block/sda/device/hwmon/hwmon3/temp1_input', 35250)
        disks = self.reader.sample(True)['disks']
        self.assertEqual(len(disks), 1)
        self.assertIsNone(disks[0]['busy'])
        self.assertIsNone(disks[0]['smart'])
        self.put('proc/diskstats', '8 0 sda 4 0 0 25 3 0 0 15 0 510 0')
        self.now += 2
        disk = self.reader.sample(True)['disks'][0]
        self.assertEqual(disk['busy'], 25)
        self.assertEqual(disk['latency'], 8)
        self.assertAlmostEqual(disk['temperature'], 35.25)
        self.now += 1
        self.assertIsNone(self.reader.sample(True)['disks'][0]['latency'])

    def test_network_rates_peak_and_reset(self):
        def read(rx, tx):
            self.put('proc/net/dev', f' eth0: {rx} 0 0 0 0 0 0 0 {tx} 0 0 0 0 0 0 0')
            self.now += 2
            return self.reader.sample(True)['networks'][0]
        self.put('sys/class/net/eth0/speed', 1000)
        self.assertIsNone(read(50, 100)['down'])
        self.assertEqual(read(250, 400)['peakUp'], 150)
        self.assertEqual(read(300, 410), dict(name='eth0', rx=300, tx=410, down=25, up=5,
                                              peakDown=100, peakUp=150, speed=1000))
        self.assertIsNone(read(0, 0)['down'])

    def test_rapl_wrap_and_throttling_events(self):
        package = 'sys/class/powercap/intel-rapl:0/'
        thermal = 'sys/devices/system/cpu/cpu0/thermal_throttle/core_throttle_count'
        self.put(package + 'name', 'package-0')
        self.put(package + 'energy_uj', 95000000)
        self.put(package + 'max_energy_range_uj', 100000000)
        self.put(thermal, 5)
        self.assertIsNone(self.reader.sample(False)['cpuPower'])
        self.put(package + 'energy_uj', 15000000)
        self.put(thermal, 6)
        self.now += 2
        data = self.reader.sample(False)
        self.assertEqual(data['cpuPower'], 10)
        self.assertTrue(data['throttling'])
        self.assertFalse(self.reader.sample(False)['throttling'])

    def test_hwmon_fallback_ignores_graphics(self):
        for i, chip in enumerate(['amdgpu', 'k10temp']):
            base = f'sys/class/hwmon/hwmon{i}/'
            self.put(base + 'name', chip)
            self.put(base + 'power1_input', (i + 1) * 10000000)
        self.put(base + 'temp1_label', 'Tctl')
        self.put(base + 'temp1_input', 66750)
        data = self.reader.sample(True)
        self.assertEqual(data['cpuPower'], 20)
        self.assertIn('Tctl', data['temperatures'][0]['name'])
        self.assertAlmostEqual(data['temperatures'][0]['value'], 66.75)

    def test_identical_sensor_labels_on_different_chips_are_distinct(self):
        for i in [0, 1]:
            base = f'sys/class/hwmon/hwmon{i}/'
            self.put(base + 'name', 'nvme')
            self.put(base + 'temp1_label', 'Composite')
            self.put(base + 'temp1_input', 46000)
        sensors = self.reader.sample(True)['temperatures']
        self.assertEqual(len({sensor['name'] for sensor in sensors}), 2)

    @patch('collectors.linux.subprocess.run')
    def test_smart_nonzero_health_bit_and_timeout(self, run):
        run.return_value = subprocess.CompletedProcess([], 8, stdout='{"smart_status":{"passed":false}}')
        self.assertEqual(smart_health('/dev/sda'), 'FAIL')
        self.assertIn('standby', run.call_args.args[0])
        self.assertLessEqual(run.call_args.kwargs['timeout'], 3)
        run.side_effect = subprocess.TimeoutExpired([], 2)
        self.assertIsNone(smart_health('/dev/sda'))


if __name__ == '__main__':
    unittest.main()
