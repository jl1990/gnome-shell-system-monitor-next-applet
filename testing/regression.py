"""GNOME Shell smoke and regression checks. Run after make build.

python3 -B testing/regression.py --seconds 300 --output _build-checks
sh testing/visual-smoke.sh --output _build-checks

Uses benchmark.py's private D-Bus, virtual display and compact fixture.
Only the visual run modifies a temporary copy of the extension. CPU and
RSS budgets include GNOME Shell, its Python sampler and nvidia-smi, in percentage points of one core
and MiB. Growth compares median RSS in the first and final fifths of the
enabled run. A budget violation is a regression signal, not proof of a leak.
Use a quiet dedicated host for comparisons. Requires ImageMagick.
"""
import argparse
import json
import math
import os
from pathlib import Path
import re
import shutil
import statistics
import subprocess
import tempfile
import time

import benchmark as bench


def growth(points, page_size):
    window = max(1, len(points) // 5)
    pages = [p[2] + sum(row[1] for group in p[4:] for row in group.values()) for p in points]
    return round((statistics.median(pages[-window:]) -
                  statistics.median(pages[:window])) * page_size / 2**20, 2)


def deltas(off, on):
    def total(run, metric):
        return run['shell_' + metric] + sum(run.get(name + metric, 0) for name in ('nvidia_', 'sampler_'))

    return {'cpu_points': round(total(on, 'cpu_pct') - total(off, 'cpu_pct'), 3),
            'rss_mib': round(total(on, 'rss_mib') - total(off, 'rss_mib'), 2),
            'growth_mib': on['growth_mib']}


def enforce(metrics, limits):
    errors = [f'{key}={metrics.get(key)} (max {limit})' for key, limit in limits.items()
              if not math.isfinite(metrics.get(key, math.nan)) or
              not math.isfinite(limit) or metrics[key] > limit]
    if errors:
        raise RuntimeError('Regression budget exceeded: ' + ', '.join(errors))


def validate_image(name, width, height, deviation):
    minimum = (80, 10) if name == 'panel' else (160, 100)
    if (width < minimum[0] or height < minimum[1] or
            not math.isfinite(deviation) or deviation < 0.02):
        raise RuntimeError(f'{name} blank or cropped: {width}x{height}, contrast {deviation}')


def verify_images(home, output):
    command = shutil.which('magick') or shutil.which('convert')
    if not command:
        raise RuntimeError('Install ImageMagick for PNG validation')
    screenshots = {}
    for name in ('panel', 'menu'):
        path = home / (name + '.png')
        dimensions = subprocess.check_output(
            [command, str(path), '-colorspace', 'Gray', '-format',
             '%w %h %[fx:standard_deviation]', 'info:'], timeout=10, text=True,
            env=bench.environment(home))
        width, height, contrast = dimensions.split()
        validate_image(name, int(width), int(height), float(contrast))
        screenshots[name] = dimensions
        if output:
            output.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, output / path.name)
    return screenshots


def prepare_visual(env):
    target = Path(env['XDG_DATA_HOME']) / 'gnome-shell/extensions' / bench.UUID
    settings = ['gsettings', '--schemadir', target / 'schemas']
    keys = subprocess.check_output([*settings, 'list-keys', bench.SCHEMA], env=env, text=True).split()
    for key in ('advanced-metrics', 'smart-insights', 'docker-enabled'):
        if key in keys:
            subprocess.run([*settings, 'set', bench.SCHEMA, key, 'false'], check=True, env=env)
    shutil.copyfile(bench.HERE / 'visual-smoke.js', target / 'visual-smoke.js')
    extension = target / 'extension.js'
    source = extension.read_text()
    # Wrap enable() only inside the isolated copy. No Eval or debug mode.
    cls = re.search(r'export default class (\w+) extends Extension', source)
    if not cls:
        raise RuntimeError('Could not locate extension class for visual smoke')
    extension.write_text(source + """
import {smoke} from './visual-smoke.js';
const originalEnable = CLASS.prototype.enable;
CLASS.prototype.enable = function () {
    originalEnable.call(this);
    smoke(this).catch(error => console.error(error));
};
""".replace('CLASS', cls[1]))


def check_state(env, enabled):
    info = subprocess.check_output(['gnome-extensions', 'info', bench.UUID], env=env,
                                   text=True, timeout=5)
    states = ('ACTIVE', 'ENABLED') if enabled else ('INACTIVE', 'DISABLED', 'INITIALIZED')
    state = next((line.split(':', 1)[1].strip() for line in info.splitlines()
                  if line.strip().startswith('State:')), None)
    if state not in states:
        raise RuntimeError(f'Unexpected extension state {state!r}, expected {states}')


def session(home, seconds, output=None, enabled=True):
    env = bench.environment(home)
    (home / 'run').mkdir(mode=0o700, parents=True)
    bench.configure(env, enabled)
    if not seconds:
        prepare_visual(env)
    bus_args = ['dbus-daemon', '--session', '--nofork', '--print-address=1']
    with bench.process(bus_args, env, subprocess.PIPE) as bus:
        env['DBUS_SESSION_BUS_ADDRESS'] = bus.stdout.readline().strip()
        if not env['DBUS_SESSION_BUS_ADDRESS']:
            raise RuntimeError('Could not start private D-Bus')
        with bench.process(['gnome-shell', '--headless', '--wayland', '--no-x11',
                            '--virtual-monitor', '1920x1080'], env) as shell:
            if not seconds:
                deadline = time.monotonic() + 30
                while not (home / 'complete').is_file():
                    if shell.poll() is not None or time.monotonic() > deadline:
                        raise RuntimeError('No complete headless panel and menu capture')
                    time.sleep(0.25)
                check_state(env, enabled)
                return verify_images(home, output)
            time.sleep(6)
            check_state(env, enabled)
            points = [bench.sample(shell.pid)]
            while points[-1][0] - points[0][0] < seconds:
                time.sleep(0.1)
                points.append(bench.sample(shell.pid))
            check_state(env, enabled)
            page_size = os.sysconf('SC_PAGE_SIZE')
            return {**bench.summarize(points, os.sysconf('SC_CLK_TCK'), page_size),
                    'growth_mib': growth(points, page_size)}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--seconds', default=60, type=int, help='seconds per performance run')
    parser.add_argument('--output', type=Path, help='retain panel.png and menu.png')
    parser.add_argument('--visual-only', action='store_true')
    parser.add_argument('--max-cpu', type=float, default=10)
    parser.add_argument('--max-rss', type=float, default=128)
    parser.add_argument('--max-growth', type=float, default=64)
    args = parser.parse_args()
    if args.seconds < 5:
        parser.error('Allow at least five seconds per run')
    limits = dict(cpu_points=args.max_cpu, rss_mib=args.max_rss, growth_mib=args.max_growth)
    with tempfile.TemporaryDirectory(prefix='pulse-qa-') as tmp:
        base = Path(tmp)
        report = {'screenshots': session(base / 'visual', 0, args.output)}
        if not args.visual_only:
            off = session(base / 'disabled', args.seconds, enabled=False)
            on = session(base / 'enabled', args.seconds)
            report.update(baseline=off, pulse=on, delta=deltas(off, on), limits=limits)
        print(json.dumps(report, indent=2), flush=True)
        if 'delta' in report:
            enforce(report['delta'], limits)


if __name__ == '__main__':
    main()
