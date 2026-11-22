#!/usr/bin/env bash
# Runs the emulator driver. Exit 3 means the app itself failed (a crash, a wrong verdict, a check
# such as one activity per tap): that is never retried. Any other failure (the script, adb or a
# slow emulator) is retried once, and the first failure stays visible as a warning.
set -u
python3 app/tool/emulator_e2e.py api/test/fixtures/packs emulator-out
rc=$?
if [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ]; then exit "$rc"; fi
echo "::warning::emulator run failed with exit $rc (script or emulator); retrying once"
mv emulator-out emulator-out-first-try 2>/dev/null || true
adb shell am force-stop com.stonfagames.kabinet || true
adb shell pm clear com.stonfagames.kabinet || true
python3 app/tool/emulator_e2e.py api/test/fixtures/packs emulator-out
rc=$?
mkdir -p emulator-out && mv emulator-out-first-try emulator-out/first-try 2>/dev/null || true
exit "$rc"
