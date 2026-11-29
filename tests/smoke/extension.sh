#!/usr/bin/env bash
# Runs the extension end-to-end suites in a headless Shell with gut installed.
set -uo pipefail
source "$(dirname "$0")/lib.sh"
export GUT_TEST_HOOKS=1
# monitors.test.js stacks the second monitor above the primary; the others use the primary only.
export GUT_SMOKE_MONITORS="1280x800 1280x720"
export GUT_INSTALL_EXTENSION=1
export GUT_ENABLE_EXTENSIONS="['gut@royjosephargumido.github.io', 'dummy@gut.test']"
gut_headless bash tests/smoke/extension-suite.sh
