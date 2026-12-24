"""Local process counters and opt-in asynchronous Docker statistics."""

from contextlib import suppress
import heapq
import os
import re
import subprocess
import threading
import time

_HZ = os.sysconf('SC_CLK_TCK')
_PAGE_MIB = os.sysconf('SC_PAGE_SIZE') / 2**20
_DOCKER_INTERVAL = 10
_DOCKER_FORMAT = '{{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}'
_DOCKER_ROW = re.compile(r'([\w.-]+)\t(\d+(?:\.\d+)?)%\t(\d+(?:\.\d+)?)([KMGTPE]?i?B)\s*/.*', re.I)


def parse_docker(output):
    rows = []
    for line in output.splitlines():
        match = _DOCKER_ROW.fullmatch(line)
        if not match:
            continue
        name, cpu, memory, unit = match.groups()
        order = 'BKMGTPE'.index(unit[0].upper())
        scale = 1024 if 'i' in unit else 1000
        mib = float(memory) * scale**order / 2**20
        rows.append(dict(name=name[:80], cpu=float(cpu), ram=round(mib, 3)))
    return sorted(rows, key=lambda row: (row['cpu'], row['ram']), reverse=True)


def _read_stat(path):
    # comm can contain spaces, newlines and parentheses. No cmdline or environ.
    with open(path, 'rb') as stat:
        prefix, _, tail = stat.read(4096).rpartition(b')')
    fields = tail.split()
    name = prefix.partition(b'(')[2].decode(errors='replace')
    ticks = int(fields[11]) + int(fields[12])
    return ' '.join(name.split()), ticks, int(fields[19]), int(fields[21])


class Processes:
    def __init__(self, proc='/proc'):
        self._proc = proc
        self._previous = {}
        self._last = None
        self._rows = []
        self._docker = None
        self._result = ([], 'disabled')
        self._refresh_at = 0

    def _processes(self, now):
        elapsed = now - self._last if self._last is not None else None
        if elapsed is not None and elapsed < 0.5:
            return self._rows
        current = {}
        rows = []
        try:
            pids = os.listdir(self._proc)
        except OSError:
            return []
        for pid in pids:
            if not pid.isdecimal():
                continue
            try:
                name, ticks, start, pages = _read_stat(os.path.join(self._proc, pid, 'stat'))
            except (OSError, ValueError, IndexError):
                continue  # Disappeared or restricted during enumeration.
            key = (pid, start)
            current[key] = ticks
            previous = self._previous.get(key)
            cpu = None
            if previous is not None and ticks >= previous:
                cpu = round(100 * (ticks - previous) / (_HZ * elapsed), 2)
            rows.append(dict(pid=int(pid), start=start, name=name, cpu=cpu,
                             ram=round(pages * _PAGE_MIB, 2)))
        self._previous, self._last = current, now
        # Always include both leaderboards and retain extra candidates for trends.
        top = {}
        for field in ('cpu', 'ram'):
            for row in heapq.nlargest(15, rows, key=lambda item: item[field] or 0):
                top[row['pid']] = row
        self._rows = list(top.values())
        return self._rows

    @staticmethod
    def _read_docker(child, result):
        try:
            output, _ = child.communicate(timeout=6)
            if child.returncode == 0:
                rows = parse_docker(output)
                if rows or not output.strip():
                    result.append((rows, 'ready'))
                    return
        except (OSError, subprocess.TimeoutExpired):
            with suppress(OSError, subprocess.TimeoutExpired):
                child.kill()
                child.communicate(timeout=0.25)
        result.append(([], 'unavailable'))

    def _containers(self, now):
        if self._docker:
            _, result = self._docker
            if not result:
                return self._result
            self._result = result[0]
            self._docker = None
        if now >= self._refresh_at:
            self._refresh_at = now + _DOCKER_INTERVAL
            try:
                # The CLI resolves contexts from both environment and config files.
                # Pin the local daemon and keep any user credentials out of the child.
                child = subprocess.Popen(
                    ['docker', '--host', 'unix:///run/docker.sock', 'stats',
                     '--no-stream', '--format', _DOCKER_FORMAT],
                    env={'PATH': os.defpath, 'LANG': 'C', 'HOME': '/nonexistent'},
                    stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                    stderr=subprocess.DEVNULL, text=True, errors='replace')
            except OSError:
                self._result = ([], 'unavailable')
            else:
                result = []
                self._docker = (child, result)
                if self._result[1] == 'disabled':
                    self._result = ([], 'loading')
                threading.Thread(target=self._read_docker, args=(child, result), daemon=True).start()
        return self._result

    def sample(self, docker):
        now = time.monotonic()
        if not docker and self._result[1] != 'disabled':
            self.close()
        containers, status = self._containers(now) if docker else self._result
        return dict(processes=self._processes(now), containers=containers, dockerStatus=status)

    def close(self):
        if self._docker:
            child, _ = self._docker
            with suppress(OSError):
                child.kill()
            self._docker = None
        self._refresh_at = 0
        self._result = ([], 'disabled')
