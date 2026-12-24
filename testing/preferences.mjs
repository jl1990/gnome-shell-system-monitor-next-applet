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

test('advanced controls have matching schema keys and privacy defaults', () => {
    const schema = readFileSync(new URL('../pulse-panel@local.gnome/schemas/org.gnome.shell.extensions.pulse-panel.gschema.xml', import.meta.url), 'utf8');
    assert.match(prefs, /window\.add\(monitorsPage\);\s+addSettings\(window, settings\);/);
    const defaults = {
        'smooth-graphs': true, 'graph-fill': true, 'dynamic-colors': true, 'auto-fit': true,
        'advanced-metrics': true, 'smart-insights': true, 'persist-history': true,
        'panel-icons': false, 'docker-enabled': false, 'lock-alerts': false,
        'history-window': 300, 'quiet-minutes': 60, 'snooze-until': 0, 'energy-price': '0.0',
        'currency': "'EUR'", 'activity-mode': "'manual'", 'alert-log': '[]', 'energy-state': "'{}'",
    };
    for (const [key, value] of Object.entries(defaults)) {
        const part = schema.split(`<key name="${key}"`)[1]?.split('</key>')[0];
        assert.ok(part?.includes(`<default>${value}</default>`), key);
    }
});
