// Inputs are already collected samples. No polling, disk access or wall-clock
// dependencies here. Keep process names, PID histories and peaks in memory only.
const MINUTE = 60000;
const MODES = ['manual', 'work', 'gaming', 'ai', 'idle'];
const GAME = /steam_app_|gamescope|proton|lutris|wine.*preloader|minecraft|heroicgames/i;
const MODEL = /ollama|llama|vllm|lm[ -]?studio|comfyui|text-generation|koboldcpp|stable-diffusion/i;

const nonnegative = value => Number.isFinite(value) && value >= 0;
const clean = name => String(name || '—').replace(/[\r\n\t<>]/g, ' ').slice(0, 60);

function modeFor(devices, {mode, idle, foreground = ''}) {
    if (MODES.includes(mode))
        return mode;
    const busy = devices.filter(g => g.load >= 25);
    if (!idle && GAME.test(foreground))
        return 'gaming';
    if (MODEL.test(foreground) || busy.some(g => g.processes?.some(p =>
        p.compute && (MODEL.test(p.name) || (p.vram >= 1024 && /python|torch/i.test(p.name))))))
        return 'ai';
    if (idle)
        return 'idle';
    return busy.some(g => g.processes?.some(p => GAME.test(p.name))) ? 'gaming' : 'work';
}

function powerReadings(cpu, gpus) {
    const readings = new Map();
    if (nonnegative(cpu))
        readings.set('CPU', cpu);
    for (const [id, gpu] of gpus) {
        if (nonnegative(gpu.power))
            readings.set('GPU ' + id, gpu.power);
    }
    return readings;
}

function top(processes, metric) {
    let leader = null;
    for (const proc of processes ?? []) {
        if (nonnegative(proc[metric]) && proc[metric] > (leader?.[metric] ?? 0))
            leader = proc;
    }
    return leader;
}

// Unlike a single jump at startup, sustained growth is worth investigating.
// Rate-limit history sampling and keep at most five minutes plus one point.
function growing(history, now, ram) {
    if (history.length && now - history.at(-1).time < 10000)
        return false;
    history.push({time: now, ram});
    while (history.length > 1 && history[1].time <= now - 5 * MINUTE)
        history.shift();
    const first = history[0];
    if (now - first.time < 5 * MINUTE || ram - first.ram < Math.max(256, first.ram * 0.25))
        return false;
    let increases = 0;
    for (let i = 1; i < history.length; i++) {
        if (history[i].ram > history[i - 1].ram)
            increases++;
    }
    return increases >= (history.length - 1) * 0.7;
}

export class Insights {
    constructor(saved = {}, translate = message => message) {
        this._translate = translate;
        this.kwh = nonnegative(saved?.kwh) ? saved.kwh : 0;
        this.cost = nonnegative(saved?.cost) ? saved.cost : 0;
        this._last = null;
        this._power = new Map();
        this._conditions = new Map();
        this._cooldown = new Map();
        this._memory = new Map();
        this._peaks = [];
        this._busy = new Set();
    }

    serialize() {
        return {kwh: this.kwh, cost: this.cost};
    }

    _energy(readings, elapsed, price) {
        let added = 0;
        let watts = 0;
        for (const [id, current] of readings) {
            watts += current;
            const prev = this._power.get(id);
            if (prev !== undefined)
                added += (current + prev) / 2 * elapsed / 3.6e9;
        }
        this.kwh += added;
        if (nonnegative(price))
            this.cost += added * price;
        this._power = readings;
        const sensors = [];
        if (readings.has('CPU'))
            sensors.push('CPU');
        if (readings.size > sensors.length)
            sensors.push('GPU');
        return {watts: readings.size ? watts : null, coverage: sensors.join(' + ') || '—', ...this.serialize()};
    }

    _condition(key, kind, after, message) {
        const previous = this._conditions.get(key);
        const first = previous?.first ?? this._last;
        const state = {first, fired: previous?.fired ?? false};
        this._current.set(key, state);
        if (state.fired || this._last - first < after || this._cooldown.has(key))
            return;
        this._events.push({kind, message});
        state.fired = true;
        this._cooldown.set(key, this._last + 5 * MINUTE);
    }

    _peak(device, percent, proc, metric) {
        if (!nonnegative(percent) || percent < 85)
            return;
        this._busy.add(device);
        if (this._previousBusy.has(device))
            return;
        const name = proc ? ' · ' + clean(proc.name) : '';
        const value = proc && metric === 'gpu' ? ' (' + Math.round(proc.gpu) + '%)' : '';
        const message = device + ' ' + Math.round(percent) + '%' + name + value;
        this._peaks.unshift({time: this._last, message});
        this._peaks.length = Math.min(this._peaks.length, 24);
    }

    _processes(processes) {
        const leader = top(processes, 'cpu');
        this._peak('CPU', leader?.cpu, leader, 'cpu');
        const active = new Map();
        for (const {pid, start, name, ram} of processes.slice(0, 64)) {
            if (!nonnegative(pid) || !nonnegative(start) || !nonnegative(ram))
                continue;
            const key = pid + '/' + start;
            const history = this._memory.get(key) ?? [];
            active.set(key, history);
            if (growing(history, this._last, ram)) {
                const growth = Math.round(ram - history[0].ram);
                this._condition(key, 'memory-growth', 0,
                    this._translate('Sustained memory growth') + ' · ' + clean(name) + ' +' + growth + ' MiB');
            }
        }
        this._memory = active;
    }

    _gpu(id, gpu, idle) {
        const device = 'GPU ' + id;
        this._peak(device, gpu.load, top(gpu.processes, 'gpu'), 'gpu');
        if (idle && gpu.load >= 60)
            this._condition(device + '/idle', 'idle-gpu', 2 * MINUTE,
                device + ' · ' + this._translate('High load while idle') + ' · ' + Math.round(gpu.load) + '%');
        if (gpu.total > 0 && gpu.used <= gpu.total && gpu.used / gpu.total >= 0.95)
            this._condition(device + '/vram', 'vram', 30000,
                device + ' · VRAM ' + Math.round(gpu.used / gpu.total * 100) + '%');
        this._throttle(device, 'gpu-throttle', gpu.throttling);
    }

    _throttle(device, kind, reasons) {
        if (Array.isArray(reasons) && reasons.length)
            this._condition(device + '/limit', kind, 0,
                device + ' · ' + this._translate('Throttling') + ' · ' + reasons.slice(0, 3).map(clean).join(', '));
    }

    observe(snapshot, options) {
        const {now, idle, price} = options;
        const elapsed = this._last === null ? 0 : now - this._last;
        const continuous = elapsed > 0 && elapsed <= MINUTE;
        if (!continuous) {
            this._conditions.clear();
            this._memory.clear();
            this._busy.clear();
        }
        for (const [key, until] of this._cooldown) {
            if (now >= until || elapsed < 0)
                this._cooldown.delete(key);
        }
        this._last = now;
        this._events = [];
        this._current = new Map();
        this._previousBusy = this._busy;
        this._busy = new Set();
        const devices = Object.entries(snapshot.gpus ?? {}).filter(([, gpu]) => gpu);
        this._processes(snapshot.processes ?? []);
        this._throttle('CPU', 'cpu-throttle', snapshot.throttling);
        for (const [id, gpu] of devices)
            this._gpu(id, gpu, idle);
        this._conditions = this._current;
        const mode = modeFor(devices.map(([, gpu]) => gpu), options);
        const energy = this._energy(powerReadings(snapshot.cpuPower, devices), continuous ? elapsed : 0, price);
        return {mode, events: this._events, peaks: this._peaks.slice(), ...energy};
    }
}
