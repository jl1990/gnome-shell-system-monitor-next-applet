import assert from 'node:assert/strict';
import {test} from 'node:test';
import {gpuReading} from '../pulse-panel@local.gnome/widgets/gpuReading.js';

test('load and VRAM are independent, even when load exceeds memory', () => {
    const data = gpuReading('32768, 2048, 92\n', 'es');
    assert.deepEqual(data.metrics, {used: 92, memory: 6.25});
    assert.equal(data.display, '92');
    assert.equal(data.display2, '6');
    assert.equal(data.detail, '2 / 32');
    assert.equal(data.detailUnit, 'GiB');
});

test('AMD lines and memory-only GLX output', () => {
    assert.equal(gpuReading('4096\n3072\n0\n', 'en').display, '0');
    const data = gpuReading('4096\n3072\n', 'en');
    assert.equal(data.display, '—');
    assert.equal(data.display2, '75');
    assert.equal(data.detailUnit, 'MiB');
});

test('invalid inputs never show fake idle readings', () => {
    for (const raw of ['', '0,0,N/A', '12,13,101', '1, , -1']) {
        const data = gpuReading(raw, 'en');
        assert.equal(data.display, '—');
        assert.equal(data.display2, '—');
    }
    assert.equal(gpuReading('N/A,N/A,44', 'en').display, '44');
    assert.equal(gpuReading('32768,512,N/A', 'es').detail, '0,5 / 32');
});

test('NVIDIA reports degrees Celsius, watts and fan percentage independently', () => {
    const data = gpuReading('32607, 1809, 14, 45.88, 61.10, 30', 'en');
    assert.deepEqual(data.telemetry, {temperature: 45.88, power: 61.1, fan: 30});
    assert.equal(data.metrics.used, 14);
    const idle = gpuReading('32607, 1809, 0, N/A, [Not Supported], 0', 'en');
    assert.deepEqual(idle.telemetry, {temperature: null, power: null, fan: 0});
    for (const raw of ['4096\n3072\n0', '4096, 12, 4, , -12, 120'])
        assert.deepEqual(gpuReading(raw, 'en').telemetry, {temperature: null, power: null, fan: null});
});
