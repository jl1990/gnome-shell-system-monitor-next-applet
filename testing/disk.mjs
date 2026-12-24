import assert from 'node:assert/strict';
import {test} from 'node:test';
import {diskCounters, diskRates} from '../system-monitor-next@paradoxxx.zero.gmail.com/widgets/diskStats.js';

const row = (name, read, write) => `  8  0 ${name}  1 0 ${read} 0 2 0 ${write} 0 0 0 0\n`;
const stats = row('sda', 2048, 1024) + row('sda1', 2048, 1024) +
    row('nvme0n1', 4096, 2048) + row('nvme0n1p1', 4096, 2048);

test('aggregate excludes partitions and accepts extra counters', () => {
    assert.deepEqual(diskCounters(stats, 'all'), [6144, 3072]);
    assert.deepEqual(diskCounters(row('mmcblk0', 5, 6) + row('mmcblk0p2', 4, 5), 'all'), [5, 6]);
});

test('device matching is exact and malformed records do not poison totals', () => {
    const data = row('sda', 1, 2) + '\ninvalid\n' + row('sdaa', 3, 4);
    assert.deepEqual(diskCounters(data, '/dev/sdaa'), [3, 4]);
    assert.deepEqual(diskCounters(stats, 'nvme0n1p1'), [4096, 2048]);
});

test('rates use 512-byte sectors and handle warmup and counter resets', () => {
    assert.deepEqual(diskRates([4096, 1024], [0, 0], 2), [1, 0.25]);
    assert.deepEqual(diskRates([10, 20], null, 2), [0, 0]);
    assert.deepEqual(diskRates([10, 20], [100, 200], 2), [0, 0]);
    assert.deepEqual(diskRates([10, 20], [1, 2], 0), [0, 0]);
});
