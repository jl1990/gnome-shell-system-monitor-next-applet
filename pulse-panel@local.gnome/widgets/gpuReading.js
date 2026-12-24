// NVIDIA returns CSV in MiB, AMD and GLX return one field per line.
function counter(field) {
    return /^\d+$/.test(field) ? Number(field) : NaN;
}

function measured(field, max = Infinity) {
    const value = /^\d+(?:\.\d+)?$/.test(field) ? Number(field) : NaN;
    return Number.isFinite(value) && value <= max ? value : null;
}

export function gpuReading(output, locale) {
    const fields = output.trim().split(/[,\n]/).map(field => field.trim());
    const [total, used, load] = fields.slice(0, 3).map(counter);
    const validMemory = Number.isSafeInteger(total) && total > 0 && used <= total;
    const validLoad = load <= 100;
    const memory = validMemory ? 100 * used / total : NaN;
    const divisor = total > 4096 ? 1024 : 1;
    const format = value => (value / divisor).toLocaleString(locale, {maximumFractionDigits: 2});
    const detail = validMemory ? `${format(used)} / ${format(total)}` : '—';
    const detailUnit = validMemory ? (divisor === 1 ? 'MiB' : 'GiB') : '';
    const display = validLoad ? load.toLocaleString(locale) : '—';
    const display2 = validMemory ? Math.round(memory).toLocaleString(locale) : '—';
    return {
        metrics: {used: validLoad ? load : null, memory: validMemory ? memory : null},
        telemetry: {temperature: measured(fields[3]), power: measured(fields[4]), fan: measured(fields[5], 100)},
        display, display2, detail, detailUnit,
        tipVals: [display, detail],
        tipUnits: ['%', detailUnit],
    };
}

export function nvmlReading(gpu, locale) {
    return gpuReading([gpu.total, gpu.used, gpu.load, gpu.temperature, gpu.power, gpu.fan].join(','), locale);
}
