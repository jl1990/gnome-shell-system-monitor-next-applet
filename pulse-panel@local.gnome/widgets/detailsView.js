import St from 'gi://St';
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import {detailRows} from './detailRows.js';

function verticalBox() {
    // Older versions of St.BoxLayout use vertical instead of orientation.
    return new St.BoxLayout('orientation' in St.BoxLayout.prototype
        ? {orientation: Clutter.Orientation.VERTICAL, x_expand: true}
        : {vertical: true, x_expand: true});
}

function addItem(menu, content) {
    const item = new PopupMenu.PopupBaseMenuItem({activate: false, hover: false, can_focus: false});
    item.add_child(content);
    menu.addMenuItem(item);
}

class DetailSection {
    constructor(menu, title, pages, onExpand) {
        this.item = new PopupMenu.PopupSubMenuMenuItem(title);
        menu.addMenuItem(this.item);
        this.rows = [];
        this.page = pages[0][0];
        const tabs = new St.BoxLayout({style_class: 'pulse-tabs', x_expand: true});
        this.buttons = new Map();
        for (const [page, name] of pages) {
            const button = new St.Button({label: name, x_expand: true, can_focus: true,
                style_class: 'pulse-tab', checked: page === this.page});
            button.connect('clicked', () => this.select(page));
            tabs.add_child(button);
            this.buttons.set(page, button);
        }
        addItem(this.item.menu, tabs);
        this.list = verticalBox();
        this.scroll = new St.ScrollView({
            style_class: 'pulse-details', x_expand: true,
            hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.AUTOMATIC,
        });
        if (this.scroll.set_child)
            this.scroll.set_child(this.list);
        else
            this.scroll.add_actor(this.list);
        addItem(this.item.menu, this.scroll);
        this._openId = this.item.menu.connect('open-state-changed', (_menu, open) => {
            onExpand(open);
            if (open)
                this.render();
        });
    }

    destroy() {
        this.item.menu.disconnect(this._openId);
        this.scroll.destroy();
        this.scroll = null;
        this.item.destroy();
        this.item = null;
    }

    select(page) {
        this.page = page;
        for (const [id, button] of this.buttons)
            button.checked = id === page;
        this.render();
        const adjustment = this.scroll.vadjustment ?? this.scroll.get_vscroll_bar?.().get_adjustment();
        if (adjustment)
            adjustment.value = 0;
    }

    addSnooze(extension) {
        this.snooze = new St.Button({style_class: 'pulse-tab', can_focus: true, x_expand: true});
        this.snooze.connect('clicked', () => {
            extension.snooze();
            this.render();
        });
        addItem(this.item.menu, this.snooze);
    }

    render() {
        if (!this.item.menu.isOpen)
            return;
        const {snapshot, insights, history, settings} = this.data;
        const rows = detailRows(this.page, snapshot, insights, history, settings.get_string('currency'), _);
        if (this.snooze) {
            this.snooze.visible = this.page === 'alerts';
            const until = settings.get_int('snooze-until') * 1000;
            this.snooze.label = until > Date.now()
                ? _('Resume alerts') + ' · ' + new Date(until).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})
                : _('Snooze alerts') + ' · ' + settings.get_int('quiet-minutes') + ' min';
        }
        // Keep scroll position and reusable labels stable on each sample.
        while (this.rows.length > rows.length)
            this.rows.pop().box.destroy();
        for (const [i, row] of rows.entries()) {
            if (!this.rows[i])
                this.rows.push(this.createRow());
            const {box, title, value} = this.rows[i];
            const style = row.heading ? 'pulse-detail-heading' : 'pulse-detail-row';
            if (box.style_class !== style)
                box.style_class = style;
            if (title.text !== row.title)
                title.text = row.title;
            if (value.text !== (row.value ?? ''))
                value.text = row.value ?? '';
        }
    }

    createRow() {
        const box = new St.BoxLayout({x_expand: true});
        const title = new St.Label({x_expand: true, style_class: 'pulse-detail-title'});
        title.clutter_text.line_wrap = true;
        title.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        title.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
        const value = new St.Label({x_align: Clutter.ActorAlign.END, style_class: 'pulse-detail-number'});
        box.add_child(title);
        box.add_child(value);
        this.list.add_child(box);
        return {box, title, value};
    }
}

export class DetailsView {
    constructor(menu, extension, onExpand = () => {}) {
        this.settings = extension._Schema;
        const performance = new DetailSection(menu, _('Performance details'), [
            ['processes', _('Processes')], ['hardware', _('Hardware')], ['io', _('I/O')], ['docker', 'Docker'],
        ], onExpand);
        const energy = new DetailSection(menu, _('Energy and alerts'), [
            ['energy', _('Energy')], ['peaks', _('Peaks')], ['alerts', _('Alerts')],
        ], onExpand);
        energy.addSnooze(extension);
        this.sections = [performance, energy];
        this.update(null, null, []);
    }

    get isOpen() {
        return this.sections.some(section => section.item.menu.isOpen);
    }

    update(snapshot, insights, alertHistory) {
        const data = {snapshot, insights, history: alertHistory, settings: this.settings};
        for (const section of this.sections) {
            section.data = data;
            section.render();
        }
    }

    destroy() {
        for (const section of this.sections)
            section.destroy();
        this.sections = [];
        this.settings = null;
    }
}
