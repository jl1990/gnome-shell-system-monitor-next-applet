import {list_sensors_async} from '../pulse-panel@local.gnome/common.js';

const list = type => new Promise(resolve => list_sensors_async(type, resolve));
const [temp, fan] = await Promise.all([list('temp'), list('fan')]);
if (!temp?.['mock - Core'] || !fan?.['mock - Fan'])
    throw new Error('Concurrent requests did not receive both sensor types');
await list('temp');

const {read_sensor_async} = await import('../pulse-panel@local.gnome/common.js');
const read = sensor => new Promise(resolve => read_sensor_async(sensor, resolve));
const values = await Promise.all([read(temp['mock - Core']), read(fan['mock - Fan'])]);
if (values[0] !== 52000 || values[1] !== 1000)
    throw new Error('Invalid temperature or fan speed');
if (await read(fan['mock - Absent']) !== null)
    throw new Error('Missing fan data became a false zero');
