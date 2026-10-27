#!/usr/bin/env bash
set -euo pipefail
mkdir -p test-results/native
node --import tsx scripts/e2e-server.mts > test-results/native/fixture.log 2>&1 &
fixture=$!
(cd mobile && NODE_ENV=development exec node ../node_modules/expo/bin/cli start --localhost --port 8081) > test-results/native/metro.log 2>&1 &
metro=$!
cleanup() {
  result=$?
  trap - EXIT
  if [ "$result" -ne 0 ]; then
    if ! timeout 15s adb logcat -d -t 1000 > test-results/native/logcat.txt 2>&1; then
      echo "Could not capture emulator logs." >&2
    fi
    if ! timeout 15s adb exec-out screencap -p > test-results/native/failure.png; then
      echo "Could not capture emulator screenshot." >&2
    fi
  fi
  for helper in "$fixture" "$metro"; do
    if kill -0 "$helper" 2>/dev/null; then
      if ! kill "$helper"; then echo "Could not stop native test helper $helper." >&2; fi
    fi
  done
  exit "$result"
}
trap cleanup EXIT
for port in 3101 8081; do
  ready=false
  for attempt in {1..90}; do
    if [ "$port" = 3101 ]; then
      endpoint="http://127.0.0.1:3101/health"
    else
      endpoint="http://localhost:8081/status"
    fi
    if curl --fail --silent --max-time 5 "$endpoint" >/dev/null; then ready=true; break; fi
    sleep 2
  done
  if [ "$ready" != true ]; then echo "Native test service $port failed to become ready."; exit 1; fi
done
adb reverse tcp:8081 tcp:8081
adb install test-results/native/apk/app-debug.apk
maestro test -e SCREENSHOT_DIR="$PWD/test-results/native" mobile/.maestro/online.yaml
kill "$fixture"
wait "$fixture"
maestro test -e SCREENSHOT_DIR="$PWD/test-results/native" mobile/.maestro/offline.yaml
