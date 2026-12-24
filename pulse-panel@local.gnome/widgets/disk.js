/* -*- mode: js2; js2-basic-offset: 4; indent-tabs-mode: nil -*- */

import { gettext as _ } from "resource:///org/gnome/shell/extensions/extension.js";
import GLib from "gi://GLib";
import Gio from "gi://Gio";
import { parse_bytearray, is_cancelled_error } from '../common.js';
import { diskCounters, diskRates } from './diskStats.js';
import { ElementBase } from '../base.js';

const Disk = class SystemMonitor_Disk extends ElementBase {
    static metadata = {
        name: 'Disk',
        metrics: [
            { key: 'read', color: true },
            { key: 'write', color: true },
        ],
        panelLayout: 'dual',
        menuLayout: 'dual',
        dualLabels: ['R', 'W'],
        panelValueStyle: 'pulse-disk-value',
        panelUnitStyle: 'pulse-disk-unit-label',
        panelUnit: '',
        menuUnit: '',
        tooltipUnit: 'MiB/s',
    };

    constructor(extension, config) {
        super(extension, config);
        this._file = Gio.File.new_for_path('/proc/diskstats');
        this._last = null;
        this._lastTime = 0;

        if (this.device_id !== 'all') {
            this.label.text = this.device_id.split('/').pop();
            this.item_name = _('Disk') + ' ' + this.device_id;
        }
    }

    collectAsync(callback) {
        this._file.load_contents_async(this._cancellable, (source, result) => {
            let contents;
            try {
                [, contents] = source.load_contents_finish(result);
            } catch (e) {
                if (!is_cancelled_error(e))
                    callback(null);
                return;
            }
            const current = diskCounters(parse_bytearray(contents), this.device_id);
            const time = GLib.get_monotonic_time();
            const usage = diskRates(current, this._last, (time - this._lastTime) / GLib.USEC_PER_SEC);
            this._last = current;
            this._lastTime = time;

            let r = usage[0] < 10 ? Math.round(10 * usage[0]) / 10 : Math.round(usage[0]);
            let w = usage[1] < 10 ? Math.round(10 * usage[1]) / 10 : Math.round(usage[1]);
            const Locale = this.extension._Locale;
            const units = this.extension._Style.diskunits();
            callback({
                metrics: {read: usage[0], write: usage[1]},
                display: r.toLocaleString(Locale),
                display2: w.toLocaleString(Locale),
                unit: units, unit2: units,
                tipVals: [r, w],
            });
        });
    }
}

export { Disk };
