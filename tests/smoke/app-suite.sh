#!/usr/bin/env bash
# Runs every gjs app smoke test (inside gut_headless).
# A test file fails when gjs exits non-zero or its stderr shows a critical,
# a JS error, an unhandled promise rejection (which gjs reports as a
# warning), or a widget finalized with children still attached.
set -u
source "$(dirname "$0")/lib.sh"
gut_run_gjs_tests tests/smoke/app
exit $?
