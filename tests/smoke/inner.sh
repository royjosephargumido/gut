#!/usr/bin/env bash
# Runs inside dbus-run-session: start a headless Shell, wait for it, run "$@".
set -u
cd "$GUT_REPO"
if [ -n "${GUT_INSTALL_EXTENSION:-}" ]; then
    bash tools/install.sh --dest "$XDG_DATA_HOME/gnome-shell/extensions" >/dev/null || exit 91
    cp -r tests/smoke/extension/fixtures/dummy@gut.test "$XDG_DATA_HOME/gnome-shell/extensions/" || exit 91
fi

if [ -n "${GUT_ENABLE_EXTENSIONS:-}" ]; then
    gsettings set org.gnome.shell disable-user-extensions false
    gsettings set org.gnome.shell enabled-extensions "$GUT_ENABLE_EXTENSIONS"
fi

# GUT_SMOKE_MONITORS lists one WIDTHxHEIGHT per virtual monitor; the first is primary.
monitors=()
for size in ${GUT_SMOKE_MONITORS:-1280x800}; do
    monitors+=(--virtual-monitor "$size")
done
gnome-shell --headless --wayland --no-x11 "${monitors[@]}" --wayland-display gut-0 \
    >"$GUT_SMOKE_DIR/shell.log" 2>&1 &
shell_pid=$!

ready=0
for _ in $(seq 1 150); do
    if gdbus call --session -d org.gnome.Shell -o /org/gnome/Shell \
        -m org.freedesktop.DBus.Peer.Ping >/dev/null 2>&1; then
        ready=1
        break
    fi
    timeout 0.2 tail -f /dev/null
done
if [ "$ready" -ne 1 ]; then
    echo "gut: headless shell did not start" >&2
    kill "$shell_pid" 2>/dev/null
    exit 90
fi

export WAYLAND_DISPLAY=gut-0 GDK_BACKEND=wayland
"$@"
rc=$?
kill "$shell_pid" 2>/dev/null
wait "$shell_pid" 2>/dev/null
exit "$rc"
