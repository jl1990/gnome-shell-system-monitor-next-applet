#!/bin/sh
##################################################################################
#    This file is part of System Monitor Gnome extension.
#    System Monitor Gnome extension is free software: you can redistribute it and/or modify
#    it under the terms of the GNU General Public License as published by
#    the Free Software Foundation, either version 3 of the License, or
#    (at your option) any later version.
#    System Monitor Gnome extension is distributed in the hope that it will be useful,
#    but WITHOUT ANY WARRANTY; without even the implied warranty of
#    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
#    GNU General Public License for more details.
#    You should have received a copy of the GNU General Public License
#    along with System Monitor.  If not, see <http://www.gnu.org/licenses/>.
#    Copyright 2017 Fran Glais, David King, indigohedgehog@github.
##################################################################################

##################################
#                                #
#   Check for GPU memory usage   #
#                                #
##################################

checkcommand()
{
	command -v "$1" > /dev/null 2>&1
}

GPU_INDEX=${1:-0}

# Existing Shell sessions may still invoke the three-line script directly.
if [ "${2:-}" != --fallback ] && reading=$(nvidia-smi -i "$GPU_INDEX" \
	--query-gpu=memory.total,memory.used,utilization.gpu --format=csv,noheader,nounits 2>/dev/null); then
	IFS=', ' read -r total used load <<EOF
$reading
EOF
	printf '%s\n' "$total" "$used" "$load"
	exit 0
fi

if lsmod | grep amdgpu > /dev/null; then
	# DRM card numbers don't always start at 0 (the GPU can be card1 with
	# no card0, e.g. alongside an integrated GPU), so map the index to the
	# Nth card that exposes amdgpu's vram counters.
	card=""
	i=0
	for d in /sys/class/drm/card[0-9] /sys/class/drm/card[0-9][0-9]; do
		[ -e "$d/device/mem_info_vram_total" ] || continue
		if [ "$i" -eq "$GPU_INDEX" ]; then
			card=${d##*/}
			break
		fi
		i=$((i + 1))
	done
	[ -n "$card" ] || card="card$GPU_INDEX"

	read -r total < "/sys/class/drm/$card/device/mem_info_vram_total" || exit 1
	echo $((total / 1024 / 1024))

	read -r used < "/sys/class/drm/$card/device/mem_info_vram_used" || exit 1
	echo $((used / 1024 / 1024))

	cat "/sys/class/drm/$card/device/gpu_busy_percent" 2>/dev/null || echo N/A

elif checkcommand glxinfo; then
	info=$(glxinfo) || exit 1
	TOTALVRAM=$(printf '%s\n' "$info" | grep -A2 -i GL_NVX_gpu_memory_info | grep -E -i 'dedicated')
	TOTALVRAM=${TOTALVRAM##*:[[:blank:]]}
	TOTALVRAM=${TOTALVRAM%%[[:blank:]]MB*}
	AVAILVRAM=$(printf '%s\n' "$info" | grep -A4 -i GL_NVX_gpu_memory_info | grep -E -i 'available dedicated')
	AVAILVRAM=${AVAILVRAM##*:[[:blank:]]}
	AVAILVRAM=${AVAILVRAM%%[[:blank:]]MB*}
	FREEVRAM=$((TOTALVRAM - AVAILVRAM))
	echo "$TOTALVRAM"
	echo "$FREEVRAM"

fi
