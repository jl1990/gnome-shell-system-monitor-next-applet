const clamp = x => Math.min(1, Math.max(0, x));

// Use actual timestamps, even when idle sampling changed the cadence. The
// window is a maximum span; a new monitor only fills its observed interval.
export function nearest(samples, position) {
    if (!samples.length)
        return -1;
    let low = 0;
    let high = samples.length - 1;
    const target = samples[0].time + clamp(position) * (samples[high].time - samples[0].time);
    while (high - low > 1) {
        const mid = Math.floor((high + low) / 2);
        if (samples[mid].time < target)
            low = mid;
        else
            high = mid;
    }
    return target - samples[low].time < samples[high].time - target ? low : high;
}

export function project(samples, channel, max, maxGap) {
    const paths = [];
    let line = null;
    let previous;
    for (const {time, values} of samples) {
        const value = values[channel];
        if (!Number.isFinite(value)) {
            line = null;
            continue;
        }
        if (!line || time - previous > maxGap) {
            line = [];
            paths.push(line);
        }
        const span = samples.at(-1).time - samples[0].time;
        const x = span > 0 ? (time - samples[0].time) / span : 1;
        line.push({x, y: max > 0 ? clamp(value / max) : 0});
        previous = time;
    }
    return paths;
}

export function chartColor(type, value, dynamic, base) {
    if (!dynamic || !Number.isFinite(value) || !['gpu', 'cpu', 'memory', 'swap', 'battery', 'thermal'].includes(type))
        return base;
    const usage = type === 'battery' ? 100 - value : value;
    if (usage >= 90)
        return [0.98, 0.32, 0.3];
    return usage >= 75 ? [0.97, 0.63, 0.15] : base;
}

export function formatPoint(type, value, config) {
    if (!Number.isFinite(value))
        return '—';
    if (type === 'net') {
        const bits = config['speed-in-bits'];
        const ratio = bits ? 1000 : 1024;
        const units = bits ? ['kbit/s', 'Mbit/s', 'Gbit/s'] : ['KiB/s', 'MiB/s', 'GiB/s'];
        const amount = bits ? value * 8.192 : value;
        const index = amount < ratio ? 0 : amount < ratio * ratio ? 1 : 2;
        return Number((amount / ratio ** index).toPrecision(3)) + ' ' + units[index];
    }
    if (type === 'thermal' && config['fahrenheit-unit'])
        return Math.round(value * 1.8 + 32) + ' °F';
    const units = {disk: ' MiB/s', fan: ' rpm', thermal: ' °C', freq: ' MHz', prometheus: ''};
    return Math.round(value * 10) / 10 + (units[type] ?? '%');
}
