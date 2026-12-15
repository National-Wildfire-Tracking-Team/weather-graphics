#!/usr/bin/env bash
# Runs every e2e suite against a running static server (default http://localhost:8765/index.html).
set -u
cd "$(dirname "$0")"
rc=0
for t in editor editor2 map radar-aws mapexport mapsharp export templates app alerts alerttext outlooks regional models modelruns modelloop modelvalue modelplayer gif animate todayrisks socialformats burnscars evaczones streaming obs obswarn hazards gauges tabs incidents incidentpages; do
  echo "=== $t ==="
  node "$t.test.mjs" || rc=1
done
exit $rc
