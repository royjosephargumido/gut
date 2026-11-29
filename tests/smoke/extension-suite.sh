#!/usr/bin/env bash
# Inside gut_headless: wait for the extension, then run each extension test.
# Tests are gated like app-suite.sh; afterwards the Shell log (which also holds
# the stderr of the app the extension launched) must show no JS error or
# critical from gut.
set -u
source "$(dirname "$0")/lib.sh"
uuid="gut@royjosephargumido.github.io"
for _ in $(seq 1 100); do
    gnome-extensions info "$uuid" 2>/dev/null | grep -q 'State: ACTIVE' && break
    timeout 0.2 tail -f /dev/null
done
if ! gnome-extensions info "$uuid" | grep -q 'State: ACTIVE'; then
    echo "gut: extension did not become ACTIVE" >&2
    gnome-extensions info "$uuid" >&2
    exit 1
fi

failed=0
gut_run_gjs_tests tests/smoke/extension || failed=1

# A block is a JS ERROR / -CRITICAL ** line plus the stack-frame lines after
# it; print the blocks that mention gut (its UUID or a 'gut: ' message).
gut_lines="$(awk -v uuid="$uuid" '
    function flush() {
        if (block != "" && (index(block, uuid) || index(block, "gut: ")))
            printf "%s", block;
        block = "";
    }
    /JS ERROR|-CRITICAL \*\*/ { flush(); block = $0 "\n"; next }
    block != "" && (/^[^ ]*@.*:[0-9]+(:[0-9]+)?$/ || /^#[0-9]+ /) { block = block $0 "\n"; next }
    { flush() }
    END { flush() }
' "$GUT_SMOKE_DIR/shell.log")"
if [ -n "$gut_lines" ]; then
    echo "gut: FAILED shell log gate:" >&2
    printf '%s\n' "$gut_lines" >&2
    failed=1
fi
exit "$failed"
