import {test} from 'node:test';
import assert from 'node:assert/strict';
import {detailRows} from '../pulse-panel@local.gnome/widgets/detailRows.js';

test('top fives are independent, per device, exclude missing values and do not mutate samples', () => {
    const processes = Array.from({length: 7}, (_, i) => Object.freeze({
        name: 'task', pid: i + 1, cpu: 7 - i, ram: i * 10, gpu: i === 6 ? null : i, vram: i * 100,
    }));
    const rows = detailRows('processes', {processes: Object.freeze(processes), gpus: {'0': {processes}}});
    const names = rows.filter(row => row.value).map(row => row.title);
    assert.equal(names.length, 20);
    assert.deepEqual(names.slice(0, 5), ['task · 1', 'task · 2', 'task · 3', 'task · 4', 'task · 5']);
    assert.equal(names[5], 'task · 7');
    assert.equal(names[10], 'task · 6');
    assert.equal(names[15], 'task · 7');
    assert.equal(processes[0].pid, 1);
});

test('missing data remains distinct from idle hardware and unsupported GPU counters', () => {
    for (const id of ['processes', 'hardware', 'io', 'docker', 'energy', 'peaks', 'alerts']) {
        const rows = detailRows(id, null, null, null);
        assert.ok(rows.length);
        assert.doesNotMatch(JSON.stringify(rows), /undefined|NaN|Infinity|0 W/);
    }
    const rows = detailRows('hardware', {cores:[{id:0, load:0, mhz:null}], gpus:{0:{encoder:0, decoder:null}}});
    const values = rows.map(r => r.value).join(' ');
    assert.match(values, /0%/);
    assert.match(values, /—/);
    assert.doesNotMatch(values, /0 MHz/);
});

test('hardware shows named fan speeds including zero, skipping unknown speeds and empty headings', () => {
    const invalid = [{rpm:-1}, {rpm:NaN}, {rpm:null}, {rpm:'1800'}];
    const fans = [{name:'chip · fan1',rpm:0}, {name:'chip · Header A',rpm:1201}, ...invalid];
    const rows = detailRows('hardware', {fans}, null, [], 'EUR', text => 'lang-' + text);
    assert.ok(rows.some(r => r.heading && r.title === 'lang-Fan'));
    assert.deepEqual(rows.filter(r => r.value?.endsWith(' RPM')), [
        {title:'chip · fan1', value:'0 RPM'}, {title:'chip · Header A', value:'1201 RPM'},
    ]);
    assert.deepEqual(detailRows('hardware', {fans:invalid}), detailRows('hardware', {}));
});

test('network rates are scaled from bytes and disk health remains explicit', () => {
    const rows = detailRows('io', {networks:[{name:'eth0', down:1024, rx:1048576}], disks:[{name:'sda', smart:'failed'}]});
    const text = JSON.stringify(rows);
    assert.match(text, /1 KiB\/s/);
    assert.match(text, /1 MiB/);
    assert.match(text, /failed/i);
});

test('Docker and energy preserve units, and history rows are bounded plain text', () => {
    const docker = detailRows('docker', {dockerStatus:'ready', containers:[{name:'sample',cpu:12,ram:50}]});
    assert.match(JSON.stringify(docker), /50 MiB/);
    const energy = detailRows('energy', {}, {cost:2.5, kwh:3, watts:45}, [], 'EUR');
    assert.match(JSON.stringify(energy), /EUR/);
    assert.match(JSON.stringify(energy), /45 W/);
    const alerts = detailRows('alerts', {}, {}, [{time:1000,message:'first\nsecond'}]);
    assert.ok(alerts.some(row => row.title === 'first second'));
});

test('energy identifies partial coverage and translates the detected mode', () => {
    const rows = detailRows('energy', {}, {coverage:'GPU',mode:'ai'}, [], 'USD', text => 'lang-' + text);
    assert.ok(rows.some(row => row.value === 'GPU'));
    assert.ok(rows.some(row => row.value === 'lang-AI'));
});

test('energy reports the configured manual profile', () => {
    assert.equal(detailRows('energy', {}, {mode:'manual'}).at(-1).value, 'Manual');
});
