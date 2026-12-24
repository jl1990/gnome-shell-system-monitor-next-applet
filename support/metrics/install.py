"""Install or remove the optional Pulse Panel counters. Run with pkexec or sudo."""
import grp
import hashlib
import os
from pathlib import Path
import pwd
import re
import stat
import subprocess
import sys
import tempfile

UNIT = Path('/etc/systemd/system/pulse-panel-metrics.service')
WORKER = Path('/usr/local/libexec/pulse-panel-metrics.py')
MARKER = b'# Managed by Pulse Panel metrics\n'
DIGESTS = {
    'metrics.py': 'b61a59162ab242d7969ee7449330058de164f4cabc50b63c6d73c2d2a5c2d2bb',
    UNIT.name: 'efe2c65dd8c6f192ce83d48830729c1db65d7780da54e61a30d73244f68746c0',
}


def private_group(uid):
    user = pwd.getpwuid(uid)
    gid = user.pw_gid
    if (uid == 0 or gid == 0 or set(grp.getgrgid(gid).gr_mem) - {user.pw_name}
            or any(p.pw_gid == gid and p.pw_uid != uid for p in pwd.getpwall())):
        raise SystemExit('A private primary group is required.')
    return gid


def check_target(path):
    if path.is_symlink() or (path.exists() and (
            not path.is_file() or path.stat().st_uid != 0 or
            not path.read_bytes().startswith(MARKER))):
        raise SystemExit('Refusing to overwrite an unrelated file.')


def payload(name):
    path = Path(__file__).resolve().with_name(name)
    if path.is_symlink() or not path.is_file():
        raise SystemExit('Missing installation files.')
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != DIGESTS[name]:
        raise SystemExit('Unexpected installation file contents.')
    return data


def write_owned(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
        out.write(data)
        os.fchmod(out.fileno(), 0o644)
    os.replace(out.name, path)


def control(*args):
    subprocess.run(['/usr/bin/systemctl', *args], check=True,
                   env={'PATH': '/usr/sbin:/usr/bin', 'LANG': 'C'})


def device_rules():
    rules = []
    for path in sorted(Path('/sys/block').glob('*')):
        if not re.fullmatch('sd[a-z]+|nvme[0-9]+n[0-9]+', path.name):
            continue
        node = Path('/dev') / path.name
        if not node.is_symlink() and node.is_block_device() and (path / 'device').exists():
            rules.append(f'DeviceAllow={node} r')
    return '\n'.join(rules)


def main():
    if os.geteuid() != 0 or sys.argv[1:] not in (['install'], ['remove']):
        raise SystemExit('Expected an authorized install or remove command.')
    for path in [WORKER, UNIT]:
        for parent in path.parents:
            if not parent.exists() and parent == WORKER.parent:
                continue
            info = parent.lstat()
            if not stat.S_ISDIR(info.st_mode) or info.st_uid or info.st_mode & 0o022:
                raise SystemExit('Unsafe installation directory.')
        check_target(path)
    if sys.argv[1] == 'remove':
        if UNIT.exists():
            control('disable', '--now', UNIT.name)
            UNIT.unlink()
        WORKER.unlink(missing_ok=True)
        control('daemon-reload')
        return
    uid = os.environ.get('PKEXEC_UID') or os.environ.get('SUDO_UID')
    if not uid or not uid.isdecimal():
        raise SystemExit('Use pkexec or sudo from your desktop account.')
    gid = private_group(int(uid))
    unit = payload(UNIT.name).decode().replace('Group=0\n', f'Group={gid}\n')
    unit = unit.replace('# SMART_DEVICE_RULES', device_rules())
    worker = payload('metrics.py')
    WORKER.parent.mkdir(mode=0o755, exist_ok=True)
    write_owned(WORKER, worker)
    write_owned(UNIT, unit.encode())
    control('daemon-reload')
    control('enable', UNIT.name)
    control('restart', UNIT.name)
    control('is-active', '--quiet', UNIT.name)


if __name__ == '__main__':
    main()
