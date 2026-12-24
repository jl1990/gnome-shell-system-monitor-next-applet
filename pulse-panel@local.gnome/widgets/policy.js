// Display presets never mutate the JSON saved by the monitor editor.
export function profileConfig(config, profile) {
    if (!config.display)
        return config;
    switch (profile) {
    case 'minimal':
        return {...config, style: 'digit', 'show-text': true};
    case 'compact': {
        const styles = {disk: 'graph', net: 'digit', cpu: 'both', gpu: 'both', memory: 'both'};
        return {...config, style: styles[config.type] ?? config.style, 'graph-width': 42};
    }
    case 'detailed':
        return {...config, style: 'both', 'show-text': true, 'graph-width': Math.max(72, config['graph-width'] || 0)};
    default:
        return config;
    }
}

export function sampleInterval(interval, idle) {
    return idle ? Math.max(interval, Math.min(interval * 4, 30000)) : interval;
}

export function alertValues(type, data) {
    switch (type) {
    case 'memory':
        return {'ram-threshold': data.metrics?.program * 100};
    case 'thermal':
        return {'cpu-temp-threshold': data.metrics?.tz0};
    case 'gpu':
        return {'vram-threshold': data.metrics?.memory, 'gpu-temp-threshold': data.telemetry?.temperature};
    default:
        return {};
    }
}

export class AlertState {
    observe(value, threshold) {
        if (!Number.isFinite(value) || value < threshold) {
            this.high = false;
            if (Number.isFinite(value) && value <= threshold - 5)
                this.active = false;
            return false;
        }
        if (this.high && !this.active) {
            this.active = true;
            return true;
        }
        this.high = true;
        return false;
    }
}
