// NVIDIA returns CSV in MiB, AMD and GLX return one field per line.
function counter(field) {
    return /^\d+$/.test(field) ? Number(field) : NaN;
}

export function gpuReading(output, locale) {
    const [total, used, load] = output.trim().split(/\s*[,\n]\s*/).map(counter);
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
        display, display2, detail, detailUnit,
        tipVals: [display, detail],
        tipUnits: ['%', detailUnit],
    };
}
