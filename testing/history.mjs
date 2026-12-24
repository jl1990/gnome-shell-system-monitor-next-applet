import {test} from 'node:test';
import assert from 'node:assert/strict';
import {History, RingBuffer, stats} from '../pulse-panel@local.gnome/widgets/history.js';

test('circular buffers keep newest entries in chronological order', () => {
    assert.throws(() => new RingBuffer(0), RangeError);
    const ring = new RingBuffer(3);
    for (let i = 0; i < 10; i++)
        ring.push(i);
    assert.equal(ring.capacity, 3);
    assert.equal(ring.length, 3);
    assert.deepEqual(ring.toArray(), [7, 8, 9]);
});

test('missing readings break one trace without hiding the other', () => {
    const h = new History();
    h.add(1000, [0, 100]);
    h.add(2000, [NaN, 20]);
    h.add(3000, [5, null]);
    assert.deepEqual(h.range(60, 3000), [
        {time:1000, values:[0, 100]}, {time:2000, values:[null, 20]}, {time:3000, values:[5, null]},
    ]);
    assert.deepEqual(stats(h.range(60, 3000), 0), {min:0, max:5, avg:2.5});
    assert.equal(stats(h.range(60, 3000), 2), null);
    assert.deepEqual(h.range(60, 62001), [{time:3000, values:[5, null]}]);
});

test('history spans a day at bounded resolution and preserves spike statistics', () => {
    const h = new History();
    const day = 86400;
    for (let i = 1; i <= day; i++)
        h.add(1000 * i, [i === day - 7 ? 100 : 0]);
    for (const seconds of [60, 300, 3600, day]) {
        const points = h.range(seconds, day * 1000);
        assert.ok(points.length >= 60 && points.length <= 151);
        assert.equal(points.at(-1).time, 1000 * day);
        assert.ok(points[0].time <= 1000 * (day - seconds + seconds / 100));
        assert.deepEqual(h.stats(seconds, 0, day * 1000), {min:0, max:100, avg:100 / (seconds + (seconds < day ? 1 : 0))});
    }
});

test('reloading merges local readings, skips invalid future or stale points', () => {
    const old = new History();
    old.add(1000, [1]);
    old.add(2000, [2]);
    old.add(3000, [3]);
    const current = new History();
    current.add(3000, [30]);
    current.add(4000, [40]);
    current.restore(JSON.parse(JSON.stringify(old.snapshot(3000))), 4000);
    assert.deepEqual(current.range(60, 4000).map(p=>p.values[0]), [1, 2, 30, 40]);
    current.restore([null, 'bad', [[],[5, ['str']]]], 4000);
    assert.deepEqual(current.range(60, 4000).map(p=>p.values[0]), [1, 2, 30, 40]);
    const expired = new History();
    expired.restore(old.snapshot(3000), 90000000);
    assert.deepEqual(expired.range(86400, 90000000), []);
});
