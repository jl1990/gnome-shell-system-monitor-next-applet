import unittest
from pathlib import Path
from unittest.mock import patch

import benchmark as bench


class BenchmarkTests(unittest.TestCase):
    def test_stat_handles_process_names_with_spaces_and_parentheses(self):
        line = '42 (helper ) worker) S ' + '0 ' * 10 + '30 20 1 4 0 0 0 0 242 500 128'
        self.assertEqual(bench.parse_stat(line), (50, 128))

    def test_cpu_uses_wall_time_and_rss_uses_pages(self):
        points = [(1, 200, 256, {7}, {}, {}), (2, 210, 512, {7, 8}, {}, {}), (3, 250, 768, {9}, {}, {})]
        result = bench.summarize(points, hz=100, page_size=4096)
        self.assertEqual(result['shell_cpu_pct'], 25)
        self.assertEqual(result['shell_rss_mib'], 2)
        self.assertEqual(result['children_peak'], 2)
        self.assertEqual(result['children_seen'], 3)

    def test_nvidia_reader_cost_ignores_pid_changes_and_missing_samples(self):
        points = [(1, 0, 0, {7}, {7: (11, 256)}, {}),
                  (2, 0, 0, {7}, {7: (13, 256)}, {}),
                  (3, 0, 0, {8}, {8: (100, 1024)}, {})]
        result = bench.summarize(points, hz=100, page_size=4096)
        self.assertEqual(result['nvidia_cpu_pct'], 1)
        self.assertEqual(result['nvidia_rss_mib'], 2)

    def test_collectors_are_measured_separately(self):
        points = [(1, 0, 0, {7, 8}, {7: (11, 256)}, {8: (5, 512)}),
                  (2, 0, 0, {7, 8}, {7: (13, 256)}, {8: (8, 512)})]
        result = bench.summarize(points, hz=100, page_size=4096)
        self.assertEqual(result['nvidia_cpu_pct'], 2)
        self.assertEqual(result['sampler_cpu_pct'], 3)
        self.assertEqual(result['sampler_rss_mib'], 2)

    @patch('pathlib.Path.read_bytes')
    def test_only_reads_direct_python_children(self, read):
        read.return_value = b'/usr/bin/python3\0-I\0-B\0-u\0/fixture/pulse-panel@local.gnome/widgets/collectors/sampler.py\0'
        child = Path('/proc/7')
        self.assertFalse(bench.is_sampler(child, '7 (python3) S 20 ', 21))
        self.assertFalse(bench.is_sampler(child, '7 (other) S 21 ', 21))
        read.assert_not_called()
        self.assertTrue(bench.is_sampler(child, '7 (python3) S 21 ', 21))
        read.return_value = b'/usr/bin/python3\0/other/sampler.py\0'
        self.assertFalse(bench.is_sampler(child, '7 (python3) S 21 ', 21))

    def test_environment_cannot_use_live_display_or_settings(self):
        with patch.dict('os.environ', {'DISPLAY': ':0', 'WAYLAND_DISPLAY': 'wayland-0',
                                       'DBUS_SESSION_BUS_ADDRESS': 'old', 'DCONF_PROFILE': 'user'}):
            env = bench.environment(Path('/isolated'))
        for key in ('DISPLAY', 'WAYLAND_DISPLAY', 'DBUS_SESSION_BUS_ADDRESS', 'DCONF_PROFILE'):
            self.assertNotIn(key, env)
        self.assertEqual(env['GSETTINGS_BACKEND'], 'keyfile')
        for key in ('HOME', 'XDG_RUNTIME_DIR', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME'):
            self.assertTrue(env[key].startswith('/isolated'))


if __name__ == '__main__':
    unittest.main()
