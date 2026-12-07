#!/usr/bin/env bash
# Double-click in Finder: stops the DOSE app on port 8100, then starts it again with the latest code
# (migrates every company database, rebuilds the web app, refreshes the demo company).
# Progress is also written to restart.log next to this file.
cd "$(dirname "$0")"
exec > >(tee restart.log) 2>&1
echo "== $(date) Stopping whatever is serving port 8100..."
PIDS=$(lsof -nP -iTCP:8100 -sTCP:LISTEN -t 2>/dev/null)
if [ -n "$PIDS" ]; then kill $PIDS; sleep 2; fi
PIDS=$(lsof -nP -iTCP:8100 -sTCP:LISTEN -t 2>/dev/null); [ -n "$PIDS" ] && kill -9 $PIDS
echo "== Starting DOSE (./run-local.sh)..."
./run-local.sh &
RUN=$!
until curl -sf http://localhost:8100/api/health >/dev/null; do
  kill -0 $RUN 2>/dev/null || { echo "== run-local.sh stopped early; see the messages above."; exit 1; }
  sleep 2
done
# One-off settings, from .restart-tasks (one "company add-on on|off" per line), then cleared.
if [ -s .restart-tasks ]; then
  while read -r slug addon state; do
    [ -n "$slug" ] && (cd apps/api && node scripts/set-addon.js "$slug" "$addon" "$state")
  done < .restart-tasks
  : > .restart-tasks
fi
echo "== DOSE is running at http://localhost:8100 (close this window or press Ctrl+C to stop it)"
wait $RUN
