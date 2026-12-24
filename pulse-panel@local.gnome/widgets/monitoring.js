import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import {Insights} from './insights.js';
import {Sampler} from './sampler.js';
import {requestFor, alertLog} from './runtime.js';

export class Monitoring {
    constructor(extension) {
        this.ext = extension;
        this.settings = extension._Schema;
        this.sampler = new Sampler(extension.path);
        this.log = alertLog(this.settings.get_strv('alert-log'));
        let saved;
        try {
            saved = JSON.parse(this.settings.get_string('energy-state'));
        } catch {
            saved = {};
        }
        this.currency = this.settings.get_string('currency');
        this.insights = new Insights(saved, _);
        this.lastSave = Date.now();
    }

    read() {
        const ext = this.ext;
        if (!ext || !this.settings.get_boolean('advanced-metrics'))
            return Promise.resolve(null);
        if (this.pending)
            return this.pending;
        const mode = this.settings.get_string('activity-mode');
        const open = ext.__sm.tray.menu.isOpen;
        const request = requestFor({
            indices: ext.__sm.elts.filter(w => w.config.type === 'gpu' && (w.actor.visible || w.menu_visible))
                .map(w => w.device_id || '0'),
            smart: this.settings.get_boolean('smart-insights'),
            auto: mode === 'auto', docker: this.settings.get_boolean('docker-enabled'),
            locked: ext.locked, allowLocked: ext.allowLocked, open,
        });
        if (!request)
            return Promise.resolve(null);
        // Keep process scans independent of the GPU widget refresh rate.
        const inspect = open || !(Date.now() - this.lastAnalysis < 4500);
        if (!inspect) {
            request.processes = false;
            request.gpuProcesses = false;
        }
        const pending = this.sampler.read(request).then(snapshot => {
            if (this.pending !== pending)
                return null;
            this.pending = null;
            if (snapshot && inspect) {
                this.lastAnalysis = Date.now();
                this.observe(snapshot, mode);
            }
            return snapshot;
        }).catch(e => {
            if (this.pending === pending)
                this.pending = null;
            console.error(e);
            return null;
        });
        this.pending = pending;
        return pending;
    }

    observe(snapshot, mode) {
        const {ext, settings} = this;
        const now = Date.now();
        const currency = settings.get_string('currency');
        if (currency !== this.currency) {
            this.currency = currency;
            this.insights.cost = 0;
        }
        const result = this.insights.observe(snapshot, {
            now, mode, idle: ext.idle, price: settings.get_double('energy-price'),
            foreground: mode === 'auto' && !ext.locked ? Shell.WindowTracker.get_default().focus_app?.get_id() : '',
        });
        if (settings.get_boolean('smart-insights') && ext.alerts) {
            for (const event of result.events)
                this.alert(event.message);
        }
        if (!ext.locked) {
            ext.setActivity(mode === 'manual' ? mode : result.mode);
            ext._details?.update(snapshot, result, this.log);
        }
        if (now - this.lastSave >= 60000)
            this.save();
    }

    update() {
        this.read();
    }

    alert(message) {
        const time = Date.now();
        this.log.unshift({time, message});
        this.log.splice(50);
        this.settings.set_strv('alert-log', this.log.map(item => JSON.stringify(item)));
        if (this.ext.alerts && !this.ext.locked && time >= this.settings.get_int('snooze-until') * 1000)
            Main.notify('Pulse Panel', message);
    }

    save() {
        this.lastSave = Date.now();
        this.settings.set_string('energy-state', JSON.stringify(this.insights.serialize()));
    }

    stop() {
        this.pending = null;
        this.sampler.stop();
    }

    destroy() {
        this.stop();
        this.save();
        this.ext = null;
    }
}
