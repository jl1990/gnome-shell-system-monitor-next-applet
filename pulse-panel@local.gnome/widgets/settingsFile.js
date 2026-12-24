// Port only appearance and numeric preferences. Local commands, device names,
// Prometheus definitions, history, data collection permissions and IDs stay put.
export const maxBytes = 512 * 1024;
export const currencies = ['EUR', 'USD', 'GBP', 'CHF', 'CAD', 'AUD', 'JPY', 'CNY', 'MXN', 'ARS', 'BRL', 'INR'];
const boolean = value => typeof value === 'boolean';
const integer = (low, high) => value => Number.isInteger(value) && value >= low && value <= high;
const oneOf = (...values) => value => values.includes(value);
const color = value => typeof value === 'string' && /^#[\da-f]{6}([\da-f]{2})?$/i.test(value);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const colors = new Set(['user', 'system', 'nice', 'iowait', 'other', 'program', 'buffer', 'cache', 'used',
    'down', 'downerrors', 'up', 'uperrors', 'collisions', 'read', 'write', 'memory', 'tz0', 'fan0', 'batt0', 'freq']);

const validators = {
    'panel-profile': oneOf('minimal', 'compact', 'detailed', 'custom'),
    'activity-mode': oneOf('auto', 'work', 'gaming', 'ai', 'idle', 'manual'),
    'history-window': oneOf(60, 300, 3600, 86400),
    'quiet-minutes': integer(1, 1440),
    'energy-price': value => Number.isFinite(value) && value >= 0 && value <= 100,
    currency: oneOf(...currencies),
    'adaptive-refresh': boolean,
    'smooth-graphs': boolean,
    'graph-fill': boolean,
    'dynamic-colors': boolean,
    'panel-icons': boolean,
    'auto-fit': boolean,
    'ram-threshold': integer(50, 100),
    'vram-threshold': integer(50, 100),
    'gpu-temp-threshold': integer(50, 110),
    'cpu-temp-threshold': integer(50, 110),
    'icon-display': boolean,
    'compact-display': boolean,
    'rotate-labels': boolean,
    'show-tooltip': boolean,
    'tooltip-delay-ms': integer(0, 100000),
    'graph-cooldown-delay-m': integer(0, 100000),
    'disk-usage-style': oneOf('pie', 'bar', 'none'),
    background: color,
};
export const profileKeys = Object.keys(validators);

const monitorFields = {
    type: oneOf('cpu', 'freq', 'memory', 'swap', 'disk', 'net', 'gpu', 'battery', 'thermal', 'fan'),
    style: oneOf('digit', 'graph', 'both'),
    display: boolean,
    'graph-width': integer(1, 1000),
    'refresh-time': integer(100, 100000),
    'show-text': boolean,
    'show-menu': boolean,
    'graph-average': boolean,
    'speed-in-bits': boolean,
    'fahrenheit-unit': boolean,
    'display-mode': oneOf('max', 'average'),
    time: boolean,
    threshold: integer(0, 300),
    colors: value => record(value) && Object.entries(value).every(([key, hex]) => colors.has(key) && color(hex)),
};

function check(valid) {
    if (!valid)
        throw new Error('Invalid Pulse Panel profile');
}

function validateFields(fields, rules) {
    check(record(fields));
    for (const [key, value] of Object.entries(fields))
        check(Object.hasOwn(rules, key) && rules[key](value));
}

function validate(profile) {
    check(record(profile) && profile.format === 'pulse-panel' && profile.version === 1 && Object.keys(profile).length === 4);
    validateFields(profile.settings, validators);
    check(Array.isArray(profile.monitors) && profile.monitors.length <= 256);
    for (const monitor of profile.monitors) {
        validateFields(monitor, monitorFields);
        check(monitorFields.type(monitor.type));
    }
    return profile;
}

function pick(fields, rules) {
    return Object.fromEntries(Object.entries(fields).filter(([key]) => Object.hasOwn(rules, key)));
}

export function exportProfile(settings, monitors) {
    return validate({
        format: 'pulse-panel',
        version: 1,
        settings: pick(settings, validators),
        monitors: monitors.filter(m => monitorFields.type(m.type)).map(m => pick(m, monitorFields)),
    });
}

export function parseProfile(text) {
    check(typeof text === 'string' && text.length <= maxBytes);
    return validate(JSON.parse(text));
}

// Match successive instances by type. Preserve the slots of monitors not
// present in the file, including all monitors tied to external endpoints.
export function mergeMonitors(local, incoming) {
    const matched = new Set();
    const ordered = [];
    for (const item of incoming) {
        const original = local.find(m => m.type === item.type && !matched.has(m));
        if (original) {
            matched.add(original);
            const next = {...original, ...item};
            if (item.colors)
                next.colors = {...original.colors, ...item.colors};
            ordered.push(next);
        }
    }
    let i = 0;
    return local.map(m => matched.has(m) ? ordered[i++] : m);
}
