#!/usr/bin/env bash
# Regenerates assets/demo.gif for the README. The scene plays in the real gut
# window inside a headless GNOME Shell, so no window opens on your desktop.
set -euo pipefail
source "$(dirname "$0")/../tests/smoke/lib.sh"
frames="$(mktemp -d)"
trap 'rm -rf "$frames"' EXIT
glib-compile-schemas "$GUT_REPO/schemas"
# The harness cleanup can fail on a busy gvfs mount, so judge the run by its frames.
set +e
GUT_SMOKE_KEEP= gut_headless gjs -m "$GUT_REPO/tools/demo.js" "$frames"
set -e
if [ ! -f "$frames/frames.json" ]; then
    echo "gut: the demo recorded no frames" >&2
    exit 1
fi
bun "$GUT_REPO/tools/encode-gif.mjs" "$frames" "$GUT_REPO/assets/demo.gif"
