#!/bin/sh
# Runs every test at the same time, in under a minute. Shows what failed, if anything.
# The number is how many simulated moves to try for each kind of path (default 40).
cd "$(dirname "$0")/.." || exit 1
command -v node >/dev/null || { echo "Install Node.js to run the tests."; exit 1; }
export TRIALS="${1:-40}" OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
{
  echo "orientation: node tests/test-orientation.js"
  echo "calibration: node tests/test-calibration.js"
  echo "noise: node tests/test-noise.js"
  echo "installer: node flash/test-flasher.js"
  echo "installer in the page: node flash/test-flasher.js xiao-imu-dashboard.html"
  echo "sound: node sound/test-spectrum.js"
  echo "boards: node flash/test-boards.js"
  echo "boards in the page: node flash/test-boards.js xiao-imu-dashboard.html"
  echo "path, special cases: STILL=tests/still-knocked.txt ONLY=extra node path/test-path.js $TRIALS"
  for s in 1 2 3 5; do echo "path, $s s: ONLY=main SECONDS=$s node path/test-path.js $TRIALS"; done
  for i in 0 1 2 3 4; do echo "path, pauses $i: ONLY=pauses PART=$i node path/test-path.js $TRIALS"; done
  for i in 0 1 2 3 4 5; do echo "path, smooth $i: ONLY=glide PART=$i node path/test-path.js $TRIALS"; done
} | tr '\n' '\0' | xargs -0 -P 6 -n 1 sh -c '
  name=${0%%: *} log=$(mktemp "$OUT/log.XXXXXX")
  if sh -c "${0#*: }" >"$log" 2>&1; then echo "ok      $name ($(grep -c PASS "$log") checks)"
  else echo "FAILED  $name"; grep -v PASS "$log" | tail -15; touch "$OUT/failed"; fi'
[ ! -e "$OUT/failed" ] && echo "Everything passed."
