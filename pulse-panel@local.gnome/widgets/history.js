// Fixed-width time buckets bound RAM and rendering work regardless of poll rate.
const WINDOWS = [60, 300, 3600, 86400];
const RESOLUTION = 150;
const MAX_CHANNELS = 32;

export class RingBuffer {
    constructor(capacity) {
        if (!Number.isInteger(capacity) || capacity < 1)
            throw new RangeError('Capacity must be a positive integer');
        this.capacity = capacity;
        this._data = [];
        this._cursor = 0;
    }

    get length() {
        return this._data.length;
    }

    get last() {
        return this._data[(this._cursor + this.capacity - 1) % this.capacity];
    }

    push(value) {
        this._data[this._cursor] = value;
        this._cursor = (this._cursor + 1) % this.capacity;
    }

    toArray() {
        if (this.length < this.capacity || !this._cursor)
            return this._data.slice();
        return this._data.slice(this._cursor).concat(this._data.slice(0, this._cursor));
    }
}

// [minimum, maximum, sum, valid samples, contains a missing reading]
function accumulate(cell, value) {
    if (!Number.isFinite(value)) {
        cell[4] = true;
        return;
    }
    cell[0] = cell[3] ? Math.min(cell[0], value) : value;
    cell[1] = cell[3] ? Math.max(cell[1], value) : value;
    cell[2] += value;
    cell[3]++;
}

function summarize(cells) {
    let min = Infinity, max = -Infinity, sum = 0, count = 0;
    for (const cell of cells) {
        if (!cell?.[3])
            continue;
        min = Math.min(min, cell[0]);
        max = Math.max(max, cell[1]);
        sum += cell[2];
        count += cell[3];
    }
    return count ? {min, max, avg: sum / count} : null;
}

export function stats(points, channel = 0) {
    const cell = [0, 0, 0, 0, false];
    for (const point of points)
        accumulate(cell, point.values[channel]);
    return summarize([cell]);
}

function validCell(cell) {
    return Array.isArray(cell) && cell.length === 5 && cell.slice(0, 3).every(Number.isFinite) &&
        Number.isSafeInteger(cell[3]) && cell[3] >= 0 && typeof cell[4] === 'boolean';
}

function validBucket(bucket) {
    return Array.isArray(bucket) && bucket.length === 2 && Number.isSafeInteger(bucket[0]) &&
        Array.isArray(bucket[1]) && bucket[1].length <= MAX_CHANNELS && bucket[1].every(validCell);
}

class Series {
    constructor(seconds) {
        this.duration = seconds * 1000;
        this.width = this.duration / RESOLUTION;
        this.buffer = new RingBuffer(RESOLUTION + 1);
    }

    add(time, values) {
        let bucket = this.buffer.last;
        if (bucket && time < bucket[0]) {
            // Recover from a backwards wall clock adjustment.
            this.buffer = new RingBuffer(RESOLUTION + 1);
            bucket = null;
        }
        if (!bucket || Math.floor(bucket[0] / this.width) !== Math.floor(time / this.width)) {
            bucket = [time, []];
            this.buffer.push(bucket);
        }
        bucket[0] = time;
        for (let i = 0; i < values.length; i++) {
            bucket[1][i] ??= [0, 0, 0, 0, false];
            accumulate(bucket[1][i], values[i]);
        }
    }

    recent(now) {
        return this.buffer.toArray().filter(([time]) => time >= now - this.duration && time <= now);
    }

    restore(saved, now) {
        if (!Array.isArray(saved))
            return;
        // A live bucket wins over cached data for the same interval.
        const buckets = new Map();
        for (const bucket of [...saved.slice(-this.buffer.capacity), ...this.recent(now)]) {
            if (validBucket(bucket) && bucket[0] <= now && bucket[0] >= now - this.duration)
                buckets.set(Math.floor(bucket[0] / this.width), bucket);
        }
        this.buffer = new RingBuffer(RESOLUTION + 1);
        for (const bucket of [...buckets.values()].sort((a, b) => a[0] - b[0]))
            this.buffer.push(bucket);
    }
}

export class History {
    constructor() {
        this._series = WINDOWS.map(seconds => new Series(seconds));
    }

    add(time, values) {
        if (!Number.isSafeInteger(time) || !Array.isArray(values) || !values.length || values.length > MAX_CHANNELS)
            return;
        for (const series of this._series)
            series.add(time, values);
    }

    _recent(seconds, now) {
        const series = this._series[WINDOWS.indexOf(seconds)];
        if (!series)
            throw new RangeError('Unsupported history duration');
        return series.recent(now);
    }

    range(seconds, now = Date.now()) {
        return this._recent(seconds, now).map(([time, cells]) => ({
            time,
            values: cells.map(cell => cell[4] || !cell[3] ? null : cell[2] / cell[3]),
        }));
    }

    stats(seconds, channel = 0, now = Date.now()) {
        return summarize(this._recent(seconds, now).map(([, cells]) => cells[channel]));
    }

    snapshot(now = Date.now()) {
        return this._series.map(series => series.recent(now));
    }

    restore(saved, now = Date.now()) {
        if (Array.isArray(saved))
            this._series.forEach((series, i) => series.restore(saved[i], now));
    }
}
