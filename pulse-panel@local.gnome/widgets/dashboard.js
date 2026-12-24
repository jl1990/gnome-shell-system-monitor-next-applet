const groups = [['cpu', 'freq', 'memory', 'swap'], ['gpu'], ['disk', 'net']];

export function groupMonitors(widgets) {
    const result = [[], [], [], []];
    for (const widget of widgets) {
        if (!widget.menu_visible)
            continue;
        const index = groups.findIndex(types => types.includes(widget.config.type));
        result[index < 0 ? 3 : index].push(widget);
    }
    return result;
}

export function telemetryText({temperature, power, fan}) {
    return [temperature, power, fan].map((value, i) =>
        Number.isFinite(value) ? Math.round(value) + [' °C', ' W', ' %'][i] : '—');
}

function format(value, unit = '') {
    if (value === undefined || value === '—' || value === '--')
        return '—';
    return String(value).trim() + (unit && unit !== '%' && unit !== '°C' ? ' ' : '') + unit;
}

export function menuValues(type, data, meta) {
    const primary = data.menuDisplay ?? data.display;
    const secondary = data.menuDisplay2 ?? data.display2;
    const unit = type === 'disk' ? 'MiB/s' : data.menuUnit ?? data.unit ?? meta.menuUnit ?? meta.panelUnit ?? '%';
    const detail = data.detail ? format(data.detail, data.detailUnit) : '';
    if (type === 'gpu')
        return [format(primary, '%'), format(secondary, '%'), detail];
    if (type === 'disk' || type === 'net') {
        const [first, second] = type === 'net' ? ['↓', '↑'] : ['R', 'W'];
        return [first + ' ' + format(primary, unit), second + ' ' + format(secondary, type === 'disk' ? unit : data.menuUnit2 ?? data.unit2 ?? unit)];
    }
    return [format(primary, unit), detail];
}

// Each entry is one actual sample. Missing readings break the trace.
export function recordHistory(history, type, metrics = {}, display = undefined) {
    let point;
    switch (type) {
    case 'gpu': point = [metrics.used, metrics.memory]; break;
    case 'net': point = [metrics.down, metrics.up]; break;
    case 'disk': point = [metrics.read, metrics.write]; break;
    case 'cpu': point = [Number(display)]; break;
    case 'memory': point = [metrics.program * 100]; break;
    case 'swap': point = [metrics.used * 100]; break;
    default: point = [Object.values(metrics)[0]];
    }
    history.push(point);
    if (history.length > 60)
        history.shift();
}
