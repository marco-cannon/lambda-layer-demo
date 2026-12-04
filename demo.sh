#!/usr/bin/env bash
# Usage: ./demo.sh [up|zips|hello|report|patched|nolayer|settings|store|wrapped|opt|merged|all|down]
set -euo pipefail
cd "$(dirname "$0")"

pretty() { if command -v jq >/dev/null; then jq .; else cat; echo; fi; }
invoke() {
  local payload="${2:-}"; [ -n "$payload" ] || payload='{}'
  echo "▶ POST localhost:$1  payload: $payload"
  curl -s -XPOST "http://localhost:$1/2015-03-31/functions/function/invocations" -d "$payload" | pretty
  echo
}

case "${1:-all}" in
  up)      docker compose up -d --build ;;
  zips)    docker build -q --target zips --output dist . >/dev/null
           echo "Layer zips (what you'd upload with 'aws lambda publish-layer-version'):"
           ls -lh dist; echo; for z in dist/*.zip; do echo "── $z"; unzip -l "$z" | sed -n '4,12p'; echo; done
           echo "Function code size (no node_modules):"; du -sh functions/* ;;
  hello)   invoke 9001 '{"name":"team"}' ;;
  report)  invoke 9002 ;;
  patched) invoke 9003 '{"name":"team"}' ;;
  nolayer) invoke 9004 '{"name":"team"}' ;;
  settings) invoke 9005 ;;
  wrapped) invoke 9006 '{"name":"team"}'; echo "Compare with hello (UTC):"; invoke 9001 '{"name":"team"}'
           echo "Wrapper log lines:"; docker compose logs hello-wrapped 2>&1 | grep '\[wrapper\]' | tail -2 ;;
  store)   echo "config-store calls so far:"; curl -s localhost:9010/stats | pretty ;;
  opt)     echo "/opt inside hello-patched:"; docker compose exec hello-patched ls -l /opt /opt/nodejs/node_modules /opt/nodejs/node_modules/common-utils ;;
  merged)  rm -rf merged-opt && mkdir -p merged-opt
           for svc in hello report hello-patched hello-no-layer; do
             docker compose cp "$svc:/opt" "merged-opt/$svc" >/dev/null
             echo "merged-opt/$svc  <- /opt from the $svc container"
           done ;;
  all)     "$0" hello; "$0" report; "$0" patched; "$0" nolayer ;;
  down)    docker compose down ;;
  *)       echo "usage: $0 [up|zips|hello|report|patched|nolayer|settings|store|opt|merged|all|down]"; exit 1 ;;
esac
