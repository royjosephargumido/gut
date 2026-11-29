#!/usr/bin/env bash
# Headless nested GNOME Shell harness. Source this file, then call gut_headless.
GUT_REPO="${GUT_REPO:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"

gut_headless() {
    local dir rc
    dir="$(mktemp -d /tmp/gut-smoke.XXXXXX)"
    chmod 700 "$dir"
    mkdir -p "$dir/config" "$dir/data" "$dir/state" "$dir/cache" "$dir/home"
    env -i \
        HOME="$dir/home" HISTFILE=/dev/null PATH="$PATH" LANG="${LANG:-C.UTF-8}" SHELL="${SHELL:-/bin/sh}" \
        XDG_RUNTIME_DIR="$dir" XDG_CONFIG_HOME="$dir/config" XDG_DATA_HOME="$dir/data" \
        XDG_STATE_HOME="$dir/state" XDG_CACHE_HOME="$dir/cache" \
        GUT_SMOKE_DIR="$dir" GUT_REPO="$GUT_REPO" \
        GUT_TEST_HOOKS="${GUT_TEST_HOOKS:-}" GUT_ENABLE_EXTENSIONS="${GUT_ENABLE_EXTENSIONS:-}" \
        GUT_INSTALL_EXTENSION="${GUT_INSTALL_EXTENSION:-}" \
        GUT_SMOKE_ONLY="${GUT_SMOKE_ONLY:-}" GUT_SMOKE_MONITORS="${GUT_SMOKE_MONITORS:-}" \
        timeout "${GUT_SMOKE_TIMEOUT:-300}" dbus-run-session -- bash "$GUT_REPO/tests/smoke/inner.sh" "$@"
    rc=$?
    if [ "$rc" -ne 0 ]; then
        echo "gut: smoke failed (rc=$rc); shell log tail:" >&2
        tail -n 40 "$dir/shell.log" >&2 || true
    fi
    if [ -n "${GUT_SMOKE_KEEP:-}" ]; then
        echo "gut: kept $dir" >&2
    else
        rm -rf "$dir"
    fi
    return "$rc"
}

# True when test path "$1" (relative to GUT_REPO, e.g.
# tests/smoke/app/tabs.test.js) is selected by GUT_SMOKE_ONLY (unset = all).
gut_smoke_selected() {
    [ -z "${GUT_SMOKE_ONLY:-}" ] || [[ "$1" == *"$GUT_SMOKE_ONLY"* ]]
}

# True when suite directory "$1" (relative to GUT_REPO) holds at least one
# *.test.js selected by GUT_SMOKE_ONLY. Used by run.sh to skip whole stages.
gut_smoke_dir_selected() {
    local t
    for t in "$GUT_REPO/$1"/*.test.js; do
        [ -f "$t" ] || continue
        gut_smoke_selected "${t#"$GUT_REPO"/}" && return 0
    done
    return 1
}

# Runs every "$1"/*.test.js with gjs (inside gut_headless), honouring
# GUT_SMOKE_ONLY. A test file fails when gjs exits non-zero or its stderr
# shows a critical, a JS error, an unhandled promise rejection (which gjs
# reports as a warning), or a widget finalized with children still attached.
# Returns 1 when any file failed or when no file ran.
gut_run_gjs_tests() {
    local gate='-CRITICAL \*\*|JS ERROR|still has children left|Unhandled promise rejection'
    local failed=0 ran=0 t log rc
    for t in "$1"/*.test.js; do
        if ! gut_smoke_selected "$t"; then
            continue
        fi
        ran=$((ran + 1))
        echo "gut: running $t"
        log="$GUT_SMOKE_DIR/$(basename "$t").stderr"
        # Swap stdout/stderr so only stderr goes through tee (captured and echoed).
        { gjs -m "$t" 2>&1 1>&3 3>&- | tee "$log" >&2 3>&-; rc=${PIPESTATUS[0]}; } 3>&1
        if [ "$rc" -ne 0 ]; then
            echo "gut: FAILED $t (exit $rc)" >&2
            failed=1
        fi
        if grep -E -e "$gate" "$log" >/dev/null; then
            echo "gut: FAILED $t (stderr gate):" >&2
            grep -E -e "$gate" "$log" >&2
            failed=1
        fi
    done
    if [ "$ran" -eq 0 ]; then
        echo "gut: no smoke tests matched GUT_SMOKE_ONLY=${GUT_SMOKE_ONLY:-}" >&2
        return 1
    fi
    return "$failed"
}
