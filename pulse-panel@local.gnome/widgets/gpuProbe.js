import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {source_remove_if_alive} from '../common.js';

const FLAGS = Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE;
const FIELDS = 'memory.total,memory.used,utilization.gpu,temperature.gpu,power.draw,fan.speed';
const RETRY_US = 60 * GLib.USEC_PER_SEC;

// One producer per device widget. Drain its pipe independently of the panel
// timer so that slow frames cannot build up a queue of obsolete samples.
export class GpuProbe {
    constructor(index, path) {
        this._index = index;
        this._fallback = ['/bin/sh', path + '/gpu_usage.sh', index, '--fallback'];
        this._retryAt = 0;
    }

    query(interval, callback) {
        if (this._interval !== interval || this._pending)
            this.stop();
        this._interval = interval;
        if (this._latest !== undefined) {
            const sample = this._latest;
            this._latest = undefined;
            callback(sample);
            return;
        }
        this._pending = callback;
        // A sleeping or wedged driver must not accumulate stray readers.
        this._deadline = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 15, () => {
            this._deadline = null;
            this._close();
            this._deliver('');
            return GLib.SOURCE_REMOVE;
        });
        if (this._proc)
            return;
        if (GLib.get_monotonic_time() < this._retryAt) {
            this._runFallback();
            return;
        }
        try {
            this._proc = Gio.Subprocess.new(['nvidia-smi', '-i', this._index,
                '--query-gpu=' + FIELDS, '--format=csv,noheader,nounits', '--loop-ms=' + interval], FLAGS);
            this._cancel = new Gio.Cancellable();
            this._read(new Gio.DataInputStream({base_stream: this._proc.get_stdout_pipe()}), this._cancel);
        } catch {
            this._failed();
        }
    }

    _read(stream, cancel) {
        stream.read_line_async(GLib.PRIORITY_DEFAULT, cancel, (input, result) => {
            if (cancel.is_cancelled())
                return;
            let line;
            try {
                [line] = input.read_line_finish_utf8(result);
            } catch {
                line = null;
            }
            if (line === null) {
                this._failed();
                return;
            }
            // nvidia-smi can interleave driver event notices with CSV rows.
            if (line.split(',').length === 6)
                this._deliver(line);
            if (!cancel.is_cancelled())
                this._read(input, cancel);
        });
    }

    _failed() {
        this._close();
        this._retryAt = GLib.get_monotonic_time() + RETRY_US;
        if (this._pending)
            this._runFallback();
    }

    _runFallback() {
        try {
            this._proc = Gio.Subprocess.new(this._fallback, FLAGS);
        } catch {
            this._deliver('');
            return;
        }
        const cancel = new Gio.Cancellable();
        this._cancel = cancel;
        this._proc.communicate_utf8_async(null, cancel, (proc, result) => {
            if (cancel.is_cancelled())
                return;
            let output = '';
            try {
                const [ok, stdout] = proc.communicate_utf8_finish(result);
                if (ok && proc.get_successful())
                    output = stdout;
            } catch {
                // Missing sensor data is displayed as unavailable.
            }
            this._close();
            this._deliver(output);
        });
    }

    _deliver(sample) {
        const callback = this._pending;
        if (!callback) {
            this._latest = sample;
            return;
        }
        this._pending = null;
        source_remove_if_alive(this._deadline);
        this._deadline = null;
        callback(sample);
    }

    _close() {
        this._cancel?.cancel();
        this._cancel = null;
        this._proc?.force_exit();
        this._proc = null;
    }

    stop() {
        this._close();
        source_remove_if_alive(this._deadline);
        this._deadline = null;
        this._pending = null;
        this._latest = undefined;
    }
}
