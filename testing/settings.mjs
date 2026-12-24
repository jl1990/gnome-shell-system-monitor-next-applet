import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exportProfile, parseProfile, mergeMonitors} from '../pulse-panel@local.gnome/widgets/settingsFile.js';

const cpu = {type:'cpu', device:'all', uuid:'local', style:'both', 'graph-width':80,
    'refresh-time':1000, colors:{user:'#1256ff', system:'#abcdefaa'}, display:true};
const gpu = {type:'gpu', device:'0', uuid:'private', style:'digit', display:true};
const external = {type:'prometheus', server:'private endpoint', metric:'private metric', uuid:'private UUID'};

test('exports public presentation settings without addresses, commands or local device metadata', () => {
    const profile = exportProfile({'panel-profile':'detailed', 'history-window':3600,
        'custom-monitor-command':'private command','docker-enabled':true,'settings-schema-version':2},
    [gpu, external, {...cpu, device:'private label', other:'private'}]);
    assert.doesNotMatch(JSON.stringify(profile), /private|docker-enabled|settings-schema-version/);
    const {settings, monitors} = parseProfile(JSON.stringify(profile));
    assert.deepEqual(settings, {'panel-profile':'detailed', 'history-window':3600});
    assert.deepEqual(mergeMonitors([cpu, external, {...gpu, style:'graph'}], monitors), [gpu, external, cpu]);
});

test('missing devices stay local; duplicate types keep their own configuration', () => {
    const {monitors} = exportProfile({}, [gpu, cpu, {...cpu, display:false}]);
    const second = {...cpu, uuid:'different', device:'1'};
    assert.deepEqual(mergeMonitors([second, cpu, external], monitors), [second, {...cpu, display:false}, external]);
});

test('rejects unknown keys, unsafe colors, invalid ranges, oversized files and malformed sections', () => {
    const profile = exportProfile({}, [cpu]);
    for (const settings of [{'energy-price':-1},{'history-window':86401},{'panel-icons':'yes'},
        {'custom-monitor-command':'bad'},{'panel-profile':'unsupported'},{'docker-enabled':true}])
        assert.throws(()=>parseProfile(JSON.stringify({...profile,settings})));
    for (const patch of [{type:'other'}, {server:'bad'}, {'refresh-time':1}, {colors:{user:'url(x)'}}, {style:'bad'}])
        assert.throws(()=>parseProfile(JSON.stringify({...profile, monitors:[{...profile.monitors[0],...patch}]})));
    for (const patch of [{version:2}, {settings:null}, {monitors:{}}, {monitors:new Array(300).fill(cpu)}])
        assert.throws(()=>parseProfile(JSON.stringify({...profile,...patch})));
    assert.throws(()=>parseProfile(' '.repeat(2 ** 20) + JSON.stringify(profile)));
    assert.throws(()=>parseProfile(JSON.stringify(profile).replace('"settings":{}','"settings":{"__proto__":{}}')));
});
