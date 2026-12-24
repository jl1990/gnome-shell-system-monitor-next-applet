import Gio from 'gi://Gio';

function run(argv, cancellable, done) {
    if (cancellable.is_cancelled())
        return;
    let proc;
    try {
        proc = Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
    } catch {
        done(null);
        return;
    }
    proc.communicate_utf8_async(null, cancellable, (p, result) => {
        let output = null;
        try {
            const [ok, stdout] = p.communicate_utf8_finish(result);
            if (ok && p.get_successful())
                output = stdout;
        } catch {
            // Cancellation stops collection. Other errors allow the fallback.
        }
        if (!cancellable.is_cancelled())
            done(output);
    });
}

export function queryGpu(index, path, cancellable, callback) {
    const argv = ['nvidia-smi', '-i', index, '--query-gpu=memory.total,memory.used,utilization.gpu',
        '--format=csv,noheader,nounits'];
    run(argv, cancellable, output => {
        if (output)
            callback(output);
        else
            run(['/bin/sh', path + '/gpu_usage.sh', index, '--fallback'], cancellable, fallback => callback(fallback ?? ''));
    });
}
