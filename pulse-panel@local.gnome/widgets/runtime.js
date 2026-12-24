export function requestFor({indices, smart, docker, open, locked, allowLocked, auto = false}) {
    if (locked && !allowLocked)
        return null;
    const details = open && !locked;
    const processes = details || (smart && !locked);
    return {indices, details, processes, docker: details && docker,
        gpuProcesses: processes || (auto && !locked)};
}

export function alertLog(entries) {
    return entries.slice(0, 50).flatMap(entry => {
        try {
            const item = JSON.parse(entry);
            if (Number.isFinite(item?.time) && typeof item.message === 'string')
                return [item];
        } catch {
            // Ignore invalid entries from older settings.
        }
        return [];
    });
}

export function gpuIndices(widgets) {
    return widgets.filter(w => w.config.type === 'gpu' && (w.config.display || w.menu_visible))
        .map(w => w.device_id || '0');
}
