"""One private JSON-lines pipe. No network, command execution or paths in the protocol."""
import json
from pathlib import Path
import sys


def serve(source, destination, gpu, linux, processes):
    try:
        for line in source:
            result = {}
            try:
                request = json.loads(line)
                if not isinstance(request, dict):
                    raise ValueError()
                indices = list(dict.fromkeys(str(i) for i in request.get('indices', []) if str(i).isdigit()))[:32]
                details = request.get('details') is True
                try:
                    result['gpus'] = gpu.sample(indices, details or request.get('gpuProcesses') is True)
                    if not indices:
                        gpu.close()
                except Exception:
                    result['gpus'] = {}
                try:
                    result.update(linux.sample(details))
                except Exception:
                    pass
                if request.get('processes') is True:
                    result.update(processes.sample(request.get('docker') is True))
                else:
                    processes.close()
                response = json.dumps(result, allow_nan=False, separators=(',', ':'))
            except (TypeError, ValueError, OSError):
                response = '{}'
            print(response, file=destination, flush=True)
    finally:
        processes.close()
        gpu.close()


if __name__ == '__main__':
    # -I excludes user site packages and the working directory.
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from linux import Linux
    from nvidia import Nvidia
    from processes import Processes

    serve(sys.stdin, sys.stdout, Nvidia(), Linux(), Processes())
