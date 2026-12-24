"""Read-only NVML support for the out-of-process sampler.

The layouts and signatures here correspond to the public nvml.h C ABI.
No calls are made until a GPU is actually requested.
"""
import ctypes as C
from pathlib import Path

UInt = C.c_uint
U64 = C.c_ulonglong
Device = C.c_void_p
MIB = 1 << 20
INSUFFICIENT_SIZE = 7


class Utilization(C.Structure):
    _fields_ = [('gpu', UInt), ('memory', UInt)]


class Memory(C.Structure):
    _fields_ = [('total', U64), ('free', U64), ('used', U64)]


class MemoryV2(C.Structure):
    _fields_ = [('version', UInt), ('total', U64), ('reserved', U64),
                ('free', U64), ('used', U64)]


class Process(C.Structure):
    # The _v3 functions accept nvmlProcessInfo_t (the v2 structure).
    _fields_ = [('pid', UInt), ('usedGpuMemory', U64),
                ('gpuInstanceId', UInt), ('computeInstanceId', UInt)]


class ProcessSample(C.Structure):
    _fields_ = [('pid', UInt), ('timeStamp', U64), ('smUtil', UInt),
                ('memUtil', UInt), ('encUtil', UInt), ('decUtil', UInt)]


def _name(pid):
    try:
        # Never inspect arguments, environment variables or executable paths.
        text = Path(f'/proc/{pid}/comm').read_text(errors='replace')
        return ''.join(c for c in text[:64] if c.isprintable()).strip() or str(pid)
    except OSError:
        return str(pid)


def _reasons(mask):
    if mask is None:
        return None
    # Ignore idle and application clock settings. The generic hardware flag
    # alone cannot tell us whether throttling was thermal.
    reasons = []
    if mask & 0x60:
        reasons.append('thermal')
    if mask & 0x04:
        reasons.append('power')
    if mask & 0x80:
        reasons.append('power-brake')
    if mask & 0x08 and not mask & 0xc0:
        reasons.append('hardware')
    return reasons


def _read_array(kind, query):
    # NVML may change the required size between calls as new processes start.
    count = UInt()
    result = query(None, C.byref(count))
    for _ in range(3):
        if result not in (0, INSUFFICIENT_SIZE) or not 0 < count.value <= 16384:
            break
        array = (kind * count.value)()
        result = query(array, C.byref(count))
        if result == 0:
            return array[:count.value]
    return []


class Nvidia:
    def __init__(self):
        self._lib = None
        self._timestamps = {}

    def _open(self):
        try:
            lib = C.CDLL('libnvidia-ml.so.1')
            if lib.nvmlInit_v2() != 0:
                return False
        except (OSError, AttributeError):
            return False
        self._lib = lib
        return True

    def close(self):
        if self._lib is not None:
            self._lib.nvmlShutdown()
            self._lib = None
        self._timestamps.clear()

    def _get(self, suffix, *args):
        # All scalar inputs at this boundary are explicit ctypes instances.
        func = getattr(self._lib, 'nvmlDeviceGet' + suffix, None)
        return func(*args) if func else None

    def _number(self, device, suffix, *args, kind=UInt, periodic=False):
        value = kind()
        tail = [C.byref(UInt())] if periodic else []
        if self._get(suffix, device, *args, C.byref(value), *tail) == 0:
            return value.value
        return None

    def _memory(self, device):
        memory = MemoryV2(version=C.sizeof(MemoryV2) | (2 << 24))
        if self._get('MemoryInfo_v2', device, C.byref(memory)) != 0:
            memory = Memory()
            if self._get('MemoryInfo', device, C.byref(memory)) != 0:
                return None, None
        return memory.total // MIB, memory.used // MIB

    def _processes(self, index, device):
        rows = {}
        for category in ('Graphics', 'Compute'):
            suffix = category + 'RunningProcesses_v3'
            active = _read_array(Process, lambda array, count: self._get(suffix, device, count, array))
            for info in active:
                pid = info.pid
                row = rows.setdefault(pid, dict(pid=pid, vram=None, gpu=None, compute=False))
                if info.usedGpuMemory != (1 << 64) - 1:
                    # Processes with both contexts can appear twice.
                    row['vram'] = max(row['vram'] or 0, info.usedGpuMemory // MIB)
                if category == 'Compute':
                    row['compute'] = True

        since = U64(self._timestamps.get(index, 0))
        samples = _read_array(ProcessSample, lambda array, count:
                              self._get('ProcessUtilization', device, array, count, since))
        latest = {}
        for item in samples:
            if item.timeStamp > since.value:
                self._timestamps[index] = max(item.timeStamp, self._timestamps.get(index, 0))
            if item.pid in rows and item.timeStamp > latest.get(item.pid, since.value):
                latest[item.pid] = item.timeStamp
                rows[item.pid]['gpu'] = item.smUtil if item.smUtil <= 100 else None

        # Preserve leaders for each ranking without sending a full task list.
        selected = {}
        for key in ('vram', 'gpu', 'compute'):
            valid = [row for row in rows.values() if row[key] is not None]
            for row in sorted(valid, key=lambda r: r[key], reverse=True)[:5]:
                selected[row['pid']] = row
        return [dict(row, name=_name(pid)) for pid, row in selected.items()]

    def _device(self, index, device, details):
        rates = Utilization()
        load = rates.gpu if self._get('UtilizationRates', device, C.byref(rates)) == 0 else None
        total, used = self._memory(device)
        power = self._number(device, 'PowerUsage')
        limit = self._number(device, 'EnforcedPowerLimit')
        if limit is None:
            limit = self._number(device, 'PowerManagementLimit')
        mask = self._number(device, 'CurrentClocksEventReasons', kind=U64)
        if mask is None:
            mask = self._number(device, 'CurrentClocksThrottleReasons', kind=U64)
        return dict(load=load, total=total, used=used,
                    temperature=self._number(device, 'Temperature', UInt(0)),
                    fan=self._number(device, 'FanSpeed'),
                    power=None if power is None else power / 1000,
                    powerLimit=None if limit is None else limit / 1000,
                    clock=self._number(device, 'ClockInfo', UInt(0)),
                    memoryClock=self._number(device, 'ClockInfo', UInt(2)),
                    encoder=self._number(device, 'EncoderUtilization', periodic=True),
                    decoder=self._number(device, 'DecoderUtilization', periodic=True),
                    throttling=_reasons(mask),
                    processes=self._processes(index, device) if details else [])

    def sample(self, indices, details=False):
        indices = dict.fromkeys(str(i) for i in indices)
        if not indices or (self._lib is None and not self._open()):
            return {}
        result = {}
        for index in indices:
            if not (index.isascii() and index.isdecimal() and len(index) <= 5):
                continue
            device = Device()
            if self._get('HandleByIndex_v2', UInt(int(index)), C.byref(device)) == 0 and device.value:
                result[index] = self._device(index, device, details)
        return result
