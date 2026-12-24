# Managed by Pulse Panel metrics
"""Root-only, one-way sampler. Publishes aggregate watts and disk health only."""
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import threading
import time

DISK = re.compile(r'(?:sd[a-z]+|nvme[0-9]+n[0-9]+)')
OUTPUT = Path('/run/pulse-panel')


def read_energy(root=Path('/sys/class/powercap')):
    packages = {}
    try:
        for path in sorted(root.glob('*rapl*:*')):
            name = (path / 'name').read_text().strip()
            if re.fullmatch('package-[0-9]+', name):
                packages[name] = (int((path / 'energy_uj').read_text()),
                                  int((path / 'max_energy_range_uj').read_text()))
    except (ValueError, OSError):
        return {}
    return packages


class Energy:
    def __init__(self):
        self.previous = {}

    def watts(self, now, packages):
        before, elapsed = self.previous, now - getattr(self, 'last', now)
        self.previous, self.last = packages, now
        if not packages or before.keys() != packages.keys() or not 0 < elapsed < 20:
            return None
        total = 0
        for name, (value, limit) in packages.items():
            previous, old_limit = before[name]
            if not 0 <= value <= limit or not 0 <= previous <= limit or limit != old_limit:
                return None
            total += value - previous + (limit if value < previous else 0)
        return round(total / (elapsed * 1e6), 2)


def health(name):
    if not DISK.fullmatch(name):
        return None
    kind = 'nvme' if name.startswith('nvme') else 'sat'
    # Avoid SATA auto-detection and skip if power mode cannot be determined.
    cmd = ['/usr/sbin/smartctl', '-d', kind]
    if kind == 'sat':
        cmd += ['-n', 'standby,2,2']
    try:
        reply = subprocess.run(cmd + ['-j', '-H', '/dev/' + name], timeout=3,
                               stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                               stderr=subprocess.DEVNULL, env={'LANG': 'C'})
        passed = json.loads(reply.stdout)['smart_status']['passed']
        return ('PASS' if passed else 'FAIL') if isinstance(passed, bool) else None
    except (ValueError, OSError, TypeError, KeyError, subprocess.TimeoutExpired):
        return None


class HealthCache:
    def __init__(self):
        self.values = {}

    def run(self):
        while True:
            result = {}
            for path in sorted(Path('/sys/block').glob('*')):
                if not DISK.fullmatch(path.name) or not (path / 'device').exists():
                    continue
                try:
                    if not (Path('/dev') / path.name).is_block_device():
                        continue
                except OSError:
                    continue
                status = health(path.name)
                if status:
                    result[path.name] = status
            self.values = result
            time.sleep(600)


def publish(root, watts, smart):
    with tempfile.NamedTemporaryFile(mode='w', dir=root, delete=False) as out:
        json.dump({'time': time.time(), 'cpuPower': watts, 'smart': smart}, out, allow_nan=False)
        os.fchmod(out.fileno(), 0o640)
    os.replace(out.name, root / 'metrics.json')


def main():
    sensor, cache = Energy(), HealthCache()
    threading.Thread(target=cache.run, daemon=True).start()
    while True:
        publish(OUTPUT, sensor.watts(time.monotonic(), read_energy()), cache.values)
        time.sleep(5)


if __name__ == '__main__':
    main()
