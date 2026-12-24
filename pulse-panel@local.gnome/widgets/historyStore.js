import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {source_remove_if_alive} from '../common.js';
import {History} from './history.js';

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_WIDGETS = 128;
// Serialize writes across a rapid disable/enable cycle.
let pendingWrite = Promise.resolve();

function readCache(file) {
    return new Promise(resolve => {
        file.query_info_async('standard::size,standard::type', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
            GLib.PRIORITY_LOW, null, (source, result) => {
                try {
                    const info = source.query_info_finish(result);
                    if (info.get_size() > MAX_BYTES || info.get_file_type() !== Gio.FileType.REGULAR) {
                        resolve([]);
                        return;
                    }
                    file.load_contents_async(null, (cache, readResult) => {
                        try {
                            const [, bytes] = cache.load_contents_finish(readResult);
                            const parsed = JSON.parse(new TextDecoder().decode(bytes));
                            resolve(Array.isArray(parsed) ? parsed.slice(0, MAX_WIDGETS) : []);
                        } catch {
                            resolve([]);
                        }
                    });
                } catch {
                    resolve([]);
                }
            });
    });
}

function writeCache(file, bytes) {
    const flags = Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION;
    return new Promise(resolve => {
        file.replace_contents_bytes_async(new GLib.Bytes(bytes), null, false, flags, null, (source, result) => {
            try {
                source.replace_contents_finish(result);
            } catch {
                console.warn('Pulse Panel could not save the history cache');
            }
            resolve();
        });
    });
}

export class HistoryStore {
    constructor(file = Gio.File.new_for_path(GLib.build_filenamev([GLib.get_user_cache_dir(), 'pulse-panel-history-v1.json']))) {
        this._file = file;
        this._items = new Map();
    }

    get(uuid) {
        if (!this._items.has(uuid))
            this._items.set(uuid, new History());
        return this._items.get(uuid);
    }

    start() {
        if (!this._ready) {
            this._ready = this._load();
            this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 60, () => {
                this.flush();
                return GLib.SOURCE_CONTINUE;
            });
        }
        return this._ready;
    }

    async _load() {
        await pendingWrite;
        const entries = await readCache(this._file);
        for (const entry of entries) {
            if (Array.isArray(entry) && typeof entry[0] === 'string' && entry[0].length <= 128)
                this.get(entry[0]).restore(entry[1]);
        }
    }

    flush() {
        const ready = this._ready;
        pendingWrite = pendingWrite.then(async () => {
            await ready;
            const now = Date.now();
            const entries = [];
            for (const [uuid, history] of this._items) {
                const snapshot = history.snapshot(now);
                if (snapshot.some(series => series.length))
                    entries.push([uuid, snapshot]);
            }
            const bytes = new TextEncoder().encode(JSON.stringify(entries.slice(0, MAX_WIDGETS)));
            if (bytes.length <= MAX_BYTES)
                await writeCache(this._file, bytes);
        }).catch(() => console.warn('Pulse Panel could not serialize history'));
        return pendingWrite;
    }

    pause() {
        source_remove_if_alive(this._timer);
        this._timer = null;
        this._ready = null;
    }

    destroy() {
        const saved = this._ready ? this.flush() : pendingWrite;
        this.pause();
        return saved;
    }
}
