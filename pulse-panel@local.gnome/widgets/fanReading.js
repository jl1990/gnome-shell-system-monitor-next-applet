// Once a tachometer is selected, keep reporting its real zero when it stops.
export async function selectFan(sensors, selected, read) {
    const names = selected ? [selected] : Object.keys(sensors).sort();
    const readings = await Promise.all(names.filter(name => Object.hasOwn(sensors, name))
        .map(async name => ({name, rpm: await read(sensors[name])})));
    const valid = readings.filter(({rpm}) => Number.isFinite(rpm) && rpm >= 0);
    return valid.find(({rpm}) => rpm > 0) ?? valid[0] ?? null;
}
