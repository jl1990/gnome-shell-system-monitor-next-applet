import Cairo from 'cairo';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import {groupMonitors, menuValues, telemetryText} from './dashboard.js';
import {nearest, project, chartColor, formatPoint} from './chartMath.js';

const center = Clutter.ActorAlign.CENTER;
const durations = [60, 300, 3600, 86400];

function label(text, style) {
    return new St.Label({text, style_class: 'pulse-' + style, y_align: center});
}

// Horizontal Bézier tangents keep each segment within its sample bounds.
function trace(cr, line, width, height, scale, rgb, options) {
    const x = point => scale * 2 + point.x * (width - 4 * scale);
    const y = point => height - 2 * scale - (height - 4 * scale) * point.y;
    cr.moveTo(x(line[0]), y(line[0]));
    if (line.length === 1)
        cr.lineTo(x(line[0]) - scale, y(line[0]));
    for (let i = 1; i < line.length; i++) {
        const a = line[i - 1], b = line[i];
        if (options.smooth) {
            const mid = (x(a) + x(b)) / 2;
            cr.curveTo(mid, y(a), mid, y(b), x(b), y(b));
        } else {
            cr.lineTo(x(b), y(b));
        }
    }
    cr.setSourceRGBA(...rgb, 1);
    if (!options.fill || line.length < 2) {
        cr.stroke();
        return;
    }
    cr.strokePreserve();
    cr.lineTo(x(line.at(-1)), height);
    cr.lineTo(x(line[0]), height);
    cr.closePath();
    const gradient = new Cairo.LinearGradient(0, 0, 0, height);
    gradient.addColorStopRGBA(0, ...rgb, 0.48);
    gradient.addColorStopRGBA(1, ...rgb, 0.04);
    cr.setSource(gradient);
    cr.fill();
}

function drawLane(cr, state, channel, width, height, scale) {
    const {widget, points, max, options} = state;
    const type = widget.config.type;
    const colorIndex = type === 'net' ? channel * 2 : channel;
    const color = widget.colors[colorIndex] ?? widget.colors[0];
    if (!color)
        return;
    const base = [color.red / 255, color.green / 255, color.blue / 255];
    const rgb = chartColor(type, points.at(-1)?.values[channel], options.dynamic, base);
    // Allow bucket averaging and the idle backoff without drawing across suspend.
    const maxGap = Math.max(options.seconds * 1000 / 30, (widget.effectiveInterval || 1000) * 8);
    for (const line of project(points, channel, max, maxGap))
        trace(cr, line, width, height, scale, rgb, options);
}

function drawTrace(area, state) {
    const [width, height] = area.get_surface_size();
    const cr = area.get_context();
    try {
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        cr.setSourceRGBA(0.5, 0.55, 0.6, 0.12);
        cr.paint();
        cr.setLineCap(Cairo.LineCap.ROUND);
        cr.setLineWidth(1.7 * scale);
        const lane = height / state.channels.length;
        for (const channel of state.channels) {
            drawLane(cr, state, channel, width, lane, scale);
            cr.translate(0, lane);
        }
        if (state.cursor >= 0) {
            const {points, cursor} = state;
            const span = points.at(-1).time - points[0].time;
            const fraction = span > 0 ? (points[cursor].time - points[0].time) / span : 1;
            const color = area.get_theme_node().get_foreground_color();
            cr.setSourceRGBA(color.red / 255, color.green / 255, color.blue / 255, 0.9);
            cr.rectangle(2 * scale + (width - 4 * scale) * fraction, -height, scale, height);
            cr.fill();
        }
    } finally {
        cr.$dispose();
    }
}

