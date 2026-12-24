import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import {gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import {currencies, exportProfile, maxBytes, mergeMonitors, parseProfile, profileKeys} from './settingsFile.js';
import {requestUpdate} from './updater.js';

function choice(group, settings, key, title, choices) {
    const model = new Gtk.StringList();
    for (const [, text] of choices)
        model.append(text);
    const row = new Adw.ComboRow({title, model});
    const sync = () => {
        const value = settings.get_value(key).deepUnpack();
        row.selected = choices.findIndex(([id]) => id === value);
    };
    sync();
    const handler = settings.connect('changed::' + key, sync);
    row.connect('destroy', () => settings.disconnect(handler));
    row.connect('notify::selected', () => {
        const id = choices[row.selected]?.[0];
        if (id !== undefined && settings.get_value(key).deepUnpack() !== id)
            settings.set_value(key, variant(settings, key, id));
    });
    group.add(row);
}

function variant(settings, key, value) {
    return new GLib.Variant(settings.get_value(key).get_type_string(), value);
}

function toggles(group, settings, rows) {
    for (const [key, title, subtitle = ''] of rows) {
        const row = new Adw.SwitchRow({title, subtitle});
        settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
        group.add(row);
    }
}

function spin(group, settings, key, title, lower, upper, step, digits) {
    const row = new Adw.SpinRow({
        title, numeric: true, digits,
        adjustment: new Gtk.Adjustment({lower, upper, step_increment: step, page_increment: step * 10}),
    });
    settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
    group.add(row);
}

function action(group, title, icon, callback) {
    const row = new Adw.ActionRow({title, activatable: true});
    row.add_suffix(new Gtk.Image({icon_name: icon}));
    row.connect('activated', callback);
    group.add(row);
}

function currentMonitors(settings) {
    return settings.get_strv('monitors').map(text => JSON.parse(text));
}

function applyProfile(settings, profile) {
    const monitors = mergeMonitors(currentMonitors(settings), profile.monitors);
    // Keep the live editor out of delayed mode, even on failure.
    const batch = new Gio.Settings({settings_schema: settings.settings_schema});
    batch.delay();
    try {
        for (const [key, value] of Object.entries(profile.settings)) {
            if (!batch.set_value(key, variant(batch, key, value)))
                throw new Error('Setting unavailable');
        }
        if (!batch.set_strv('monitors', monitors.map(m => JSON.stringify(m))))
            throw new Error('Monitor settings unavailable');
        batch.apply();
    } catch (error) {
        batch.revert();
        throw error;
    }
}

function notice(parent, message) {
    new Gtk.AlertDialog({message}).show(parent);
}

function confirmImport(parent, settings, profile) {
    const dialog = new Gtk.AlertDialog({
        message: _('Apply these preferences?'),
        detail: _('Settings and matching monitor styles will change. Local device assignments and connections are preserved. Preferences will close.'),
        buttons: [_('Cancel'), _('Apply')], cancel_button: 0, default_button: 0,
    });
    dialog.choose(parent, null, (source, result) => {
        try {
            if (source.choose_finish(result) === 1) {
                applyProfile(settings, profile);
                parent.close();
            }
        } catch {
            notice(parent, _('Could not apply the settings.'));
        }
    });
}

function readProfile(file, parent, settings) {
    file.read_async(GLib.PRIORITY_DEFAULT, null, (source, result) => {
        let stream;
        try {
            stream = source.read_finish(result);
        } catch {
            notice(parent, _('Could not open the file.'));
            return;
        }
        stream.read_bytes_async(maxBytes + 1, GLib.PRIORITY_DEFAULT, null, (input, response) => {
            try {
                const bytes = input.read_bytes_finish(response).get_data();
                if (bytes.length > maxBytes)
                    throw new Error('Profile too large');
                const profile = parseProfile(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
                confirmImport(parent, settings, profile);
            } catch {
                notice(parent, _('Choose a valid Pulse Panel JSON file up to 512 KiB.'));
            } finally {
                input.close_async(GLib.PRIORITY_DEFAULT, null, null);
            }
        });
    });
}

function writeProfile(file, parent, settings) {
    const values = Object.fromEntries(profileKeys.map(key => [key, settings.get_value(key).deepUnpack()]));
    const data = exportProfile(values, currentMonitors(settings));
    const bytes = new GLib.Bytes(new TextEncoder().encode(JSON.stringify(data, null, 2)));
    if (bytes.get_size() > maxBytes)
        throw new Error('Profile too large');
    file.replace_contents_bytes_async(bytes, null, false, Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION, null, (target, result) => {
        try {
            target.replace_contents_finish(result);
            notice(parent, _('Preferences exported.'));
        } catch {
            notice(parent, _('Could not save the file.'));
        }
    });
}

function chooseFile(parent, settings, save) {
    const dialog = new Gtk.FileDialog({title: save ? _('Export preferences') : _('Import preferences')});
    if (save)
        dialog.initial_name = 'pulse-panel.json';
    const method = save ? 'save' : 'open';
    dialog[method](parent, null, (picker, result) => {
        try {
            const file = picker[method + '_finish'](result);
            if (!file?.is_native()) {
                notice(parent, _('Choose a local file.'));
                return;
            }
            if (save)
                writeProfile(file, parent, settings);
            else
                readProfile(file, parent, settings);
        } catch (error) {
            if (!error.matches?.(Gtk.DialogError, Gtk.DialogError.DISMISSED))
                notice(parent, _('Could not transfer preferences.'));
        }
    });
}

export function addSettings(parent, settings) {
    const page = new Adw.PreferencesPage({title: _('Advanced'), icon_name: 'preferences-other-symbolic'});
    const display = new Adw.PreferencesGroup({title: _('Appearance and history')});
    choice(display, settings, 'history-window', _('History window'), [
        [60, _('1 minute')], [300, _('5 minutes')], [3600, _('1 hour')], [86400, _('24 hours')],
    ]);
    toggles(display, settings, [
        ['panel-icons', _('Use icons for monitor labels')],
        ['auto-fit', _('Fit monitors to available space')],
        ['smooth-graphs', _('Smooth curves')],
        ['graph-fill', _('Gradient fill')],
        ['dynamic-colors', _('Color by utilization')],
        ['persist-history', _('Keep history between sessions'), _('Store readings locally for up to 24 hours.')],
    ]);
    page.add(display);

    const monitoring = new Adw.PreferencesGroup({title: _('Monitoring and alerts')});
    choice(monitoring, settings, 'activity-mode', _('Activity profile'), [
        ['manual', _('Manual')], ['auto', _('Automatic')], ['work', _('Work')],
        ['gaming', _('Gaming')], ['ai', _('AI inference')], ['idle', _('Idle')],
    ]);
    toggles(monitoring, settings, [
        ['advanced-metrics', _('Advanced metrics'), _('Collect process and hardware statistics locally.')],
        ['docker-enabled', _('Docker containers'), _('Read local container statistics using your existing permissions.')],
        ['smart-insights', _('Smart insights'), _('Detect sustained load, memory growth and throttling.')],
        ['lock-alerts', _('Continue monitoring for alerts while locked')],
    ]);
    spin(monitoring, settings, 'quiet-minutes', _('Snooze duration in minutes'), 1, 1440, 1, 0);
    page.add(monitoring);

    const energy = new Adw.PreferencesGroup({
        title: _('Energy estimate'),
        description: _('Uses available CPU and GPU power readings. Other components are excluded.'),
    });
    choice(energy, settings, 'currency', _('Currency'), currencies.map(id => [id, id]));
    spin(energy, settings, 'energy-price', _('Price per kWh'), 0, 100, 0.001, 4);
    page.add(energy);

    const files = new Adw.PreferencesGroup({
        title: _('Preferences and updates'),
        description: _('Transfer appearance, thresholds and monitor order. Commands, connections, permissions and device names stay on this computer.'),
    });
    action(files, _('Export preferences'), 'document-save-symbolic', () => chooseFile(parent, settings, true));
    action(files, _('Import preferences'), 'document-open-symbolic', () => chooseFile(parent, settings, false));
    action(files, _('Check for updates'), 'software-update-available-symbolic', () => requestUpdate(parent));
    page.add(files);
    parent.add(page);
}
