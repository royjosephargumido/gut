#!/usr/bin/env bash
# Entry point for `npm run smoke`.
# With GUT_SMOKE_ONLY set, a stage whose directory has no matching test file is
# skipped; the run fails only when no stage matched. (Each suite still fails on
# its own when run directly with a filter that matches none of its tests.)
# Both stages run even when the app stage fails, so a failure in one stage
# never hides the other stage's result.
set -uo pipefail
source "$(dirname "$0")/lib.sh"

glib-compile-schemas "$GUT_REPO/schemas" || exit 1
app_result=skipped
ext_result=skipped
stages=0
failed=0
if gut_smoke_dir_selected tests/smoke/app; then
    if gut_headless bash tests/smoke/app-suite.sh; then app_result=passed; else app_result=failed; failed=1; fi
    stages=$((stages + 1))
else
    echo "gut: skipping app stage (no test matches GUT_SMOKE_ONLY=${GUT_SMOKE_ONLY:-})"
fi
if [ -f "$GUT_REPO/tests/smoke/extension.sh" ]; then
    if gut_smoke_dir_selected tests/smoke/extension; then
        if bash "$GUT_REPO/tests/smoke/extension.sh"; then ext_result=passed; else ext_result=failed; failed=1; fi
        stages=$((stages + 1))
    else
        echo "gut: skipping extension stage (no test matches GUT_SMOKE_ONLY=${GUT_SMOKE_ONLY:-})"
    fi
fi
echo "gut: app stage: $app_result"
echo "gut: extension stage: $ext_result"
if [ "$stages" -eq 0 ]; then
    echo "gut: no smoke tests matched GUT_SMOKE_ONLY=${GUT_SMOKE_ONLY:-}" >&2
    exit 1
fi
if [ "$failed" -ne 0 ]; then
    echo "gut: smoke failed" >&2
    exit 1
fi
echo "gut: smoke passed"
