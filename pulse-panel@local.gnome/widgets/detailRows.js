const missing = '—';
const plain = text => String(text ?? missing).replace(/\s+/g, ' ').trim().slice(0, 180);
const heading = title => ({title: plain(title), heading: true});
const row = (title, value = '') => ({title: plain(title), value: plain(value)});

function number(value, unit, decimals = 1) {
    if (!Number.isFinite(value))
        return missing;
    const factor = 10 ** decimals;
    return Math.round(value * factor) / factor + unit;
}

function bytes(value, rate = false) {
    if (!Number.isFinite(value) || value < 0)
        return missing;
    const units = [' B', ' KiB', ' MiB', ' GiB', ' TiB'];
    const i = Math.min(units.length - 1, Math.floor(Math.log2(Math.max(1, value)) / 10));
    return number(value / 1024 ** i, units[i] + (rate ? '/s' : ''));
}

function processes(snapshot, _) {
    const rows = [];
    function top(title, list, metric, unit) {
        rows.push(heading(title));
        const ranked = (list ?? []).filter(p => Number.isFinite(p[metric]));
        ranked.sort((a, b) => b[metric] - a[metric]);
        for (const p of ranked.slice(0, 5))
            rows.push(row(plain(p.name) + ' · ' + p.pid, number(p[metric], unit)));
        if (!ranked.length)
            rows.push(row(_('No process data')));
    }
    top(_('CPU · per core'), snapshot.processes, 'cpu', '%');
    top(_('RAM · resident'), snapshot.processes, 'ram', ' MiB');
    for (const [id, gpu] of Object.entries(snapshot.gpus ?? {})) {
        top('GPU ' + id, gpu?.processes, 'gpu', '%');
        top('GPU ' + id + ' · VRAM', gpu?.processes, 'vram', ' MiB');
    }
    return rows;
}

function limits(flags, _) {
    if (!Array.isArray(flags))
        return missing;
    return flags.length ? flags.join(', ') : _('None');
}

function hardware(snapshot, _) {
    const rows = [];
    for (const [id, gpu] of Object.entries(snapshot.gpus ?? {})) {
        if (!gpu)
            continue;
        rows.push(heading('GPU ' + id),
            row(_('Core / memory clocks'), number(gpu.clock, ' MHz') + '  /  ' + number(gpu.memoryClock, ' MHz')),
            row(_('Power / limit'), number(gpu.power, ' W') + '  /  ' + number(gpu.powerLimit, ' W')),
            row(_('Encoder / decoder'), number(gpu.encoder, '%') + '  /  ' + number(gpu.decoder, '%')),
            row(_('Clock limits'), limits(gpu.throttling, _)));
    }
    const fans = (snapshot.fans ?? []).filter(fan => Number.isSafeInteger(fan?.rpm) && fan.rpm >= 0);
    if (fans.length)
        rows.push(heading(_('Fan')));
    for (const fan of fans)
        rows.push(row(fan.name, number(fan.rpm, ' RPM', 0)));
    rows.push(heading('CPU'), row(_('Clock limits'), limits(snapshot.throttling, _)));
    for (const core of snapshot.cores ?? [])
        rows.push(row('CPU ' + core.id, number(core.load, '%') + '  ·  ' + number(core.mhz, ' MHz', 0)));
    if (snapshot.temperatures?.length)
        rows.push(heading(_('Temperature')));
    for (const sensor of snapshot.temperatures ?? [])
        rows.push(row(sensor.name, number(sensor.value, ' °C')));
    return rows;
}

function io(snapshot, _) {
    const rows = [];
    for (const net of snapshot.networks ?? []) {
        rows.push(heading(net.name),
            row(_('Link speed'), number(net.speed, ' Mb/s')),
            row(_('Now'), '↓ ' + bytes(net.down, true) + '   ↑ ' + bytes(net.up, true)),
            row(_('Peak'), '↓ ' + bytes(net.peakDown, true) + '   ↑ ' + bytes(net.peakUp, true)),
            row(_('Total'), '↓ ' + bytes(net.rx) + '   ↑ ' + bytes(net.tx)));
    }
    for (const disk of snapshot.disks ?? []) {
        rows.push(heading(disk.name),
            row(_('Activity / latency'), number(disk.busy, '%') + '  ·  ' + number(disk.latency, ' ms', 2)),
            row(_('Temperature'), number(disk.temperature, ' °C')),
            row('SMART', disk.smart || missing));
    }
    return rows.length ? rows : [row(_('No device data'))];
}

function docker(snapshot, _) {
    if (snapshot.dockerStatus === 'disabled')
        return [row(_('Enable Docker monitoring in Preferences'))];
    if (snapshot.dockerStatus === 'loading')
        return [row(_('Reading container statistics…'))];
    if (snapshot.dockerStatus !== 'ready')
        return [row(_('Local Docker statistics unavailable'))];
    const rows = [heading(_('Container · CPU and RAM'))];
    for (const item of snapshot.containers ?? [])
        rows.push(row(item.name, number(item.cpu, '%') + '  ·  ' + number(item.ram, ' MiB')));
    if (rows.length === 1)
        rows.push(row(_('No running containers')));
    return rows;
}

function energy(snapshot, insights, currency, _) {
    const rows = [heading(_('Power')), row('CPU', number(snapshot.cpuPower, ' W'))];
    for (const [id, gpu] of Object.entries(snapshot.gpus ?? {}))
        rows.push(row('GPU ' + id, number(gpu?.power, ' W')));
    const modes = {manual: _('Manual'), idle: _('Idle'), work: _('Work'), gaming: _('Gaming'), ai: _('AI')};
    rows.push(row(_('Measured devices'), insights.coverage ?? missing),
        row(_('Measured total'), number(insights.watts, ' W')),
        heading(_('Estimate · measured devices only')),
        row(_('Energy'), number(insights.kwh, ' kWh', 4)),
        row(_('Cost'), number(insights.cost, ' ' + currency, 4)),
        row(_('Profile'), modes[insights.mode] ?? missing));
    return rows;
}

function events(items) {
    return (items ?? []).slice(0, 100).map(item => {
        const date = new Date(item.time);
        const stamp = Number.isFinite(date.getTime()) ? date.toLocaleString(undefined,
            {month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'}) : missing;
        return row(item.message, stamp);
    });
}

const identity = text => text;

export function detailRows(id, snapshot, insights, history, currency = 'EUR', _ = identity) {
    const data = snapshot ?? {};
    switch (id) {
    case 'processes': return processes(data, _);
    case 'hardware': return hardware(data, _);
    case 'io': return io(data, _);
    case 'docker': return docker(data, _);
    case 'energy': return energy(data, insights ?? {}, currency, _);
    case 'peaks': return insights?.peaks?.length ? events(insights.peaks) : [row(_('No peaks recorded'))];
    case 'alerts': return history?.length ? events(history) : [row(_('No alerts recorded'))];
    default: return [];
    }
}
