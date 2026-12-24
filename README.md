# Pulse Panel

An independent GNOME Shell extension based on [System Monitor Next](https://github.com/mgalgs/gnome-shell-system-monitor-next-applet). The fork uses its own extension ID, settings, translations, style classes and CPU history.

## Pulse Panel 1.1

Open the panel for history, per-device performance, top processes and estimated energy. The Advanced preferences control presentation, local history, alerts, activity profiles and portable settings. Docker access is opt-in. The energy estimate covers available CPU and GPU sensors only. Set a local price per kWh to estimate cost.

Advanced metrics use a persistent Python 3 sampler and the NVIDIA driver’s NVML library when available. The optional system service in `support/metrics` is separate from the extension ZIP. Checking for a new release and installing it each require confirmation.

## Installation

From a checkout of the `gpu-panel` branch, run `make install`, sign out and back in, then run `gnome-extensions enable pulse-panel@local.gnome`. The original remains installed independently. Use `make zip-file` for a distributable archive.

For development, install Node 24, GJS, gettext, zip, GLib tools and uv. Run `npm ci`, `npm test` and `make check`.

## Prerequisites

This extension requires GNOME Shell 45 or later. For earlier versions, please see the `pre-45` git branch.

Before installing, ensure you have the necessary system packages (note that if you're installing [via a package manager](#package-manager-installation), you may not need to manually install these packages):

- Ubuntu/Debian:
  ```
  sudo apt install gir1.2-gtop-2.0 gir1.2-nm-1.0 gir1.2-clutter-1.0 gnome-system-monitor
  ```

- Fedora:
  ```
  sudo dnf install libgtop2-devel NetworkManager-libnm-devel gnome-system-monitor
  ```

- Arch Linux:
  ```
  sudo pacman -S libgtop gnome-system-monitor clutter
  ```

- openSUSE (Leap 42.1):
  ```
  sudo zypper install gnome-shell-devel libgtop-devel libgtop-2_0-10 gnome-system-monitor
  ```

- Mageia 64-bit:
  ```
  sudo urpmi lib64gtop-gir2.0 lib64nm-gir1.0 lib64clutter-gir1.0 gnome-system-monitor
  ```
  or
  ```
  sudo dnf install lib64gtop-gir2.0 lib64nm-gir1.0 lib64clutter-gir1.0 gnome-system-monitor
  ```

- NixOS:
  Add to your `configuration.nix`:
  ```nix
  environment.variables = {
      GI_TYPELIB_PATH = "/run/current-system/sw/lib/girepository-1.0";
  };
  environment.systemPackages = with pkgs; [
      libgtop
      gtop
  ];
  ```

The fallback NVIDIA reader uses `nvidia-smi`.

For thermal and fan monitoring, install `lm-sensors` (`lm_sensors` on some distros) for the widest sensor coverage. The Add Monitor dialog picks one source per sensor type: if `lm-sensors` reports any sensor of that type, its list is offered on its own; only when `lm-sensors` reports none for that type does the dialog fall back to reading sysfs directly. So a sensor that `lm-sensors` does not recognize is not offered even if sysfs exposes it, as long as `lm-sensors` reports at least one other sensor of that type. Monitors you already have keep working either way.

## Usage

Open the panel menu for the latest 60 samples per monitor. Samples are held in memory. The horizontal axis counts observations, so the time span varies with the refresh interval. Disk read/write and network download/upload occupy the upper and lower lanes. Expand File systems for storage usage.

The Overview tab in Preferences controls the following options.

- **Minimal** shows values. **Compact** combines values and short graphs. **Detailed** shows wider graphs with values. **Custom** uses the saved per-monitor styles. Switching profiles leaves those settings intact.
- **Adaptive refresh** slows polling after 60 seconds without input. The interval grows fourfold up to 30 seconds. Intervals already longer than that remain unchanged. Activity restores the configured rates.
- **Desktop notifications** are off initially. Enable them to monitor RAM, VRAM, GPU temperature and configured thermal sensors. Two consecutive samples at or above the threshold trigger a notification. A reading at least five percentage points or degrees below the threshold re-arms it. Menu-only sensors with alerts enabled continue sampling while the menu is closed.

Each visible NVIDIA widget maintains one streaming `nvidia-smi` process. Changing its interval restarts the reader. Monitoring can keep a discrete GPU awake. Unsupported counters appear as a dash. Fan speed is the percentage reported by the NVIDIA driver.

See [Custom Metrics](docs/widget-authoring.md#custom-metrics-no-code-changes) for Prometheus support.

## Development

### Measuring resource use

Run `make build` and `python3 -B testing/benchmark.py --seconds 30` on a GNU/Linux workstation with headless GNOME Shell support. The benchmark creates a clean private session for each run, first without the extension and then with a compact preset and GPU 0. No user monitor configuration is imported.

Shell CPU is a percentage of one logical core. The report separates the NVIDIA reader from Shell. Resident memory includes shared pages. Child counts are sampled every 100 ms and can miss short-lived processes. Repeat the test on a quiet machine before interpreting small differences. Test the measurement code with `python3 -B testing/test_benchmark.py`.

### Developing under X11

For X11 sessions, you can easily reload GNOME Shell after making changes:

1. Press `Alt+F2`
2. Type `r` and press Enter

This will restart GNOME Shell, allowing you to see your changes immediately.

### Developing under Wayland

On Gnome Shell 49 and later, you need to install `mutter-devkit` (`mutter-devkit` on
Arch, `mutter-devel` on Fedora).

Wayland currently doesn't have a way to reload GNOME Shell, so you'll need to log out and log back in. This is a bit of a pain, so you can use Wayland's "nested sessions" feature to avoid constant logging out and in:

1. Start a nested session (depending on your Gnome Shell version):
   ```
   dbus-run-session -- gnome-shell --devkit  # Gnome Shell 49+
   dbus-run-session -- gnome-shell --nested --wayland  # pre-Gnome-Shell 49
   ```
2. Start a new terminal *inside* the nested session. Don't panic if the terminal appears outside the nested window - the dbus session address will be configured to point at the nested session.
3. In this new terminal, enable the extension:
   ```
   gnome-extensions enable pulse-panel@local.gnome
   ```

You might also need to enable the extension using the GNOME Extensions app inside your nested session.

To capture debug logs and set a custom screen size for the nested session:

```
G_MESSAGES_DEBUG=all MUTTER_DEBUG_DUMMY_MODE_SPECS=1366x768 dbus-run-session -- gnome-shell --nested --wayland |& tee /tmp/logs.txt
```

### VM-Based Functional Testing

For automated testing across multiple GNOME Shell versions, the project includes a VM test harness that creates isolated Fedora/Ubuntu VMs from cloud images, deploys the extension, and captures screenshots and logs.

**Prerequisites:** `libvirt`, `qemu`, `virt-install`, `passt`, `genisoimage`, `imagemagick`

```bash
# One-time setup (~10 min, cached after)
make vm-create VM=gssmn-fedora42

# Day-to-day workflow
make vm-list                      # Show VMs and their status
make vm-start VM=gssmn-fedora42   # Boot a VM
make vm-test VM=gssmn-fedora42    # Deploy + smoke test
make vm-viewer VM=gssmn-fedora42  # Open interactive graphical session
make vm-ssh VM=gssmn-fedora42     # SSH into the VM
make vm-stop VM=gssmn-fedora42    # Shut down when done

# Push monitor configs for visual testing
./testing/vm/vm-config.sh --vm gssmn-fedora42 --preset all-visible --screenshot
./testing/vm/vm-config.sh --list-presets

# Full matrix test with before/after comparison
make vm-test-all LABEL=master-baseline
make vm-test-all LABEL=my-feature BASELINE=master-baseline
```

VMs are created once and reused across sessions — just start/stop as needed.

See [`testing/vm/README.md`](testing/vm/README.md) for detailed usage, architecture, and available options.

## Translation

To contribute a translation:
1. Fork the repository
2. Add/update your `po/<YOUR_LANG>/system-monitor.po` file
3. Submit a pull request
4. Drink water

## Deployment

To create a ZIP file for upload to GNOME Shell Extensions:

```
make zip-file
```

This process used to be automated by [the uploader Github Action](actions/uploader)
but has since been disabled since it required user credentials to be saved in the
repo secrets. The `gnome-extensions` tool [has recently gained an `upload`
subcommand](https://gjs.guide/extensions/upgrading/gnome-shell-49.html#extension-tools)
(which could be used in place of the upload.py Python script), but it still requires
username and password to be present in the repo secrets, so is likely still not a
good option for a CI-based solution (more research on this is required).

## Authors

- [paradoxxxzero](https://github.com/paradoxxxzero)
- [mgalgs](https://github.com/mgalgs)
- [yuyichao](https://github.com/yuyichao)
- [darkxst](https://github.com/darkxst)
- [And many contributors](https://github.com/mgalgs/gnome-shell-system-monitor-next-applet/contributors)

## License

Copyright (C) 2011-2024 Florian Mounier aka paradoxxxzero and contributors

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU General Public License for more details.

You should have received a copy of the GNU General Public License
along with this program. If not, see <http://www.gnu.org/licenses/>.

## Fork Information

This repository was originally forked from `paradoxxxzero/gnome-shell-system-monitor-applet` for packaging purposes, aiming to maintain a continuously updated release on [extensions.gnome.org](https://extensions.gnome.org/extension/3010/system-monitor-next/). As the upstream repository appears to be unmaintained, this is now a full and proper fork.
