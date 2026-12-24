import unittest
from unittest.mock import patch

import regression as qa


class RegressionTests(unittest.TestCase):
    @patch('regression.subprocess.check_output')
    def test_shell_activation_and_legacy_states(self, output):
        for state in ('ACTIVE', 'ENABLED', 'DISABLED', 'INACTIVE', 'INITIALIZED'):
            output.return_value = f'  State: {state}\n'
            active = state in ('ACTIVE', 'ENABLED')
            qa.check_state({}, active)
            with self.assertRaises(RuntimeError):
                qa.check_state({}, not active)
        for state in ('ERROR', 'UNKNOWN', ''):
            output.return_value = f'  State: {state}\n'
            with self.assertRaises(RuntimeError):
                qa.check_state({}, False)

    def test_quiet_run_cancels_fixed_shell_cost(self):
        off = dict(shell_cpu_pct=5, shell_rss_mib=350)
        on = dict(shell_cpu_pct=6, shell_rss_mib=370, growth_mib=4)
        metrics = qa.deltas(off, on)
        self.assertEqual(metrics, {'cpu_points': 1, 'rss_mib': 20, 'growth_mib': 4})
        qa.enforce(metrics, dict(cpu_points=1, rss_mib=30, growth_mib=5))

    def test_report_multiple_budget_violations(self):
        with self.assertRaisesRegex(RuntimeError, 'cpu_points.*growth_mib'):
            qa.enforce(dict(cpu_points=10, growth_mib=42),
                       dict(cpu_points=5, growth_mib=10))

    def test_missing_and_invalid_measurements_fail_closed(self):
        for metrics in [{}, {'cpu_points': float('nan')}]:
            with self.assertRaises(RuntimeError):
                qa.enforce(metrics, dict(cpu_points=10))

    def test_growth_uses_medians_and_converts_pages_to_mib(self):
        points = [(i, 0, pages) for i, pages in enumerate(
            [50000, 256, 256] + [900] * 9 + [512, 512, 40000])]
        self.assertEqual(qa.growth(points, 4096), 1)

    def test_rejects_empty_or_cropped_images(self):
        qa.validate_image('panel', 250, 32, 0.06)
        qa.validate_image('menu', 320, 400, 0.08)
        for args in [('panel', 250, 32, 0), ('panel', 1, 32, 0.3),
                     ('menu', 320, 40, 0.1), ('menu', 320, 400, float('nan'))]:
            with self.assertRaises(RuntimeError):
                qa.validate_image(*args)


if __name__ == '__main__':
    unittest.main()
