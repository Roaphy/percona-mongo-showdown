#!/usr/bin/env bash
# Parallel mongosh workers: read-only and read/write, same shape as the other
# two engines' tests. Each worker runs one connection, so 8 workers = 8 clients.
# Usage: WORKERS=8 DURATION=45 ./bench/run-bench.sh
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
WORKERS=${WORKERS:-8}
DURATION=${DURATION:-45}
OUT=${OUT:-/tmp/mongo-bench-results}
mkdir -p "$OUT"

run_mode() {
  local mode=$1
  local tmp
  tmp=$(mktemp -d)
  for w in $(seq 1 "$WORKERS"); do
    MODE=$mode DURATION=$DURATION WORKER=$w \
      mongosh --quiet -u admin -p admin --authenticationDatabase admin \
        "$HERE/worker.js" > "$tmp/$w.out" 2>&1 &
  done
  wait
  local ops=0 secs=0
  for w in $(seq 1 "$WORKERS"); do
    local line
    line=$(tail -1 "$tmp/$w.out")
    ops=$((ops + $(echo "$line" | awk '{print $1}')))
    secs=$(echo "$line" | awk '{print $2}')
  done
  rm -rf "$tmp"
  awk -v m="$mode" -v o="$ops" -v s="$secs" -v w="$WORKERS" \
    'BEGIN { printf "%s: %d ops in %.1f s with %d workers = %.0f ops/s\n", m, o, s, w, o/s }'
}

{
  echo "workers=$WORKERS duration=${DURATION}s"
  run_mode read
  run_mode write
} 2>&1 | tee "$OUT/summary.txt"
