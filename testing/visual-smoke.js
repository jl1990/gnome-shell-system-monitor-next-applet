// Loaded only from the temporary headless test installation.
import Shell from 'gi://Shell';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

function wait(ms) {
    return new Promise(resolve => {
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            resolve();
            return GLib.SOURCE_REMOVE;
        });
    });
}

async function capture(actor, name) {
    if (!actor.mapped)
        throw new Error('Unmapped ' + name);
    const [x, y] = actor.get_transformed_position().map(Math.floor);
    const [width, height] = actor.get_transformed_size().map(Math.ceil);
    const file = Gio.File.new_for_path(GLib.get_home_dir() + '/' + name + '.png');
    const stream = file.replace(null, false, Gio.FileCreateFlags.PRIVATE, null);
    try {
        await new Shell.Screenshot().screenshot_area(x, y, width, height, stream);
    } finally {
        stream.close(null);
    }
}

export async function smoke(extension) {
    Main.overview.hide();
    await wait(4500);
    await capture(extension._box, 'panel');
    const menu = extension.__sm.tray.menu;
    menu.open();
    await wait(1250);
    if (!menu.isOpen || !extension.__sm.dashboard.mapped)
        throw new Error('Dashboard not displayed');
    await capture(menu.actor, 'menu');
    menu.close();
    GLib.file_set_contents(GLib.get_home_dir() + '/complete', 'ok');
}
