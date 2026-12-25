#!/bin/sh
set -eu
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
cat > "$dir/sensors" <<'STUB'
#!/bin/sh
echo "$*" >> "$LOG"
echo '{"mock-isa-0000":{"Core":{"temp1_input":52},"Fan":{"fan1_input":1000},"Absent":{"fan2_input":null}}}'
STUB
chmod +x "$dir/sensors"
export LOG="$dir/log"
PATH="$dir:$PATH" gjs -m testing/sensors.js
test "$(wc -l < "$LOG")" -eq 2
grep -qx -- "-jA mock-isa-0000" "$LOG"
