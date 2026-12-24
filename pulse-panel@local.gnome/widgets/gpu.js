/* -*- mode: js2; js2-basic-offset: 4; indent-tabs-mode: nil -*- */

import { gettext as _ } from "resource:///org/gnome/shell/extensions/extension.js";
import { GpuProbe } from './gpuProbe.js';
import { gpuReading, nvmlReading } from './gpuReading.js';
import { ElementBase } from '../base.js';
import { source_remove_if_alive } from '../common.js';

const Gpu = class SystemMonitor_Gpu extends ElementBase {
    static metadata = {
        refreshOnOpen: true,
        name: 'GPU',
        metrics: [
            { key: 'used', color: true },
            { key: 'memory', color: true },
        ],
        panelLayout: 'dual',
        dualLabels: ['', 'VRAM'],
        separateGraphs: true,
        tipLabels: ['GPU', 'VRAM'],
        menuLayout: 'detail',
        tooltipUnit: '%',
    };

    constructor(extension, config) {
        super(extension, config);
        this.max = 100;
        this.gpu_index = this.device_id || "0";
        this._probe = new GpuProbe(this.gpu_index, extension.path);
        this.item_name = _('GPU') + (this.gpu_index !== '0' ? ' ' + this.gpu_index : '');
        if (this.gpu_index !== '0')
            this.label.text = _('GPU') + this.gpu_index;
    }

    async collectAsync(callback) {
        const gen = this._asyncGen;
        const snapshot = await this.extension.monitoring.read();
        if (gen !== this._asyncGen)
            return;
        const gpu = snapshot?.gpus?.[this.gpu_index];
        if (gpu) {
            this._probe.stop();
            callback(nvmlReading(gpu, this.extension._Locale));
            return;
        }
        const interval = this.effectiveInterval || this.config['refresh-time'] || 1000;
        this._probe.query(interval, output => callback(gpuReading(output, this.extension._Locale)));
    }

    stopSampling() {
        this._probe.stop();
        // Cancel the base widget's pending guard when a menu-only GPU hides.
        this._asyncPending = false;
        this._asyncGen++;
        source_remove_if_alive(this._asyncTimeoutId);
        this._asyncTimeoutId = null;
    }
}

export { Gpu };
