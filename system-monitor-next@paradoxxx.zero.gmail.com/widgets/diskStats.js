// /proc/diskstats: device, sectors read and sectors written. Match only
// the prefix we consume, without splitting every line into all its fields.
const record = /^[ \t]*\d+[ \t]+\d+[ \t]+(\S+)[ \t]+\d+[ \t]+\d+[ \t]+(\d+)[ \t]+\d+[ \t]+\d+[ \t]+\d+[ \t]+(\d+)\b/gm;
const partition = /^(?:(?:sd|hd|vd|xvd)[a-z]+\d+|(?:nvme\d+n\d+|mmcblk\d+|md\d+|loop\d+)p\d+)$/;

export function diskCounters(text, device) {
    const target = device.slice(device.lastIndexOf('/') + 1);
    let read = 0;
    let write = 0;
    for (const [, name, input, output] of text.matchAll(record)) {
        if (target === 'all' ? partition.test(name) : target !== name)
            continue;
        read += Number(input);
        write += Number(output);
    }
    return [read, write];
}

export function diskRates(current, previous, seconds) {
    if (!previous || seconds <= 0)
        return [0, 0];
    // Linux accounts in 512-byte sectors regardless of hardware block size.
    return current.map((count, i) => Math.max(0, count - previous[i]) / (2048 * seconds));
}
