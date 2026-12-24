#!/bin/sh
set -eu
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
cat > "$dir/nvidia-smi" <<'STUB'
#!/bin/sh
echo "$$ $*" >> "$LOG"
case "$2" in
    2)
        case "$*" in
            *--loop-ms=*)
                echo '32768, 2048, 92, 40, 80, 30'
                echo '32768, 2100, 80, 44, 75, 35'
                exec sleep 15 ;;
            *) echo '32768, 2048, 92' ;;
        esac ;;
    4) exec sleep 15 ;;
    *) exit 1 ;;
esac
STUB
chmod +x "$dir/nvidia-smi"
export LOG="$dir/log"
cat > "$dir/gpu_usage.sh" <<'STUB'
test "$1" = 3 && test "$2" = --fallback || exit 1
printf '4096\n128\n5\n'
STUB
PATH="$dir:$PATH" timeout 8 gjs -m testing/gpu-probe.js "$dir"
test "$(grep -c -- '-i 2 .*--loop-ms=1000' "$LOG")" -eq 2
test "$(grep -c -- '-i 2 .*--loop-ms=4000' "$LOG")" -eq 1
test "$(grep -c -- '-i 3 ' "$LOG")" -eq 1
grep -q -- 'temperature.gpu,power.draw,fan.speed' "$LOG"
while read -r pid args; do
    if kill -0 "$pid" 2>/dev/null; then
        echo "Child process still running: $args" >&2
        exit 1
    fi
done < "$LOG"
legacy=$(PATH="$dir:$PATH" sh pulse-panel@*/gpu_usage.sh 2)
test "$legacy" = "$(printf '32768\n2048\n92')"
