import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {source_remove_if_alive} from '../common.js';

export class Sampler {
    constructor(path) {
        this._argv = ['/usr/bin/python3', '-I', '-B', '-u', path + '/widgets/collectors/sampler.py'];
    }

    read(request) {
        if (this._pending)
            return this._pending;
        const args = JSON.stringify(request);
        const now = GLib.get_monotonic_time();
        if (this._key === args && now - this._last < 50000)
            return Promise.resolve(this._cache);
        if (now < this._retry)
            return Promise.resolve(null);
        try {
            if (!this._proc) {
                this._proc = Gio.Subprocess.new(this._argv, Gio.SubprocessFlags.STDOUT_PIPE |
                    Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
                this._input = new Gio.DataInputStream({base_stream: this._proc.get_stdout_pipe()});
                this._cancel = new Gio.Cancellable();
            }
        } catch {
            this._retry = now + 60000000;
            return Promise.resolve(null);
        }
        this._key = args;
        this._pending = new Promise(resolve => {
            this._resolve = resolve;
            this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 8, () => {
                this._timer = null;
                this._fail();
                return GLib.SOURCE_REMOVE;
            });
            this._write(new TextEncoder().encode(args + '\n'), this._cancel);
        });
        return this._pending;
    }

    _write(bytes, cancel) {
        this._proc.get_stdin_pipe().write_all_async(bytes, GLib.PRIORITY_DEFAULT, cancel, (stream, result) => {
            if (cancel.is_cancelled())
                return;
            try {
                stream.write_all_finish(result);
                this._input.read_line_async(GLib.PRIORITY_DEFAULT, cancel, (source, res) => {
                    if (cancel.is_cancelled())
                        return;
                    try {
                        const [line] = source.read_line_finish_utf8(res);
                        if (!line)
                            this._fail();
                        else
                            this._finish(JSON.parse(line));
                    } catch {
                        this._fail();
                    }
                });
            } catch {
                this._fail();
            }
        });
    }

    _finish(value) {
        source_remove_if_alive(this._timer);
        this._timer = null;
        this._last = GLib.get_monotonic_time();
        this._cache = value;
        this._pending = null;
        this._resolve?.(value);
        this._resolve = null;
    }

    _fail() {
        this._retry = GLib.get_monotonic_time() + 30000000;
        this.stop();
    }

    stop() {
        this._cancel?.cancel();
        this._proc?.force_exit();
        this._proc = null;
        this._input = null;
        this._key = null;
        this._finish(null);
    }
}
