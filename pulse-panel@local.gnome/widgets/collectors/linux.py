"""Read local Linux counters with no elevated privileges or third-party modules."""
from collections import Counter
import json
import math
import os
from pathlib import Path
import re
import stat
import subprocess
import threading
import time

# Only whole disks. In particular, never count a partition as another drive.
DISK = re.compile(r'(?:sd|hd|vd|xvd)[a-z]+|nvme\d+n\d+|mmcblk\d+|md\d+')
CPU_CHIPS = {'k10temp', 'zenpower', 'coretemp', 'amd_energy', 'fam15h_power', 'peci_cputemp'}


def text(path):
    try:
        return path.read_text(errors='replace').strip()
    except OSError:
        return ''


def number(path, divisor=1):
    try:
        value = int(text(path))
        return value if divisor == 1 else value / divisor
    except ValueError:
        return None


def smart_health(device):
    """Ask for health only, leave sleeping disks alone and never prompt."""
    try:
        result = subprocess.run(['smartctl', '-n', 'standby', '-j', '-H', str(device)],
                                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, timeout=2, check=False)
        # smartctl uses exit bits for both errors and health status.
        passed = json.loads(result.stdout)['smart_status']['passed']
        return ('PASS' if passed else 'FAIL') if isinstance(passed, bool) else None
    except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired):
        return None


def service_metrics(path):
    """Read one bounded snapshot from the optional, root-owned service."""
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        try:
            info = os.fstat(fd)
            if info.st_uid or not stat.S_ISREG(info.st_mode) or info.st_mode & 0o027:
                return None, {}
            payload = os.read(fd, 16385)
        finally:
            os.close(fd)
        if len(payload) > 16384:
            return None, {}
        data = json.loads(payload)
        timestamp = data['time']
        if type(timestamp) not in (int, float) or not 0 <= time.time() - timestamp <= 20:
            return None, {}
        watts = data.get('cpuPower')
        if type(watts) not in (int, float) or not math.isfinite(watts) or watts < 0:
            watts = None
        smart = data.get('smart')
        return watts, smart if isinstance(smart, dict) else {}
    except (OSError, ValueError, TypeError, KeyError, OverflowError, RecursionError):
        return None, {}


