import {test} from 'node:test';
import assert from 'node:assert/strict';
import {selectFan} from '../pulse-panel@local.gnome/widgets/fanReading.js';
import {groupMonitors} from '../pulse-panel@local.gnome/widgets/dashboard.js';

const read = async value => value;
test('empty configuration selects a spinning channel and keeps its identity when stopped', async () => {
    const sensors = {fan1:0, fan2:1750, fan3:640};
    assert.deepEqual(await selectFan(sensors, '', read), {name:'fan2', rpm:1750});
    assert.deepEqual(await selectFan({fan1:650, fan2:0}, 'fan2', read), {name:'fan2', rpm:0});
    assert.deepEqual(await selectFan({fan1:0}, '', read), {name:'fan1', rpm:0});
});
test('a configured channel is never replaced by another or a fabricated zero', async () => {
    for (const bad of [null, undefined, -1, NaN, Infinity, '0'])
        assert.equal(await selectFan({fan1:bad,fan2:600}, 'fan1', read), null);
    assert.equal(await selectFan({fan2:600}, 'fan1', read), null);
    assert.equal(await selectFan({}, '', read), null);
});
test('unavailable fans disappear from the menu without losing their setting', () => {
    const fan = {config:{type:'fan'}, menu_visible:true, available:false};
    assert.deepEqual(groupMonitors([fan])[3], []);
    fan.available = true;
    assert.deepEqual(groupMonitors([fan])[3], [fan]);
});
