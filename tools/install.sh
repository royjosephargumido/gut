#!/usr/bin/env bash
# Install gut as a user GNOME Shell extension.
set -euo pipefail

UUID="gut@royjosephargumido.github.io"
repo="$(cd "$(dirname "$0")/.." && pwd)"
default_root="$HOME/.local/share/gnome-shell/extensions"
dest_root="$default_root"
if [ "${1:-}" = "--dest" ]; then
    dest_root="${2:?--dest needs a directory}"
fi
dest="$dest_root/$UUID"

glib-compile-schemas "$repo/schemas"
rm -rf "$dest"
mkdir -p "$dest"
cp -r "$repo/metadata.json" "$repo/extension.js" "$repo/schemas" "$repo/src" "$repo/data" "$dest/"
if [ -f "$repo/prefs.js" ]; then
    cp "$repo/prefs.js" "$dest/"
fi

commit="$(git -C "$repo" rev-parse --short HEAD 2>/dev/null || true)"
if [ -n "$commit" ]; then
    if [ -n "$(git -C "$repo" status --porcelain 2>/dev/null || true)" ]; then
        commit="$commit-dirty"
    fi
    printf '{"commit":"%s"}\n' "$commit" > "$dest/build-info.json"
fi

echo "gut: installed to $dest"
if [ "$dest_root" = "$default_root" ]; then
    echo "gut: log out and back in, then run: gnome-extensions enable $UUID"
fi
