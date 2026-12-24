import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import {gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const helper = Gio.File.new_for_uri(import.meta.url).get_parent().get_child('collectors').get_child('update.py').get_path();
const busy = new WeakSet();

function dialog(window, heading, body, accept = null) {
    return new Promise(resolve => {
        const message = new Adw.MessageDialog({transient_for: window, modal: true, heading, body, destroy_with_parent: true});
        message.add_response('close', accept ? _('Cancel') : _('Close'));
        message.set_close_response('close');
        message.set_default_response('close');
        if (accept) {
            message.add_response('accept', accept);
            message.set_response_appearance('accept', Adw.ResponseAppearance.SUGGESTED);
        }
        message.connect('response', (_dialog, response) => resolve(response === 'accept'));
        message.present();
    });
}

function run(...args) {
    const proc = Gio.Subprocess.new(['python3', '-I', '-B', helper, ...args],
        Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
    return new Promise((resolve, reject) => {
        proc.communicate_utf8_async(null, null, (process, result) => {
            try {
                const [ok, output] = process.communicate_utf8_finish(result);
                if (!ok || !process.get_successful())
                    throw new Error('Update helper failed');
                resolve(JSON.parse(output));
            } catch (error) {
                reject(error);
            }
        });
    });
}

export async function requestUpdate(window) {
    if (busy.has(window))
        return;
    busy.add(window);
    let checking = true;
    try {
        const confirm = await dialog(window, _('Check for Pulse Panel updates?'),
            _('Contact GitHub to check the latest stable release. No settings or usage data are sent.'), _('Check'));
        if (!confirm)
            return;
        const release = await run('check');
        if (!window.get_visible())
            return;
        if (!release.available) {
            await dialog(window, _('Pulse Panel is up to date'), release.version);
            return;
        }
        const install = await dialog(window, _('Install Pulse Panel %s?').format(release.version),
            _('Download the ZIP from GitHub, verify its checksum and GNOME compatibility, then replace your local extension.'), _('Install'));
        if (!install)
            return;
        checking = false;
        await run('install', JSON.stringify(release));
        if (window.get_visible())
            await dialog(window, _('Pulse Panel installed'), _('Sign out and back in to load the new version.'));
    } catch {
        if (window.get_visible()) {
            const reason = checking
                ? _('Check your connection and whether a stable release is published.')
                : _('The package changed, could not be verified, is incompatible, or could not be installed.');
            await dialog(window, _('Update failed'), reason);
        }
    } finally {
        busy.delete(window);
    }
}
