import St from 'gi://St';
import Clutter from 'gi://Clutter';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import {groupMonitors, menuValues, telemetryText} from './dashboard.js';

const center = Clutter.ActorAlign.CENTER;

function label(text, style) {
    return new St.Label({text, style_class: 'pulse-' + style, y_align: center});
}

function drawTrace(area, widget, channel) {
    const [width, height] = area.get_surface_size();
    const cr = area.get_context();
    try {
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const split = ['disk', 'net'].includes(widget.config.type);
        const fixed = ['cpu', 'memory', 'swap', 'gpu'].includes(widget.config.type);
        const max = fixed ? 100 : Math.max(1, ...widget.history.flat().filter(Number.isFinite));
        cr.setSourceRGBA(0.5, 0.55, 0.6, 0.12);
        cr.rectangle(0, 0, width, height);
        cr.fill();
        const lane = split ? height / 2 : height;
        for (const index of split ? [0, 1] : [channel]) {
            const colorIndex = widget.config.type === 'net' ? index * 2 : index;
            const color = widget.colors[colorIndex] ?? widget.colors[0];
            if (!color)
                continue;
            const points = widget.history.map(sample => sample[index]);
            cr.setSourceRGBA(color.red / 255, color.green / 255, color.blue / 255, 1);
            cr.setLineWidth(1.7 * scale);
            const baseline = split ? lane * (index + 1) : lane;
            trace(cr, points, width, lane, baseline, max, scale);
        }
    } finally {
        cr.$dispose();
    }
}

function trace(cr, points, width, height, baseline, max, scale) {
    const step = (width - 4 * scale) / Math.max(1, points.length - 1);
    let connected = false;
    for (const [i, value] of points.entries()) {
        if (!Number.isFinite(value)) {
            connected = false;
            continue;
        }
        const x = width - 2 * scale - (points.length - 1 - i) * step;
        const y = baseline - 2 * scale - (height - 4 * scale) * Math.max(0, Math.min(1, value / max));
        if (!connected)
            cr.moveTo(x - 2 * scale, y);
        cr.lineTo(x, y);
        connected = true;
    }
    cr.stroke();
}

function addRow(grid, row, name, widget, channel) {
    const title = label(name, 'resource');
    const graph = new St.DrawingArea({style_class: 'pulse-history', y_align: center});
    graph.connect('repaint', area => drawTrace(area, widget, channel));
    const value = label('—', 'reading');
    const detail = label('', 'detail');
    [title, graph, value, detail].forEach((item, col) => grid.attach(item, col, row, 1, 1));
    return (reading, extra = '') => {
        value.text = reading;
        detail.text = extra;
        graph.queue_repaint();
    };
}

function addTelemetry(grid, row) {
    const bar = new St.BoxLayout({style_class: 'pulse-telemetry'});
    const readings = [_('Temperature'), _('Power'), _('Fan')].map(title => {
        const cell = new St.BoxLayout({x_expand: true, style_class: 'pulse-cell'});
        const value = label('—', 'sensor');
        cell.add_child(label(title, 'caption'));
        cell.add_child(value);
        bar.add_child(cell);
        return value;
    });
    grid.attach(bar, 0, row, 4, 1);
    return data => telemetryText(data).forEach((text, i) => readings[i].text = text);
}

export function buildDashboard(extension) {
    const {elts, dashboard} = extension.__sm;
    if (!dashboard)
        return;
    dashboard.destroy_all_children();
    for (const widget of elts)
        widget.updateDashboard = null;
    const grid = new Clutter.GridLayout({row_spacing: 5, column_spacing: 14});
    dashboard.add_child(new St.Widget({layout_manager: grid, style_class: 'pulse-dashboard'}));
    const headings = [_('System'), _('Graphics'), _('Storage and network'), _('Sensors and other')];
    let row = 0;
    for (const [index, group] of groupMonitors(elts).entries()) {
        if (!group.length)
            continue;
        grid.attach(label(headings[index].toLocaleUpperCase(), 'section'), 0, row++, 4, 1);
        for (const widget of group) {
            const type = widget.config.type;
            const first = addRow(grid, row++, widget.item_name, widget, 0);
            const second = type === 'gpu' ? addRow(grid, row++, 'VRAM', widget, 1) : null;
            const sensors = second ? addTelemetry(grid, row++) : null;
            widget.updateDashboard = () => {
                const data = widget.lastSample ?? {};
                const [primary, extra, detail] = menuValues(type, data, widget.constructor.metadata);
                first(primary, second ? '' : extra);
                second?.(extra, detail);
                sensors?.(data.telemetry ?? {});
            };
            widget.updateDashboard();
        }
    }
    dashboard.visible = row > 0;
}
