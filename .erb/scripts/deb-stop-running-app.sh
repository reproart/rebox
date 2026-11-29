#!/bin/sh
# deb preinst/prerm: stop a running Rebox before its files are replaced or removed.
# Electron reads app.asar lazily by offsets from the header it loaded at startup; a process
# that survives an upgrade reads the new archive with stale offsets and renders garbage
# (e.g. raw PNG bytes) instead of the UI. Closing the window may also leave the app running
# in the background (tray), so the user can't easily tell it's still alive.
APP_PATTERN='^/opt/Rebox/rebox( |$)'

running() {
  pgrep -f "$APP_PATTERN" >/dev/null 2>&1
}

if command -v pgrep >/dev/null 2>&1 && running; then
  echo "Stopping running Rebox..."
  pkill -TERM -f "$APP_PATTERN" 2>/dev/null || true
  i=0
  while [ "$i" -lt 20 ] && running; do
    sleep 0.25
    i=$((i + 1))
  done
  if running; then
    pkill -KILL -f "$APP_PATTERN" 2>/dev/null || true
  fi
fi

exit 0
