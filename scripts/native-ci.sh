#!/usr/bin/env bash
set -euo pipefail
mkdir -p test-results/native
node --import tsx scripts/e2e-server.mts > test-results/native/fixture.log 2>&1 &
fixture=$!
(cd mobile && NODE_ENV=development exec node ../node_modules/expo/bin/cli start --localhost --port 8081) > test-results/native/metro.log 2>&1 &
metro=$!
trap 'kill "$fixture" "$metro" 2>/dev/null || true' EXIT
for port in 3101 8081; do
  ready=false
  for attempt in {1..90}; do
    if curl --fail --silent "http://127.0.0.1:$port/$([ "$port" = 3101 ] && echo health || echo status)" >/dev/null; then ready=true; break; fi
    sleep 2
  done
  if [ "$ready" != true ]; then echo "Native test service $port failed to become ready."; exit 1; fi
done
adb reverse tcp:8081 tcp:8081
adb install mobile/android/app/build/outputs/apk/debug/app-debug.apk
maestro test -e SCREENSHOT_DIR="$PWD/test-results/native" mobile/.maestro/online.yaml
kill "$fixture"
wait "$fixture"
maestro test -e SCREENSHOT_DIR="$PWD/test-results/native" mobile/.maestro/offline.yaml
