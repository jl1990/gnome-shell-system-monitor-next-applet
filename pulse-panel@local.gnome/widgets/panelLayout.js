import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {source_is_alive, source_remove_if_alive} from '../common.js';
import {fitPanel, panelBudget, severity} from './panelPolicy.js';

const ICONS = {
    cpu: 'view-grid', memory: 'media-flash', gpu: 'video-display', net: 'network-wired',
    disk: 'drive-harddisk', swap: 'drive-multidisk', freq: 'power-profile-performance',
    thermal: 'weather-clear', fan: 'view-refresh', prometheus: 'system-run',
};

function widthOf(actor) {
    return Math.ceil(actor.get_preferred_width(-1)[1]);
}

function show(actor, visible) {
    if (actor && actor.visible !== visible)
        actor.visible = visible;
}

function applyColor(actor, level) {
    if (!actor)
        return;
    for (const name of ['warning', 'critical']) {
        const css = 'pulse-level-' + name;
        if (actor.has_style_class_name(css) === (level === name))
            continue;
        if (level === name)
            actor.add_style_class_name(css);
        else
            actor.remove_style_class_name(css);
    }
}

function readings(type, data, settings) {
    const metrics = data?.metrics;
    switch (type) {
    case 'cpu': return [severity(Number(data?.display), 90)];
    case 'memory': return [severity(metrics?.program * 100, settings.get_int('ram-threshold'))];
    case 'swap': return [severity(metrics?.used * 100, 90)];
    case 'thermal': return [severity(metrics?.tz0, settings.get_int('cpu-temp-threshold'))];
    case 'gpu': return [severity(metrics?.used, 90), severity(metrics?.memory, settings.get_int('vram-threshold'))];
    default: return [];
    }
}

export class PanelLayout {
    constructor(extension) {
        this._extension = extension;
        this._settings = extension._Schema;
        this._icons = new WeakMap();
        this._samples = new WeakMap();
        this._boxes = [Main.panel._leftBox, Main.panel._centerBox, Main.panel._rightBox];
        this._observed = [...this._boxes, Main.panel, extension._box];
        for (const actor of this._observed)
            actor.connectObject('notify::allocation', () => this._queueFit(), this);
        this._settings.connectObject('changed', (_settings, key) => {
            if (['auto-fit', 'panel-icons', 'dynamic-colors', 'rotate-labels', 'icon-display'].includes(key) ||
                key.endsWith('-threshold'))
                this.refresh();
        }, this);
        this.refresh();
    }

    refresh() {
        this._auto = this._settings.get_boolean('auto-fit');
        this._dynamic = this._settings.get_boolean('dynamic-colors');
        const icons = this._settings.get_boolean('panel-icons');
        for (const widget of this._extension.__sm.elts) {
            const name = ICONS[widget.config.type];
            let icon = this._icons.get(widget);
            if (!icon && name && icons) {
                icon = new St.Icon({
                    icon_name: name + '-symbolic',
                    style_class: 'pulse-panel-symbol',
                    accessible_name: widget.item_name,
                    y_align: Clutter.ActorAlign.CENTER,
                });
                widget.actor.insert_child_at_index(icon, 0);
                this._icons.set(widget, icon);
            }
            this._showWidget(widget, 'full');
            this.update(widget, this._samples.get(widget));
        }
        this._queueFit();
    }

    update(widget, data) {
        this._samples.set(widget, data);
        const [primary = '', secondary = ''] = this._dynamic
            ? readings(widget.config.type, data, this._settings) : [];
        const first = widget.config.type === 'gpu' ? 1 : 0;
        applyColor(widget.text_items[first], primary);
        applyColor(widget.text_items[4], secondary);
        applyColor(this._icons.get(widget), primary);
        applyColor(widget.label, widget.config.style === 'graph' ? primary : '');
    }

    _queueFit() {
        if (!this._auto || source_is_alive(this._pending))
            return;
        // Never change child visibility during a Clutter allocation.
        this._pending = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._pending = null;
            if (this._auto)
                this._fit();
            return GLib.SOURCE_REMOVE;
        });
    }

    _fit() {
        const {__sm: sm, _box: box, activity} = this._extension;
        const slot = this._boxes.findIndex(actor => actor.contains(box));
        if (slot < 0 || !Main.panel.width || !box.mapped)
            return;
        const boxes = this._boxes.map(widthOf);
        boxes[slot] -= widthOf(box);
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const widgets = sm.elts.filter(widget => widget.actor.visible);
        const spacing = box.get_theme_node().get_length('spacing') * widgets.length;
        const overhead = (sm.icon.actor.visible ? widthOf(sm.icon.actor) : 0) + spacing + 8 * scale;
        const budget = panelBudget(Main.panel.width, boxes, slot) - overhead;
        const rows = widgets.map(widget => this._measure(widget));
        const layout = fitPanel(rows, budget, activity);
        widgets.forEach((widget, i) => this._showWidget(widget, layout[i]));
    }

    _measure(widget) {
        const {type, style} = widget.config;
        const caption = this._icons.get(widget) && this._settings.get_boolean('panel-icons')
            ? this._icons.get(widget) : widget.label_bin;
        const title = widget.config['show-text'] ? widthOf(caption) : 0;
        const digits = style === 'graph' ? 0 : widthOf(widget.text_box) + title;
        let graph = style === 'digit' ? 0 : widthOf(widget.chart.actor);
        if (widget.extra_text_items && widget.config['graph-average'])
            graph += Object.values(widget.extra_text_items).reduce((sum, item) => sum + widthOf(item), 0);
        return {type, panelOnly: !widget.menu_visible, digits, graph: graph + (digits ? 0 : title)};
    }

    _showWidget(widget, mode) {
        // Widget visibility also controls sampling, so only change its children.
        const visible = mode !== 'hidden';
        const title = visible && Boolean(widget.config['show-text']);
        const icon = this._icons.get(widget);
        const useIcon = Boolean(icon) && this._settings.get_boolean('panel-icons');
        show(icon, title && useIcon);
        show(widget.label_bin, title && !useIcon);
        show(widget.text_box, visible && widget.config.style !== 'graph');
        show(widget.chart.actor, mode === 'full' && widget.config.style !== 'digit');
        widget.update_extra_visibility();
    }

    destroy() {
        source_remove_if_alive(this._pending);
        this._settings.disconnectObject(this);
        for (const actor of this._observed)
            actor.disconnectObject(this);
        this._extension = null;
    }
}