class Linux:
    def __init__(self, root=Path('/'), clock=time.monotonic):
        self.root = Path(root)
        self.clock = clock
        self.cpu = self.root / 'sys/devices/system/cpu'
        self.sys = self.root / 'sys/class'
        self.proc = self.root / 'proc'
        self._discover_at = self._smart_at = 0
        self._energy = self._last = None
        self._cores = {}
        self._drives = {}
        self._links = {}
        self._peaks = {}
        self._counts = {}
        self._health = {}
        self._worker = None

    def _discover(self, now):
        self._discover_at = now + 60
        self._packages = [p for p in (self.sys / 'powercap').glob('*rapl*:*')
                          if text(p / 'name').startswith('package-')]
        self._throttle = list(self.cpu.glob('cpu[0-9]*/thermal_throttle/*_throttle_count'))
        self._watts = []
        self._sensors = []
        self._fan_paths = None
        self._chips = []
        self._drive_temps = {}
        chips = {path: text(path / 'name') or path.name
                 for path in sorted((self.sys / 'hwmon').glob('hwmon*'))}
        instances = Counter(chips.values())
        for chip, driver in chips.items():
            source = driver if instances[driver] == 1 else f'{driver} ({chip.name})'
            self._chips.append((chip, source))
            if driver in CPU_CHIPS:
                for key in ('power1_average', 'power1_input'):
                    if (chip / key).exists():
                        self._watts.append(chip / key)
                        break
            for path in sorted(chip.glob('temp*_input')):
                key = path.name.split('_')[0]
                label = text(chip / (key + '_label')) or key
                self._sensors.append((f'{source} · {label}', path))

    def _fans(self):
        if self._fan_paths is None:
            self._fan_paths = []
            for chip, source in self._chips:
                paths = [p for p in chip.glob('fan*_input') if re.fullmatch(r'fan[0-9]+_input', p.name)]
                for path in sorted(paths, key=lambda p: int(p.name[3:-6])):
                    channel = path.name.split('_')[0]
                    label = text(chip / (channel + '_label')) or channel
                    self._fan_paths.append((f'{source} · {label}', path))
        fans = []
        for name, path in self._fan_paths:
            value = text(path)
            if re.fullmatch(r'[0-9]{1,10}', value):
                fans.append(dict(name=name, rpm=int(value)))
        return fans

    def _cpu_power(self, now):
        energies = [number(p / 'energy_uj') for p in self._packages]
        if energies and None not in energies:
            previous = self._energy
            self._energy = now, self._packages, energies
            if previous and now > previous[0] and previous[1] == self._packages:
                total = 0
                for path, current, old in zip(self._packages, energies, previous[2]):
                    delta = current - old
                    if delta < 0:
                        delta += number(path / 'max_energy_range_uj') or 0
                    if delta < 0:
                        return None
                    total += delta
                return total / (now - previous[0]) / 1e6
        else:
            self._energy = None
        powers = [number(p, 1e6) for p in self._watts]
        return sum(powers) if powers and None not in powers else None

    def _events(self):
        # Cumulative event counters, not a guess based on temperature or clock.
        events = set()
        for path in self._throttle:
            count = number(path)
            if count is not None:
                if count > self._counts.get(path, count):
                    events.add('CPU package' if path.name.startswith('package') else path.parent.parent.name)
                self._counts[path] = count
        return sorted(events)

    def _loads(self):
        result = []
        current = {}
        for line in text(self.proc / 'stat').splitlines():
            if not line.startswith('cpu'):
                break
            fields = line.split()
            if len(fields) < 6 or not fields[0][3:].isdigit():
                continue
            index = int(fields[0][3:])
            try:
                # Guest time is already included in user and nice.
                ticks = list(map(int, fields[1:9]))
            except ValueError:
                continue
            total, idle = sum(ticks), ticks[3] + ticks[4]
            current[index] = total, idle
            old_total, old_idle = self._cores.get(index, (total, idle))
            load = None
            if total > old_total and idle >= old_idle:
                load = max(0, 100 * (1 - (idle - old_idle) / (total - old_total)))
            mhz = number(self.cpu / fields[0] / 'cpufreq/scaling_cur_freq', 1000)
            result.append(dict(id=index, load=load, mhz=mhz))
        self._cores = current
        return result

    def _network(self, dt):
        result = []
        current = {}
        for line in text(self.proc / 'net/dev').splitlines():
            name, _, data = line.strip().rpartition(':')
            fields = data.split()
            if not name or name == 'lo' or '/' in name or len(fields) < 9:
                continue
            try:
                rx, tx = int(fields[0]), int(fields[8])
            except ValueError:
                continue
            current[name] = rx, tx
            down = up = None
            if dt > 0 and name in self._links:
                previous_rx, previous_tx = self._links[name]
                if rx >= previous_rx and tx >= previous_tx:
                    down, up = (rx - previous_rx) / dt, (tx - previous_tx) / dt
                    a, b = self._peaks.get(name, (0, 0))
                    self._peaks[name] = max(a, down), max(b, up)
                else:
                    self._peaks.pop(name, None)
            a, b = self._peaks.get(name, (None, None))
            speed = number(self.sys / 'net' / name / 'speed')
            result.append(dict(name=name, rx=rx, tx=tx, down=down, up=up, peakDown=a, peakUp=b,
                               speed=speed if speed and speed > 0 else None))
        self._links = current
        self._peaks = {k: v for k, v in self._peaks.items() if k in current}
        return result

    def _queue_health(self, name, now):
        # One bounded background probe at a time, at most once per 10 min per disk.
        if now < self._smart_at or now < self._health.get(name, (0, None))[0]:
            return
        if self._worker and self._worker.is_alive():
            return
        device = self.root / 'dev' / name
        if not os.access(device, os.R_OK):
            self._health[name] = now + 600, None
            return

        def probe():
            self._health[name] = now + 600, smart_health(device)

        self._smart_at = now + 5
        self._worker = threading.Thread(target=probe, daemon=True)
        self._worker.start()

    def _disks(self, now, dt):
        result = []
        current = {}
        for line in text(self.proc / 'diskstats').splitlines():
            fields = line.split()
            if len(fields) < 13 or not DISK.fullmatch(fields[2]):
                continue
            name = fields[2]
            try:
                operations = int(fields[3]) + int(fields[7])
                elapsed = int(fields[6]) + int(fields[10])
                busy_ms = int(fields[12])
            except ValueError:
                continue
            current[name] = operations, elapsed, busy_ms
            busy = latency = None
            if dt > 0 and name in self._drives:
                count, duration, used = self._drives[name]
                if busy_ms >= used:
                    busy = min(100, (busy_ms - used) / (10 * dt))
                if operations > count and elapsed >= duration:
                    latency = (elapsed - duration) / (operations - count)
            if name not in self._drive_temps:
                base = self.sys / 'block' / name / 'device'
                self._drive_temps[name] = next(base.glob('hwmon*/temp1_input'), None) or next(
                    base.glob('hwmon/hwmon*/temp1_input'), None)
            path = self._drive_temps[name]
            self._queue_health(name, now)
            result.append(dict(name=name, busy=busy, latency=latency,
                               temperature=number(path, 1000) if path else None,
                               smart=self._health.get(name, (0, None))[1]))
        self._drives = current
        return result

    def sample(self, details):
        now = self.clock()
        if now >= self._discover_at:
            self._discover(now)
        data = dict(cpuPower=self._cpu_power(now), throttling=self._events(),
                    cores=[], temperatures=[], fans=[], disks=[], networks=[])
        if details or data['cpuPower'] is None:
            watts, health = service_metrics(self.root / 'run/pulse-panel/metrics.json')
            if data['cpuPower'] is None:
                data['cpuPower'] = watts
        if details:
            dt = now - self._last if self._last is not None else 0
            self._last = now
            data['cores'] = self._loads()
            data['fans'] = self._fans()
            data['networks'] = self._network(dt)
            data['disks'] = self._disks(now, dt)
            for disk in data['disks']:
                status = health.get(disk['name'])
                if disk['smart'] is None and status in ('PASS', 'FAIL'):
                    disk['smart'] = status
            for name, path in self._sensors:
                value = number(path, 1000)
                if value is not None and -100 <= value <= 250:
                    data['temperatures'].append(dict(name=name, value=value))
        return data
