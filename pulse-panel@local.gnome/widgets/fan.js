/* -*- mode: js2; js2-basic-offset: 4; indent-tabs-mode: nil -*- */

import { gettext as _ } from "resource:///org/gnome/shell/extensions/extension.js";
import GLib from 'gi://GLib';
import {selectFan} from './fanReading.js';
import { check_sensors_async, list_sensors_async, read_sensor_async } from '../common.js';
import { ElementBase, build_menu_info } from '../base.js';

const Fan = class SystemMonitor_Fan extends ElementBase {
    static metadata = {
        refreshOnOpen: true,
        name: 'Fan',
        metrics: [{ key: 'fan0', color: true }],
        panelUnit: 'rpm',
        tooltipUnit: 'rpm',
    };

    constructor(extension, config) {
        super(extension, config);
        this.item_name = config.device || _('Fan');
        this.available = false;
        this.actor.visible = false;
    }

    async _sample(device) {
        const now = GLib.get_monotonic_time();
        if (!this.sensors || now >= this._refreshAt || device !== this._device) {
            if (device !== this._device)
                this._selected = null;
            this._device = device;
            const discover = device ? check_sensors_async : list_sensors_async;
            this.sensors = await new Promise(resolve => { discover('fan', resolve); });
            this._refreshAt = now + 60000000;
        }
        const read = sensor => new Promise(resolve => {
            if (this._cancellable.is_cancelled())
                resolve(null);
            else
                read_sensor_async(sensor, resolve, this._cancellable);
        });
        return selectFan(this.sensors, device || this._selected, read);
    }

    collectAsync(callback) {
        const device = this.config.device;
        this._sample(device).then(result => {
            callback(device === this.config.device ? result : null);
        }, () => callback(null));
    }

    _applyCollected(result) {
        const changed = this.available !== Boolean(result) || (result && this.item_name !== result.name);
        this.available = Boolean(result);
        if (result) {
            this._selected = result.name;
            this.item_name = result.name;
            this.label.text = result.name.split(' - ').pop().slice(0, 6);
            super._applyCollected({metrics: {fan0: result.rpm}});
        } else {
            this._selected = null;
            this.lastSample = null;
        }
        if (changed) {
            this.actor.visible = this.config.display && this.available;
            build_menu_info(this.extension);
            this.extension.layout?.refresh();
        }
    }
}

export { Fan };
