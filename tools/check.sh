#!/usr/bin/env bash
# Syntax-check every JS file and strictly validate the GSettings schema.
set -uo pipefail
cd "$(dirname "$0")/.."

status=0
mapfile -d '' files < <(find extension.js prefs.js src tests tools -name '*.js' -print0 2>/dev/null)
for f in "${files[@]}"; do
    node --check "$f" || status=1
done
echo "gut: checked ${#files[@]} JS files"

glib-compile-schemas --strict --dry-run schemas/ || status=1
exit "$status"
