import io
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'pulse-panel@local.gnome/widgets'))
from collectors.sampler import serve

class SamplerTests(unittest.TestCase):
    def test_single_owner_and_recovery(self):
        gpu, linux, processes = Mock(), Mock(), Mock()
        gpu.sample.return_value = {'0': {'load': 1}}
        linux.sample.side_effect = [OSError(), {'cpuPower': 9}]
        processes.sample.return_value = {'processes': []}
        data = io.StringIO('oops\n{"indices":["0","0"],"details":true}\n{"indices":[],"processes":true}\n')
        output = io.StringIO()
        serve(data, output, gpu, linux, processes)
        bad, first, second = map(json.loads, output.getvalue().splitlines())
        self.assertEqual(bad, {})
        self.assertEqual(first['gpus']['0']['load'], 1)
        self.assertEqual(second['cpuPower'], 9)
        self.assertEqual(gpu.sample.call_args_list[0].args, (['0'], True))
        processes.sample.assert_called_once_with(False)
        gpu.close.assert_called()
        processes.close.assert_called()

    def test_invalid_requests_never_enable_docker(self):
        gpu, linux, processes = Mock(), Mock(), Mock()
        linux.sample.return_value = {}
        processes.sample.return_value = {}
        serve(io.StringIO('{"processes":true,"docker":"false"}\n'), io.StringIO(), gpu, linux, processes)
        processes.sample.assert_called_once_with(False)

if __name__ == '__main__':
    unittest.main()
