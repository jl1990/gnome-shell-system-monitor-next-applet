#!/bin/bash

set -e

[[ -d ./pulse-panel@local.gnome ]] || {
    echo "Please execute this script from the root of the extension repo"
    exit 1
}
git config --global --add safe.directory /github/workspace
make zip-file
export USERNAME
export PASSWORD
export ZIPBALL=./dist/pulse-panel@local.gnome.zip
python3 /app/upload.py
