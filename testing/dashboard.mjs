import {test} from 'node:test';
import assert from 'node:assert/strict';
import {groupMonitors, telemetryText, recordHistory} from '../pulse-panel@local.gnome/widgets/dashboard.js';

test('groups keep individual devices and ignore panel-only monitors', () => {
    const widgets = ['net','gpu','cpu','gpu','fan','prometheus','disk'].map(type => ({config:{type},menu_visible:type!=='fan'}));
    assert.deepEqual(groupMonitors(widgets).map(group=>group.map(w=>w.config.type)),
        [['cpu'],['gpu','gpu'],['net','disk'],['prometheus']]);
});

test('missing sensors show a dash, zero is real data', () => {
    assert.deepEqual(telemetryText({temperature:41,power:32.7,fan:0}), ['41 °C','33 W','0 %']);
    assert.deepEqual(telemetryText({}), ['—','—','—']);
});

test('recent history is bounded, handles gaps, and keeps GPU and VRAM separate', () => {
    const history = [];
    for (let i=0;i<80;i++)
        recordHistory(history, 'gpu', {used:i, memory:90});
    recordHistory(history, 'gpu', {used:null,memory:87});
    assert.equal(history.length,60);
    assert.deepEqual(history[0],[21,90]);
    assert.deepEqual(history.at(-1),[null,87]);
});

test('menu values keep both directions and GPU memory detail', async () => {
    const {menuValues} = await import('../pulse-panel@local.gnome/widgets/dashboard.js');
    assert.deepEqual(menuValues('gpu', {display:'9',display2:'55',detail:'11 / 20',detailUnit:'GiB'},{}),
        ['9%', '55%', '11 / 20 GiB']);
    assert.deepEqual(menuValues('net',{display:' 12',display2:'4',menuUnit:'KiB/s',menuUnit2:'MiB/s'},{}),
        ['↓ 12 KiB/s', '↑ 4 MiB/s']);
});

test('disk rates retain MiB/s in compact mode', async () => {
    const {menuValues} = await import('../pulse-panel@local.gnome/widgets/dashboard.js');
    assert.deepEqual(menuValues('disk',{display:'1',display2:'2',unit:'MB'},{}),
        ['R 1 MiB/s','W 2 MiB/s']);
});
