"""Drive the ctypes API with a fake driver. No GPU or extra package required."""
import ctypes
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'pulse-panel@local.gnome/widgets'))
from collectors.nvidia import Nvidia


def result(*values):
    def write(*args):
        for pointer, value in zip(args[-len(values):], values):
            pointer._obj.value = value
        return 0
    return Mock(side_effect=write)


class NvidiaTests(unittest.TestCase):
    def setUp(self):
        class Driver:
            pass
        self.driver = Driver()
        self.driver.nvmlInit_v2 = Mock(return_value=0)
        self.driver.nvmlShutdown = Mock(return_value=0)
        self.driver.nvmlDeviceGetHandleByIndex_v2 = result(100)
        self.driver.nvmlDeviceGetPowerUsage = result(123456)
        self.driver.nvmlDeviceGetFanSpeed = result(0)
        self.driver.nvmlDeviceGetEncoderUtilization = result(30, 50)
        self.driver.nvmlDeviceGetCurrentClocksEventReasons = result(0x41)
        self.driver.nvmlDeviceGetTemperature = Mock(return_value=3)
        patcher = patch.object(ctypes, 'CDLL', return_value=self.driver)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_driver_absent_and_init_failure(self):
        with patch.object(ctypes, 'CDLL', side_effect=OSError):
            self.assertEqual(Nvidia().sample(['0'], True), {})
        self.driver.nvmlInit_v2.return_value = 9
        self.assertEqual(Nvidia().sample(['0'], True), {})

    def test_lazy_lifecycle_units_unknown_values_and_thermal_reason(self):
        gpu = Nvidia()
        self.assertEqual(gpu.sample([], True), {})
        self.driver.nvmlInit_v2.assert_not_called()
        report = gpu.sample(['0', '-1', '99999999999', 'bad', '0'], False)
        self.assertEqual(list(report), ['0'])
        row = report['0']
        self.assertEqual(row['power'], 123.456)
        self.assertEqual(row['fan'], 0)
        self.assertEqual(row['encoder'], 30)
        self.assertEqual(row['throttling'], ['thermal'])
        self.assertIsNone(row['temperature'])
        self.assertIsNone(row['used'])
        self.assertIsNone(row['decoder'])
        self.assertEqual(row['processes'], [])
        self.driver.nvmlDeviceGetPowerUsage.assert_called_once()
        gpu.close()
        gpu.close()
        self.driver.nvmlShutdown.assert_called_once()

    def test_device_loss_returns_no_bad_handle(self):
        self.driver.nvmlDeviceGetHandleByIndex_v2.return_value = 15
        self.driver.nvmlDeviceGetHandleByIndex_v2.side_effect = None
        self.assertEqual(Nvidia().sample(['0'], True), {})

    def test_v2_memory_in_mib_and_legacy_gpu_load(self):
        def memory(device, pointer):
            obj = pointer._obj
            self.assertEqual(obj.version, (2 << 24) | ctypes.sizeof(obj))
            obj.total = 8 << 30
            obj.used = 3 << 30
            obj.reserved = 30 << 20
            return 0

        def load(device, pointer):
            pointer._obj.gpu = 64
            return 0

        self.driver.nvmlDeviceGetMemoryInfo_v2 = Mock(side_effect=memory)
        self.driver.nvmlDeviceGetUtilizationRates = Mock(side_effect=load)
        row = Nvidia().sample(['0'], False)['0']
        self.assertEqual((row['total'], row['used'], row['load']), (8192, 3072, 64))

    def test_merge_process_lists_timestamps_and_missing_samples(self):
        def processes(rows):
            def read(device, count, array):
                capacity = count._obj.value
                count._obj.value = len(rows)
                if capacity < len(rows):
                    return 7
                for item, (pid, used) in zip(array, rows):
                    item.pid = pid
                    item.usedGpuMemory = used
                return 0
            return Mock(side_effect=read)

        def util(device, array, count, timestamp):
            rows = [(82, 2, 45), (82, 1, 15), (83, 2, 0xffffffff)]
            capacity = count._obj.value
            count._obj.value = len(rows)
            if capacity < len(rows):
                return 7
            for item, values in zip(array, rows):
                item.pid, item.timeStamp, item.smUtil = values
            return 0

        self.driver.nvmlDeviceGetGraphicsRunningProcesses_v3 = processes([(82, 3 << 20), (83, (1 << 64)-1)])
        self.driver.nvmlDeviceGetComputeRunningProcesses_v3 = processes([(82, 3 << 20)])
        self.driver.nvmlDeviceGetProcessUtilization = Mock(side_effect=util)
        with patch.object(Path, 'read_text', return_value='sample\n'):
            data = Nvidia().sample(['0'], True)['0']['processes']
        self.assertEqual(len(data), 2)
        lookup = {p['pid']: p for p in data}
        self.assertEqual(lookup[82], dict(pid=82, vram=3, gpu=45, compute=True, name='sample'))
        self.assertIsNone(lookup[83]['vram'])
        self.assertIsNone(lookup[83]['gpu'])


if __name__ == '__main__':
    unittest.main()
