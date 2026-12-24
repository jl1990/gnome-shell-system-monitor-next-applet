import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';

const prefs = readFileSync(new URL('../pulse-panel@local.gnome/prefs.js', import.meta.url), 'utf8');

test('overview precedes the existing preferences pages', () => {
    const pages = prefs.slice(prefs.indexOf('fillPreferencesWindow(window)'));
    assert.match(pages, /window\.add\(createOverview\(settings\)\)[\s\S]+new SMGeneralPrefsPage[\s\S]+new SMMonitorsPage[\s\S]+new SMWhatsNewPage/);
});

test('overview exposes all layouts, sampling controls and alert limits', () => {
    const start = prefs.indexOf('function createOverview(');
    const overview = prefs.slice(start, prefs.indexOf('\n}', start));
    for (const id of ['panel-profile', 'custom', 'minimal', 'compact', 'detailed',
        'adaptive-refresh', 'alerts-enabled', 'ram-threshold', 'vram-threshold',
        'gpu-temp-threshold', 'cpu-temp-threshold'])
        assert.ok(overview.includes(`'${id}'`), `Missing ${id}`);
    assert.doesNotMatch(overview, /set_strv\(/, 'Selecting a layout must keep saved monitors intact');
});
