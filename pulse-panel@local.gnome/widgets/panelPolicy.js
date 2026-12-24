// boxes contains the natural widths of the other indicators in each panel box.
export function panelBudget(width, boxes, slot) {
    const [left, center, right] = boxes;
    const available = slot === 1
        ? width - 2 * Math.max(left, right) - center
        : (width - center) / 2 - boxes[slot];
    return Math.max(0, Math.floor(available));
}

function priority(row, activity) {
    const weights = {cpu: 7, memory: 6, gpu: 5, net: 4, disk: 3, battery: 2};
    let rank = weights[row.type] ?? 1;
    if (row.type === 'gpu' && (activity === 'ai' || activity === 'gaming'))
        rank = 9;
    if (row.type === 'battery' && activity === 'idle')
        rank = 8;
    return row.panelOnly ? rank + 10 : rank;
}

// Recompute from the requested layout each time so expanding the panel always
// restores the original graphs. Keep at least one entry clickable.
export function fitPanel(rows, budget, activity = 'manual') {
    const result = rows.map(() => 'full');
    let width = rows.reduce((sum, row) => sum + row.digits + row.graph, 0);
    if (width <= budget)
        return result;
    const order = rows.map((row, i) => ({i, rank: priority(row, activity)}))
        .sort((a, b) => a.rank - b.rank || b.i - a.i);
    for (const {i} of order) {
        if (width <= budget)
            return result;
        if (rows[i].digits && rows[i].graph) {
            result[i] = 'digits';
            width -= rows[i].graph;
        }
    }
    for (const {i} of order.slice(0, -1)) {
        if (width <= budget)
            break;
        width -= rows[i].digits || rows[i].graph;
        result[i] = 'hidden';
    }
    return result;
}

export function severity(value, limit) {
    if (!Number.isFinite(value) || !(limit > 0))
        return '';
    if (value >= limit)
        return 'critical';
    return value >= limit - 10 ? 'warning' : '';
}
