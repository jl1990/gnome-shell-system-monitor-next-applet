import {GpuProbe} from '../pulse-panel@local.gnome/widgets/gpuProbe.js';

function check(condition, message) {
    if (!condition)
        throw new Error(message);
}

const probe = new GpuProbe('2', ARGV[0]);
const query = (interval = 1000) => new Promise(resolve => probe.query(interval, resolve));
try {
    check((await query()).startsWith('32768, 2048, 92,'), 'First sample lost');
    check((await query()).startsWith('32768, 2100, 80,'), 'Stream not reused');
    check((await query(4000)).startsWith('32768, 2048, 92,'), 'Interval change did not restart stream');
    probe.stop();
    probe.stop();
    check((await query()).startsWith('32768, 2048, 92,'), 'Probe did not restart');
} finally {
    probe.stop();
}

const fallback = new GpuProbe('3', ARGV[0]);
try {
    for (let i = 0; i < 2; i++) {
        const sample = await new Promise(resolve => fallback.query(1000, resolve));
        check(sample.trim() === '4096\n128\n5', 'Fallback failed with inactive NVIDIA driver');
    }
} finally {
    fallback.stop();
}

const pending = new GpuProbe('4', ARGV[0]);
pending.query(1000, () => { throw new Error('Cancelled probe delivered stale data'); });
pending.stop();
