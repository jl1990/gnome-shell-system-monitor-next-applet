import {test} from 'node:test';
import assert from 'node:assert/strict';
import {panelBudget, fitPanel, severity} from '../pulse-panel@local.gnome/widgets/panelPolicy.js';

test('side budget protects centered clock and existing indicators', () => {
    assert.equal(panelBudget(1280, [130, 180, 230], 2), 320);
    assert.equal(panelBudget(1280, [130, 180, 230], 0), 420);
    assert.equal(panelBudget(1280, [130, 180, 230], 1), 640);
    assert.equal(panelBudget(800, [200, 200, 350], 2), 0);
});

const rows = [
    {type: 'cpu', digits: 50, graph: 40},
    {type: 'gpu', digits: 90, graph: 40},
    {type: 'disk', digits: 0, graph: 50},
];
test('graphs collapse first, graph-only readings are preserved until necessary', () => {
    assert.deepEqual(fitPanel(rows, 270), ['full', 'full', 'full']);
    assert.deepEqual(fitPanel(rows, 190), ['digits', 'digits', 'full']);
    assert.deepEqual(fitPanel(rows, 140), ['digits', 'digits', 'hidden']);
    assert.deepEqual(fitPanel(rows, 270), ['full', 'full', 'full']);
});
test('AI and gaming prioritize GPU, remaining monitor is never dropped', () => {
    for (const activity of ['ai', 'gaming'])
        assert.deepEqual(fitPanel(rows, 100, activity), ['hidden', 'digits', 'hidden']);
    assert.deepEqual(fitPanel(rows, 10, 'work'), ['digits', 'hidden', 'hidden']);
    assert.deepEqual(fitPanel([rows[2]], 0), ['full']);
    assert.deepEqual(fitPanel([], 100), []);
});
test('duplicates retain the first device and panel-only monitors have priority', () => {
    const cpu = {type: 'cpu', digits: 50, graph: 0};
    const net = {type: 'net', digits: 50, graph: 0, panelOnly: true};
    assert.deepEqual(fitPanel([cpu, cpu], 50), ['full', 'hidden']);
    assert.deepEqual(fitPanel([cpu, net], 50), ['hidden', 'full']);
});
test('color thresholds remain independent, finite and unlocalized', () => {
    assert.equal(severity(90, 90), 'critical');
    assert.equal(severity(80, 90), 'warning');
    assert.equal(severity(79, 90), '');
    assert.equal(severity(null, 90), '');
    assert.equal(severity(NaN, 90), '');
    assert.equal(severity(40, 0), '');
});
