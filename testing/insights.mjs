import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Insights} from '../pulse-panel@local.gnome/widgets/insights.js';

const sample = (insights, seconds, snapshot = {}, options = {}) =>
    insights.observe(snapshot, {now: seconds * 1000, price: 0.2, ...options});
const gpu = fields => ({gpus: {'0': fields}});
const kinds = result => result.events.map(event => event.kind);

test('power uses only adjacent readings of each sensor, including zero, and skips long gaps', () => {
    const insights = new Insights();
    assert.equal(sample(insights, 0).watts, null);
    const start = sample(insights, 1, {cpuPower: 0, ...gpu({power: 60})});
    assert.equal(start.watts, 60);
    assert.equal(start.coverage, 'CPU + GPU');
    const end = sample(insights, 31, {cpuPower: 120, ...gpu({power: 60})});
    assert.equal(end.kwh, 0.001);
    assert.equal(end.cost, 0.0002);
    const partial = sample(insights, 61, {cpuPower: null, ...gpu({power: 60})}, {price: 0.4});
    assert.equal(partial.coverage, 'GPU');
    assert.equal(partial.kwh, 0.0015);
    assert.equal(partial.cost, 0.0004);
    sample(insights, 91, gpu({power: NaN}));
    sample(insights, 121, gpu({power: 60}));
    assert.equal(sample(insights, 300, gpu({power: 300})).kwh, partial.kwh);
    assert.equal(sample(insights, 290, gpu({power: 300})).kwh, partial.kwh);
    const restored = new Insights(insights.serialize());
    assert.equal(sample(restored, 310, gpu({power: 300})).kwh, partial.kwh);
    assert.equal(sample(new Insights({kwh:-1,cost:Infinity}), 0).cost, 0);
});

test('automatic and explicit modes distinguish GPU compute, games, inactivity and regular work', () => {
    const insights = new Insights();
    assert.equal(sample(insights, 0).mode, 'work');
    assert.equal(sample(insights, 5, {}, {idle:true}).mode, 'idle');
    assert.equal(sample(insights, 10, gpu({load:85}), {foreground:'steam_app_123.desktop'}).mode, 'gaming');
    const model = gpu({load:85, processes:[{compute:true,name:'ollama'}]});
    assert.equal(sample(insights, 15, model, {idle:true}).mode, 'ai');
    assert.equal(sample(insights, 20, model, {mode:'gaming'}).mode, 'gaming');
    assert.equal(sample(insights, 25, {}, {mode:'unknown'}).mode, 'work');
    assert.equal(sample(insights, 30, {}, {mode:'manual'}).mode, 'manual');
});

test('idle load and VRAM need sustained observations, fire once, and reset on gaps', () => {
    const insights = new Insights();
    const high = gpu({load:94, used:970, total:1000});
    const read = t => kinds(sample(insights,t,high,{idle:true}));
    assert.deepEqual(read(0), []);
    assert.deepEqual(read(30), ['vram']);
    assert.deepEqual(read(60), []);
    assert.deepEqual(read(90), []);
    assert.deepEqual(read(120), ['idle-gpu']);
    assert.deepEqual(read(150), []);
    assert.deepEqual(read(400), []);
    assert.deepEqual(read(430), ['vram']);
    assert.deepEqual(read(460), []);
    assert.deepEqual(read(490), []);
    assert.deepEqual(read(520), ['idle-gpu']);
});

test('throttling records actual reasons and cooldown survives recovery', () => {
    const insights = new Insights();
    const snapshot = {throttling:['thermal'],...gpu({throttling:['power limit']})};
    const first = sample(insights, 0, snapshot);
    assert.deepEqual(kinds(first).sort(), ['cpu-throttle','gpu-throttle']);
    assert.match(first.events.map(e => e.message).join(' '), /power limit/);
    sample(insights, 10);
    assert.deepEqual(kinds(sample(insights, 20, snapshot)), []);
    assert.equal(kinds(sample(insights, 400, snapshot)).length, 2);
});

test('growth requires sustained increases with the same PID and start ticks', () => {
    const run = (ram, start) => {
        const insights = new Insights();
        const events = [];
        for (let i=0; i<=12; i++) {
            const processes = [{pid:55, start:start(i), name:'worker', ram:ram(i)}];
            events.push(...sample(insights, i*30, {processes}).events);
        }
        return events;
    };
    const events = run(i=>100+i*30, ()=>1);
    assert.equal(events.length,1);
    assert.equal(events[0].kind, 'memory-growth');
    assert.match(events[0].message, /worker/);
    assert.deepEqual(run(i=>i<5 ? 100 : 600, ()=>1), []);
    assert.deepEqual(run(i=>100+i*30, i=>i<5 ? 1 : 2), []);
    assert.deepEqual(run(i=>10000+i*30, ()=>1), []);
});

test('peaks record simultaneous top users, not process names inferred from VRAM', () => {
    const insights = new Insights();
    sample(insights,0,{processes:[{cpu:2,name:'early'}],...gpu({load:3})});
    const snapshot = {processes:[{cpu:5,name:'small'},{cpu:195,name:'worker'}],
        ...gpu({load:93,processes:[{name:'idle',vram:8192,gpu:null},{name:'renderer',gpu:80}]})};
    const result = sample(insights, 5, snapshot);
    assert.equal(result.peaks.length,2);
    const messages = result.peaks.map(p => p.message).join(' ');
    assert.match(messages,/worker/);
    assert.match(messages,/renderer/);
    assert.doesNotMatch(messages,/early|idle/);
    assert.ok(result.peaks.every(p=>p.time===5000));
    assert.equal(sample(insights,10,snapshot).peaks.length,2);
    assert.deepEqual(Object.keys(insights.serialize()).sort(), ['cost','kwh']);
});
