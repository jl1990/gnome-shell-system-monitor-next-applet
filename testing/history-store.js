// Run with gjs -m testing/history-store.js. Never use the desktop cache.
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import {HistoryStore} from '../pulse-panel@local.gnome/widgets/historyStore.js';

const dir = GLib.dir_make_tmp('pulse-history-XXXXXX');
const path = dir + '/test.json';
const file = Gio.File.new_for_path(path);
const now = Date.now();
try {
    const first = new HistoryStore(file);
    await first.start();
    first.get('gpu').add(now - 3000, [1, 2]);
    await first.destroy();
    if (file.query_info('unix::mode', 0, null).get_attribute_uint32('unix::mode') & 0o077)
        throw new Error('Public cache file');
    const next = new HistoryStore(file);
    const loaded = next.start();
    const gpu = next.get('gpu');
    gpu.add(now, [3, 4]);
    await loaded;
    if (next.get('gpu') !== gpu || gpu.range(60).length !== 2)
        throw new Error('Lost sample while restoring');
    await next.destroy();
    GLib.file_set_contents(path, '{bad');
    const broken = new HistoryStore(file);
    await broken.start();
    if (broken.get('gpu').range(60).length)
        throw new Error('Invalid entries restored');
    await broken.destroy();
} finally {
    GLib.unlink(path);
    GLib.rmdir(dir);
}
