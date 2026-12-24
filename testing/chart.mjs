import {test} from 'node:test';
import assert from 'node:assert/strict';
import {nearest, project, chartColor, formatPoint} from '../pulse-panel@local.gnome/widgets/chartMath.js';

const samples = [
    {time:100, values:[0,80]}, {time:200, values:[20,90]},
    {time:1000, values:[null,0]}, {time:1100, values:[80,40]},
];

test('hover selection is timestamp based and clamps both ends', () => {
    assert.equal(nearest([], 0), -1);
    assert.equal(nearest(samples, -0.5), 0);
    assert.equal(nearest(samples, 0.21), 1);
    assert.equal(nearest(samples, 0.86), 2);
    assert.equal(nearest(samples, 2), 3);
    assert.equal(nearest(samples.slice(1,2), 0.7), 0);
});

test('paths break on missing readings and long pauses, keeping independent lanes', () => {
    assert.deepEqual(project(samples, 0, 100, 500), [
        [{x:0, y:0}, {x:0.1, y:0.2}], [{x:1, y:0.8}],
    ]);
    assert.deepEqual(project(samples, 1, 100, 500), [
        [{x:0, y:0.8}, {x:0.1, y:0.9}], [{x:0.9, y:0}, {x:1, y:0.4}],
    ]);
    assert.deepEqual(project([], 0, 0, 10), []);
    assert.deepEqual(project(samples.slice(0,1), 0, 0, 10), [[{x:1, y:0}]]);
});

test('severity colors distinguish battery depletion and utilization, respecting manual palettes', () => {
    const blue = [0.2,0.5,0.9];
    assert.deepEqual(chartColor('cpu', 95, false, blue), blue);
    assert.deepEqual(chartColor('cpu', null, true, blue), blue);
    assert.deepEqual(chartColor('net', 2000, true, blue), blue);
    assert.notDeepEqual(chartColor('cpu', 95, true, blue), blue);
    assert.deepEqual(chartColor('battery', 95, true, blue), blue);
    assert.notDeepEqual(chartColor('battery', 5, true, blue), blue);
});

test('hover units correspond to the raw stored measurements', () => {
    assert.equal(formatPoint('net', 1024, {}), '1 MiB/s');
    assert.equal(formatPoint('net', 125, {'speed-in-bits':true}), '1.02 Mbit/s');
    assert.equal(formatPoint('thermal', 20, {'fahrenheit-unit':true}), '68 °F');
    assert.equal(formatPoint('gpu', 50.03, {}), '50%');
    assert.equal(formatPoint('disk', 0, {}), '0 MiB/s');
    assert.equal(formatPoint('cpu', null, {}), '—');
});
