import {test} from 'node:test';
import assert from 'node:assert/strict';
import {profileConfig, sampleInterval, alertValues, AlertState} from '../pulse-panel@local.gnome/widgets/policy.js';

test('profiles overlay the panel without changing saved monitor settings', () => {
    const saved = Object.freeze({type:'gpu', display:true, style:'graph', 'graph-width':90});
    assert.equal(profileConfig(saved, 'minimal').style, 'digit');
    assert.equal(profileConfig(saved, 'compact')['graph-width'], 42);
    assert.equal(profileConfig(saved, 'detailed').style, 'both');
    assert.equal(profileConfig(saved, 'custom'), saved);
    assert.equal(profileConfig(saved, 'unknown'), saved);
    const hidden = {...saved, display:false};
    assert.equal(profileConfig(hidden, 'detailed'), hidden);
});

test('idle intervals back off without accelerating a slow source', () => {
    assert.equal(sampleInterval(1000, true), 4000);
    assert.equal(sampleInterval(10000, true), 30000);
    assert.equal(sampleInterval(60000, true), 60000);
    assert.equal(sampleInterval(1000, false), 1000);
});

test('alert values are independent from localized display units', () => {
    assert.deepEqual(alertValues('gpu', {metrics:{memory:91}, telemetry:{temperature:85}}),
        {'vram-threshold':91, 'gpu-temp-threshold':85});
    assert.deepEqual(alertValues('memory', {metrics:{program:0.75}}), {'ram-threshold':75});
    assert.deepEqual(alertValues('thermal', {metrics:{tz0:80}, display:'176'}), {'cpu-temp-threshold':80});
});

test('two high readings trigger once, gaps interrupt confirmation and recovery rearms', () => {
    const state = new AlertState();
    const results = [95,null,96,98,99,89,92,95,84,93,94].map(v=>state.observe(v,90));
    assert.deepEqual(results,[false,false,false,true,false,false,false,false,false,false,true]);
});
