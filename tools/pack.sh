#!/usr/bin/env bash
# Build the release zip in dist/, for attaching to a GitHub release.
# The zip holds what `gnome-extensions pack . --extra-source=src
# --extra-source=data` would, built with plain zip so it also runs on a CI
# runner without GNOME Shell. It is checked against the extensions.gnome.org
# review rules, so the same zip can be uploaded there.
# It carries the schema source but no gschemas.compiled: both
# `gnome-extensions install` and an extensions.gnome.org install compile
# the schema in the extension folder.
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
version="$(sed -n 's/.*"version-name": *"\([^"]*\)".*/\1/p' "$repo/metadata.json")"
out="$repo/dist/gut-${version}.shell-extension.zip"

glib-compile-schemas --strict --dry-run "$repo/schemas"

stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/schemas"
cp "$repo/metadata.json" "$repo/extension.js" "$repo/prefs.js" "$stage/"
cp "$repo"/schemas/*.gschema.xml "$stage/schemas/"
cp -r "$repo/src" "$repo/data" "$stage/"

mkdir -p "$repo/dist"
rm -f "$out"
(cd "$stage" && zip -qr -X "$out" .)

# extensions.gnome.org checks: the files a review expects, and nothing
# a review rejects.
listing="$(unzip -Z1 "$out")"
status=0
for required in metadata.json extension.js prefs.js schemas/org.gnome.shell.extensions.gut.gschema.xml src/app/main.js; do
    if ! grep -qx "$required" <<<"$listing"; then
        echo "gut: pack check: $required is missing" >&2
        status=1
    fi
done
if grep -E '(^|/)(gschemas\.compiled|package\.json|node_modules/|tests?/|tools/|\.git)' <<<"$listing" >&2; then
    echo "gut: pack check: the files above do not belong in the zip" >&2
    status=1
fi
if [ "$status" -ne 0 ]; then
    rm -f "$out"
    exit 1
fi

echo "gut: packed $out"