function inspectText(state, index) {
    const {points, widget, channels, name, options} = state;
    if (index < 0)
        return name + ' · ' + _('No samples yet');
    const {time, values} = points[index];
    const type = widget.config.type;
    const fmt = value => formatPoint(type, value, widget.config);
    const lines = [name + ' · ' + new Date(time).toLocaleString()];
    for (const channel of channels) {
        const stats = widget.timeline.stats(options.seconds, channel, state.now);
        const prefix = type === 'disk' ? ['R ', 'W '] : ['↓ ', '↑ '];
        lines.push((channels.length > 1 ? prefix[channel] : '') + fmt(values[channel]));
        if (stats) {
            lines.push([_('Min') + ' ' + fmt(stats.min), _('Avg') + ' ' + fmt(stats.avg),
                _('Max') + ' ' + fmt(stats.max)].join('   ·   '));
        }
    }
    return lines.join('\n');
}

function enableInspection(graph, state) {
    let tip;
    const hide = () => {
        tip?.destroy();
        tip = null;
        state.cursor = -1;
        if (graph.mapped)
            graph.queue_repaint();
    };
    const show = index => {
        if (tip && index === state.cursor)
            return;
        if (!tip) {
            tip = label('', 'inspect');
            Main.uiGroup.add_child(tip);
        }
        state.cursor = index;
        tip.text = inspectText(state, index);
        const [x, y] = graph.get_transformed_position();
        const [w, h] = graph.get_transformed_size();
        const monitor = Main.layoutManager.findMonitorForActor(graph);
        const [, width] = tip.get_preferred_width(-1);
        const [, height] = tip.get_preferred_height(width);
        const left = Math.max(monitor.x, Math.min(x + (w - width) / 2, monitor.x + monitor.width - width));
        const top = y - height - 6 < monitor.y ? y + h + 6 : y - height - 6;
        tip.set_position(Math.round(left), Math.round(top));
        graph.queue_repaint();
    };
    const pointer = (_actor, event) => {
        const [ok, x] = graph.transform_stage_point(...event.get_coords());
        if (ok)
            show(nearest(state.points, x / Math.max(1, graph.width)));
        return Clutter.EVENT_PROPAGATE;
    };
    graph.connect('enter-event', pointer);
    graph.connect('motion-event', pointer);
    graph.connect('leave-event', () => {
        hide();
        return Clutter.EVENT_PROPAGATE;
    });
    graph.connect('notify::mapped', () => {
        if (!graph.mapped)
            hide();
    });
    graph.connect('destroy', () => tip?.destroy());
    return () => {
        if (tip) {
            const index = Math.min(state.cursor, state.points.length - 1);
            state.cursor = -1;
            show(index);
        }
    };
}

