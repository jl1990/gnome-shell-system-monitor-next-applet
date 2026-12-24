export class Cadence {
    constructor() {
        this.jobs = new Map();
        this.cache = new Map();
    }

    set(key, interval, now) {
        this.jobs.set(key, {interval: Math.max(50, interval), at: now});
    }

    delete(key) {
        this.jobs.delete(key);
    }

    once(key, load) {
        if (!this.cache.has(key))
            this.cache.set(key, load());
        return this.cache.get(key);
    }

    next() {
        let earliest = Infinity;
        for (const {at} of this.jobs.values())
            earliest = Math.min(earliest, at);
        return earliest;
    }

    due(now) {
        this.cache.clear();
        const ready = [];
        for (const [key, job] of this.jobs) {
            // Merge near-coincident deadlines, skipping ticks missed during sleep.
            const cutoff = now + Math.min(job.interval / 4, 25);
            if (job.at <= cutoff) {
                job.at += (1 + Math.floor((cutoff - job.at) / job.interval)) * job.interval;
                ready.push(key);
            }
        }
        return ready;
    }
}

export function activityLayout(layout, mode, cramped) {
    if (cramped || mode === 'gaming' || mode === 'idle')
        return 'minimal';
    if (mode === 'ai')
        return 'detailed';
    return mode === 'work' ? 'compact' : layout;
}
