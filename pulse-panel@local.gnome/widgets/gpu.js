/* -*- mode: js2; js2-basic-offset: 4; indent-tabs-mode: nil -*- */

import { gettext as _ } from "resource:///org/gnome/shell/extensions/extension.js";
import { queryGpu } from './gpuProbe.js';
import { gpuReading } from './gpuReading.js';
import { ElementBase } from '../base.js';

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
        this.gpu_index = this.device_id;
        this.item_name = _('GPU') + (this.gpu_index !== '0' ? ' ' + this.gpu_index : '');
        if (this.gpu_index !== '0')
            this.label.text = _('GPU') + this.gpu_index;
    }

    collectAsync(callback) {
        queryGpu(this.gpu_index, this.extension.path, this._cancellable,
            output => callback(gpuReading(output, this.extension._Locale)));
    }
}

export { Gpu };
