#!/bin/sh
set -eu
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
cat > "$dir/nvidia-smi" <<'STUB'
#!/bin/sh
echo "$*" >> "$LOG"
test "$2" = 2 || exit 1
echo '32768, 2048, 92'
STUB
chmod +x "$dir/nvidia-smi"
export LOG="$dir/log"
cat > "$dir/gpu_usage.sh" <<'STUB'
test "$1" = 3 && test "$2" = --fallback || exit 1
printf '4096\n128\n5\n'
STUB
PATH="$dir:$PATH" gjs -m testing/gpu-probe.js "$dir"
test "$(wc -l < "$LOG")" -eq 2
grep -q -- '-i 2 --query-gpu=memory.total,memory.used,utilization.gpu' "$LOG"
# A shell still running the original extension expects one field per line.
legacy=$(PATH="$dir:$PATH" sh system-monitor-next@*/gpu_usage.sh 2)
test "$legacy" = "$(printf '32768\n2048\n92')"
test "$(wc -l < "$LOG")" -eq 3
