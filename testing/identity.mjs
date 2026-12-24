import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('Pulse Panel has isolated settings, panel and type names', () => {
    const read = path => readFileSync('pulse-panel@local.gnome/' + path, 'utf8');
    const meta = JSON.parse(read('metadata.json'));
    assert.equal(meta.uuid, 'pulse-panel@local.gnome');
    assert.equal(meta['settings-schema'], 'org.gnome.shell.extensions.pulse-panel');
    assert.match(read('schemas/' + meta['settings-schema'] + '.gschema.xml'), /path="\/org\/gnome\/shell\/extensions\/pulse-panel\/"/);
    assert.match(read('extension.js'), /_addToPanelBox\('pulse-panel'/);
    assert.doesNotMatch(read('base.js'), /GTypeName: '(TipItem|RotateBinLayout)'/);
});
