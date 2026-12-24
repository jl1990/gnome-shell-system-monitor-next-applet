"""Run after make build, on Linux with GNOME Shell --headless support.

python3 testing/benchmark.py --seconds 30

Compare fresh 1920x1080 headless shells with the same compact preset plus
GPU 0, first disabled and then enabled. CPU is Shell's own user + system
time as a percentage of one core. RSS is its mean resident set, including
shared pages. Direct main-thread child PIDs are sampled every 100 ms, so
short-lived helpers may be missed. NVIDIA readers and Pulse Panel samplers are measured separately
between consecutive observations of each PID. Other helper CPU/RSS and
D-Bus services are excluded. These deltas include noise, not exact per-extension attribution.
Repeat on a quiet machine and compare medians before drawing conclusions.
"""
import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import shutil
import signal
import statistics
import subprocess
import tempfile
import time

HERE = Path(__file__).resolve().parent
UUID = 'pulse-panel@local.gnome'
SCHEMA = 'org.gnome.shell.extensions.pulse-panel'


def environment(home):
    return dict(PATH=os.environ['PATH'], LC_ALL='C.UTF-8', HOME=str(home),
                XDG_RUNTIME_DIR=str(home / 'run'), XDG_CONFIG_HOME=str(home / 'config'),
                XDG_DATA_HOME=str(home / 'share'), XDG_CACHE_HOME=str(home / 'cache'),
                GSETTINGS_BACKEND='keyfile')


def parse_stat(line):
    fields = line.rsplit(')', 1)[1].split()
    return int(fields[11]) + int(fields[12]), int(fields[21])


def is_sampler(proc, line, parent):
    if not line.startswith(f'{proc.name} (python3) ') or line.rsplit(')', 1)[1].split()[1] != str(parent):
        return False
    argv = (proc / 'cmdline').read_bytes().rstrip(b'\0').split(b'\0')
    return len(argv) == 5 and argv[:4] == [b'/usr/bin/python3', b'-I', b'-B', b'-u'] and (
        argv[4].endswith(f'/{UUID}/widgets/collectors/sampler.py'.encode()))


def sample(pid):
    proc = Path('/proc') / str(pid)
    ticks, pages = parse_stat((proc / 'stat').read_text())
    children = (proc / 'task' / str(pid) / 'children').read_text().split()
    readers, samplers = {}, {}
    for child in children:
        try:
            directory = Path('/proc') / child
            line = (directory / 'stat').read_text()
            if line.startswith(f'{child} (nvidia-smi) '):
                readers[child] = parse_stat(line)
            elif is_sampler(directory, line, pid):
                samplers[child] = parse_stat(line)
        except (FileNotFoundError, ProcessLookupError):
            continue
    return time.monotonic(), ticks, pages, set(children), readers, samplers


def summarize(points, hz, page_size):
    seconds = points[-1][0] - points[0][0]
    ticks = points[-1][1] - points[0][1]
    rss = statistics.mean(p[2] for p in points) * page_size / 2**20
    helpers = {}
    for index, name in enumerate(('nvidia', 'sampler'), start=4):
        cpu = sum(max(0, current[index][pid][0] - previous[index][pid][0])
                  for previous, current in zip(points, points[1:])
                  for pid in previous[index].keys() & current[index].keys())
        pages = statistics.mean(sum(entry[1] for entry in p[index].values()) for p in points)
        helpers[name + '_cpu_pct'] = round(100 * cpu / (hz * seconds), 3)
        helpers[name + '_rss_mib'] = round(pages * page_size / 2**20, 2)
    return dict(**helpers,
                shell_cpu_pct=round(100 * ticks / (hz * seconds), 3),
                shell_rss_mib=round(rss, 2),
                children_peak=max(len(p[3]) for p in points),
                children_seen=len(set().union(*(p[3] for p in points))))


@contextmanager
def process(args, env, stdout=subprocess.DEVNULL):
    with subprocess.Popen(args, env=env, stdout=stdout, stderr=None if os.getenv('PULSE_TEST_DEBUG') else subprocess.DEVNULL, text=True,
                          start_new_session=True) as proc:
        try:
            yield proc
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
            # D-Bus-activated helpers may outlive their parent and write to
            # XDG_DATA_HOME during shutdown. Stop only our private group.
            try:
                os.killpg(proc.pid, signal.SIGTERM)
                time.sleep(0.3)
            except ProcessLookupError:
                pass


def configure(env, enabled):
    target = Path(env['XDG_DATA_HOME']) / 'gnome-shell/extensions' / UUID
    shutil.copytree(HERE.parent / '_build', target)
    if json.loads((target / 'metadata.json').read_text())['uuid'] != UUID:
        raise RuntimeError('Unexpected build. Run make build first.')
    subprocess.run(['glib-compile-schemas', target / 'schemas'], env=env, check=True)
    monitors = json.loads((HERE / 'vm/configs/compact.json').read_text())['monitors']
    monitors.append({**monitors[0], 'uuid': 'bench-gpu', 'type': 'gpu', 'device': '0',
                     'colors': {'used': '#49dfb3', 'memory': '#b89aff'}, 'refresh-time': 5000})
    settings = {'compact-display': 'true', 'rotate-labels': 'false', 'settings-schema-version': '2',
                'monitors': repr([json.dumps(m) for m in monitors])}
    for key, value in settings.items():
        subprocess.run(['gsettings', '--schemadir', target / 'schemas', 'set', SCHEMA, key, value],
                       env=env, check=True)
    subprocess.run(['gsettings', 'set', 'org.gnome.shell', 'enabled-extensions',
                    repr([UUID] if enabled else [])], env=env, check=True)


def check_state(env, enabled):
    info = subprocess.check_output(['gnome-extensions', 'info', UUID], env=env, text=True, timeout=5)
    if ('State: ACTIVE' in info) != enabled or 'State: ERROR' in info:
        raise RuntimeError('Could not verify the expected extension state')


def measure(home, enabled, seconds):
    env = environment(home)
    (home / 'run').mkdir(mode=0o700, parents=True)
    configure(env, enabled)
    with process(['dbus-daemon', '--session', '--nofork', '--print-address=1'], env, subprocess.PIPE) as bus:
        env['DBUS_SESSION_BUS_ADDRESS'] = bus.stdout.readline().strip()
        if not env['DBUS_SESSION_BUS_ADDRESS']:
            raise RuntimeError('Private D-Bus session failed to start')
        with process(['gnome-shell', '--headless', '--wayland', '--no-x11',
                      '--virtual-monitor', '1920x1080'], env) as shell:
            time.sleep(6)
            check_state(env, enabled)
            points = [sample(shell.pid)]
            while points[-1][0] - points[0][0] < seconds:
                time.sleep(0.1)
                points.append(sample(shell.pid))
            check_state(env, enabled)
            return summarize(points, os.sysconf('SC_CLK_TCK'), os.sysconf('SC_PAGE_SIZE'))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--seconds', type=int, default=30)
    args = parser.parse_args()
    if args.seconds < 5:
        parser.error('Allow at least one five-second GPU refresh')
    with tempfile.TemporaryDirectory(prefix='pulse-bench-') as tmp:
        result = {name: measure(Path(tmp) / name, enabled, args.seconds)
                  for name, enabled in [('baseline', False), ('pulse', True)]}
        time.sleep(0.5)
    result['delta'] = {k: round(v - result['baseline'][k], 3) for k, v in result['pulse'].items()}
    print(json.dumps({'seconds_per_run': args.seconds, **result}, indent=2))


if __name__ == '__main__':
    main()
