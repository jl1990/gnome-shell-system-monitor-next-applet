import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'pulse-panel@local.gnome/widgets'))
from collectors import processes


class ProcessTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.clock = 10
        timer = patch.object(processes.time, 'monotonic', side_effect=lambda: self.clock)
        timer.start()
        self.addCleanup(timer.stop)
        self.monitor = processes.Processes(self.root)
        self.addCleanup(self.monitor.close)

    def stat(self, pid, ticks, rss_mib, start=1):
        path = self.root / str(pid)
        path.mkdir(exist_ok=True)
        pages = rss_mib * 2**20 // os.sysconf('SC_PAGE_SIZE')
        line = f'{pid} (sample ) worker) S ' + '0 ' * 10 + f'{ticks} 0 0 0 0 0 0 0 {start} 0 {pages}'
        (path / 'stat').write_text(line)
        (path / 'cmdline').write_text('private-argument')

    def test_baseline_delta_and_reused_pid(self):
        self.stat(41, 22, 256)
        self.assertIsNone(self.monitor.sample(False)['processes'][0]['cpu'])
        self.clock += 2
        self.stat(41, 22 + 3 * os.sysconf('SC_CLK_TCK'), 128)
        self.assertEqual(self.monitor.sample(False)['processes'], [
            {'name': 'sample ) worker', 'pid': 41, 'start': 1, 'cpu': 150, 'ram': 128}])
        self.clock += 1
        self.stat(41, 3000, 100, start=8)
        self.assertIsNone(self.monitor.sample(False)['processes'][0]['cpu'])

    def test_top_memory_and_cpu_survive_limit_and_transient_errors(self):
        for pid in range(1, 50):
            self.stat(pid, 0, pid)
        self.monitor.sample(False)
        self.clock += 1
        self.stat(1, 400, 1)
        (self.root / '22' / 'stat').unlink()
        (self.root / '23' / 'stat').write_text('broken')
        rows = self.monitor.sample(False)['processes']
        self.assertLessEqual(len(rows), 30)
        self.assertEqual(len(set(row['pid'] for row in rows)), len(rows))
        self.assertIn(1, [row['pid'] for row in rows])
        self.assertIn(49, [row['pid'] for row in rows])

    def test_docker_stats_units_and_missing_data(self):
        rows = processes.parse_docker('worker\t125.25%\t1.5GiB / 4GiB\n'
                                      'empty\t0.00%\t512KiB / 10GiB\n'
                                      'bad\t--\t--\n')
        self.assertEqual(rows, [{'name': 'worker', 'cpu': 125.25, 'ram': 1536},
                                {'name': 'empty', 'cpu': 0, 'ram': 0.5}])

    def test_docker_opt_in_and_cancellation(self):
        stopped = threading.Event()

        def wait_for_kill(timeout):
            stopped.wait(min(1, timeout))
            return '', None

        with patch.dict(os.environ, {'DOCKER_CONTEXT': 'other', 'DOCKER_HOST': 'tcp://other'}), \
                patch.object(processes.subprocess, 'Popen') as launch:
            child = launch.return_value
            child.communicate.side_effect = wait_for_kill
            child.kill.side_effect = stopped.set
            child.returncode = 0
            self.assertEqual(self.monitor.sample(False)['dockerStatus'], 'disabled')
            launch.assert_not_called()
            self.assertEqual(self.monitor.sample(True)['dockerStatus'], 'loading')
            self.monitor.sample(True)
            self.assertEqual(launch.call_count, 1)
            args, kwargs = launch.call_args
            self.assertIn('unix:///run/docker.sock', args[0])
            self.assertNotIn('DOCKER_HOST', kwargs['env'])
            self.assertNotIn('DOCKER_CONTEXT', kwargs['env'])
            self.monitor.sample(False)
            self.assertTrue(stopped.wait(0.2))
            self.assertEqual(self.monitor.sample(False)['containers'], [])

    def test_timeout_is_bounded_even_if_reader_cleanup_fails(self):
        with patch.object(processes.subprocess, 'Popen') as launch:
            child = launch.return_value
            child.communicate.side_effect = [subprocess.TimeoutExpired('docker', 6), OSError()]
            result = []
            self.monitor._read_docker(child, result)
            self.assertEqual(result, [([], 'unavailable')])
            child.kill.assert_called_once()
            self.assertIsNotNone(child.communicate.call_args.kwargs.get('timeout'))

    def test_missing_docker_is_not_a_sampling_failure(self):
        with patch.object(processes.subprocess, 'Popen', side_effect=FileNotFoundError) as launch:
            self.stat(41, 0, 128)
            self.assertEqual(self.monitor.sample(True)['dockerStatus'], 'unavailable')
            self.assertEqual(self.monitor.sample(True)['processes'][0]['ram'], 128)
            self.assertEqual(launch.call_count, 1)


if __name__ == '__main__':
    unittest.main()
