import test from 'node:test';
import assert from 'node:assert/strict';
import {requestFor, alertLog, gpuIndices} from '../pulse-panel@local.gnome/widgets/runtime.js';
import {nvmlReading} from '../pulse-panel@local.gnome/widgets/gpuReading.js';

test('lock and hidden dashboard do not collect private process data', () => {
    const flags = {indices:['0'], smart:true, docker:true, open:true, locked:true};
    assert.equal(requestFor(flags), null);
    assert.deepEqual(requestFor({...flags, allowLocked:true}), {
        indices:['0'], details:false, processes:false, docker:false, gpuProcesses:false,
    });
    assert.equal(requestFor({...flags, locked:false, open:false}).docker, false);
    assert.equal(requestFor({...flags, locked:false}).docker, true);
});
test('only valid recent alerts are restored', () => {
    const entry = {time:123, message:'VRAM'};
    assert.deepEqual(alertLog(['null','bad', JSON.stringify(entry)]), [entry]);
    assert.equal(alertLog(Array(80).fill(JSON.stringify(entry))).length,50);
});
test('NVML renders independent load and VRAM', () => {
    assert.deepEqual(nvmlReading({total:8192,used:2048,load:61}, 'en').metrics,{used:61,memory:25});
});

test('GPU selection is independent of actor lifetime during shell shutdown', () => {
    const gpu = {config: {type:'gpu', display:true}, device_id:'0',
        get actor() { throw new Error('Already disposed'); }};
    assert.deepEqual(gpuIndices([gpu, {config:{type:'gpu', display:false}, device_id:'1'},
        {config:{type:'gpu'}, menu_visible:true, device_id:'2'}]), ['0', '2']);
});
