import Gio from 'gi://Gio';
import {queryGpu} from '../system-monitor-next@paradoxxx.zero.gmail.com/widgets/gpuProbe.js';

const query = index => new Promise(resolve => queryGpu(index, ARGV[0], new Gio.Cancellable(), resolve));
if ((await query('2')).trim() !== '32768, 2048, 92')
    throw new Error('NVIDIA sample lost');
if ((await query('3')).trim() !== '4096\n128\n5')
    throw new Error('Missing fallback for inactive NVIDIA driver');
