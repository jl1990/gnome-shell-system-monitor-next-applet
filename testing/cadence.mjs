import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Cadence, activityLayout} from '../pulse-panel@local.gnome/widgets/cadence.js';

test('polling shares a deadline and skips missed periods without drift', () => {
    const c = new Cadence();
    c.set('gpu', 5000, 0);
    c.set('net', 1000, 0);
    assert.deepEqual(c.due(0), ['gpu','net']);
    assert.equal(c.next(), 1000);
    assert.deepEqual(c.due(4990), ['gpu','net']);
    assert.equal(c.next(), 6000);
    c.delete('net');
    assert.equal(c.next(), 10000);
    c.delete('gpu');
    assert.equal(c.next(), Infinity);
});

test('manual layout is untouched, auto-fit reduces on cramped displays', () => {
    assert.equal(activityLayout('custom','manual',false), 'custom');
    assert.equal(activityLayout('compact','ai',false), 'detailed');
    assert.equal(activityLayout('detailed','gaming',false), 'minimal');
    assert.equal(activityLayout('detailed','manual',true), 'minimal');
});

test('cached CPU and disk readings are shared only for the current tick', () => {
    const c = new Cadence();
    let n=0;
    assert.equal(c.once('cpu',()=>++n),1);
    assert.equal(c.once('cpu',()=>++n),1);
    c.due(100);
    assert.equal(c.once('cpu',()=>++n),2);
});

test('sample cells are generated once, even for panel-only widgets', async () => {
    const {samplePoint} = await import('../pulse-panel@local.gnome/widgets/dashboard.js');
    assert.deepEqual(samplePoint('gpu',{used:2,memory:30}), [2,30]);
    assert.deepEqual(samplePoint('cpu',{},'18'),[18]);
});
