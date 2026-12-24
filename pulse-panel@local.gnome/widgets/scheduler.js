import GLib from 'gi://GLib';
import {Cadence} from './cadence.js';
import {source_is_alive, source_remove_if_alive} from '../common.js';

const now = () => GLib.get_monotonic_time() / 1000;

export class Scheduler extends Cadence {
    schedule(job, interval) {
        this.set(job, interval, now());
        this._arm();
    }

    _arm() {
        source_remove_if_alive(this.timer);
        this.timer = null;
        const next = this.next();
        if (!Number.isFinite(next) || this.paused)
            return;
        this.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT_IDLE, Math.max(1, Math.ceil(next - now())), () => {
            this.timer = null;
            for (const job of this.due(now())) {
                if (!this.jobs.has(job))
                    continue;
                try {
                    job.update();
                } catch (e) {
                    console.error(e);
                }
            }
            this._arm();
            return GLib.SOURCE_REMOVE;
        });
    }

    revive() {
        if (!this.paused && this.jobs.size && !source_is_alive(this.timer))
            this._arm();
    }

    pause(paused) {
        this.paused = paused;
        this._arm();
    }

    destroy() {
        this.jobs.clear();
        this.cache.clear();
        this.pause(true);
    }
}