function addRow(grid, row, name, widget, channel, options) {
    const title = label(name, 'resource');
    const graph = new St.DrawingArea({style_class: 'pulse-history', y_align: center, reactive: true});
    const type = widget.config.type;
    const channels = ['disk', 'net'].includes(type) ? [0, 1] : [channel];
    const state = {widget, name, channels, options, cursor: -1, points: [], max: 1};
    graph.connect('repaint', area => drawTrace(area, state));
    const refreshTip = enableInspection(graph, state);
    const value = label('—', 'reading');
    const detail = label('', 'detail');
    [title, graph, value, detail].forEach((item, col) => grid.attach(item, col, row, 1, 1));
    return (reading, extra, points, now) => {
        value.text = reading;
        detail.text = extra ?? '';
        state.now = now;
        state.points = points;
        const fixed = ['cpu', 'memory', 'swap', 'gpu', 'battery'].includes(type);
        state.max = fixed ? 100 : Math.max(1, ...points.flatMap(point => point.values).filter(Number.isFinite));
        refreshTip();
        if (graph.mapped)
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

function addToolbar(grid, extension, options) {
    const bar = new St.BoxLayout({style_class: 'pulse-toolbar'});
    const title = label(_('History'), 'toolbar-title');
    title.x_expand = true;
    bar.add_child(title);
    const names = [_('1 min'), _('5 min'), _('1 h'), _('24 h')];
    const controls = durations.map((seconds, i) => {
        const button = new St.Button({label: names[i], style_class: 'pulse-window', can_focus: true});
        button.connect('clicked', () => extension._Schema.set_int('history-window', seconds));
        bar.add_child(button);
        return button;
    });
    grid.attach(bar, 0, 0, 4, 1);
    const settings = extension._Schema;
    const sync = () => {
        options.seconds = settings.get_int('history-window');
        if (![60, 300, 3600, 86400].includes(options.seconds))
            options.seconds = 300;
        options.smooth = settings.get_boolean('smooth-graphs');
        options.fill = settings.get_boolean('graph-fill');
        options.dynamic = settings.get_boolean('dynamic-colors');
        controls.forEach((button, index) => {
            if (durations[index] === options.seconds)
                button.add_style_pseudo_class('checked');
            else
                button.remove_style_pseudo_class('checked');
        });
        for (const widget of extension.__sm.elts)
            widget.updateDashboard?.();
    };
    sync();
    const id = settings.connect('changed', (_schema, key) => {
        if (['history-window', 'smooth-graphs', 'graph-fill', 'dynamic-colors'].includes(key))
            sync();
    });
    bar.connect('destroy', () => settings.disconnect(id));
}

function addSection(grid, row, heading, widgets, options) {
    const header = new St.Button({style_class: 'pulse-fold', can_focus: true, x_expand: true});
    const bar = new St.BoxLayout();
    const icon = new St.Icon({icon_name: 'pan-down-symbolic', style_class: 'pulse-chevron'});
    bar.add_child(icon);
    bar.add_child(label(heading.toLocaleUpperCase(), 'section'));
    header.set_child(bar);
    grid.attach(header, 0, row++, 4, 1);
    const previous = new Set(options.container.get_children());
    for (const widget of widgets) {
        const type = widget.config.type;
        const first = addRow(grid, row++, widget.item_name, widget, 0, options);
        const second = type === 'gpu' ? addRow(grid, row++, 'VRAM', widget, 1, options) : null;
        const sensors = second ? addTelemetry(grid, row++) : null;
        widget.updateDashboard = () => {
            if (options.closed.has(heading))
                return;
            const data = widget.lastSample ?? {};
            const [primary, extra, detail] = menuValues(type, data, widget.constructor.metadata);
            const now = Date.now();
            const points = widget.timeline.range(options.seconds, now);
            first(primary, second ? '' : extra, points, now);
            second?.(extra, detail, points, now);
            sensors?.(data.telemetry ?? {});
        };
    }
    const actors = options.container.get_children().filter(child => !previous.has(child));
    const sync = () => {
        const expanded = !options.closed.has(heading);
        icon.icon_name = expanded ? 'pan-down-symbolic' : 'pan-end-symbolic';
        for (const actor of actors)
            actor.visible = expanded;
        for (const widget of widgets)
            widget.updateDashboard();
    };
    header.connect('clicked', () => {
        if (!options.closed.delete(heading))
            options.closed.add(heading);
        sync();
    });
    sync();
    return row;
}

export function buildDashboard(extension) {
    const {elts, dashboard} = extension.__sm;
    if (!dashboard)
        return;
    dashboard.destroy_all_children();
    for (const widget of elts)
        widget.updateDashboard = null;
    const grid = new Clutter.GridLayout({row_spacing: 4, column_spacing: 12});
    const container = new St.Widget({layout_manager: grid, style_class: 'pulse-dashboard'});
    dashboard.add_child(container);
    extension.__sm.collapsed ??= new Set();
    const options = {container, closed: extension.__sm.collapsed};
    addToolbar(grid, extension, options);
    const headings = [_('System'), _('Graphics'), _('Storage and network'), _('Sensors and other')];
    let row = 1;
    for (const [index, group] of groupMonitors(elts).entries()) {
        if (group.length)
            row = addSection(grid, row, headings[index], group, options);
    }
    dashboard.visible = row > 1;
}
