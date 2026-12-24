import {Sampler} from '../pulse-panel@local.gnome/widgets/sampler.js';
import GLib from 'gi://GLib';
const sampler = new Sampler(GLib.get_current_dir() + '/pulse-panel@local.gnome');
const request = {indices:[],processes:false,details:false};
try {
    const one = sampler.read(request);
    if (one !== sampler.read(request))
        throw Error('Concurrent requests must share a reader');
    const data = await one;
    if (!data?.gpus || data.processes || !Array.isArray(data.cores))
        throw Error('Bad sampler IPC response');
    sampler.stop();
    if (!(await sampler.read(request))?.gpus)
        throw Error('Failed to restart');
} finally {
    sampler.stop();
}
