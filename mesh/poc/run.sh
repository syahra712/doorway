#!/usr/bin/env bash
# Mesh PoC gates, run on the HOST laptop.
#   WORKERS="192.168.1.20:50052,192.168.1.21:50052" mesh/poc/run.sh netcheck|baseline|mesh|failover
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="$ROOT/mesh/vendor/llama-b13004/llama-b13004"
MODEL="${MODEL:-$ROOT/models/gemma-4-E2B-it-Q4_0.gguf}"
WORKERS="${WORKERS:-}"
LOGS="$ROOT/mesh/poc/logs"
mkdir -p "$LOGS"

need_workers() { [ -n "$WORKERS" ] || { echo "Set WORKERS=ip:50052[,ip:50052]"; exit 2; }; }
need_model()   { [ -f "$MODEL" ] || { echo "Model not found: $MODEL"; exit 2; }; }

wait_health() { # port
  for _ in $(seq 1 120); do
    curl -sf "http://127.0.0.1:$1/health" >/dev/null 2>&1 && return 0; sleep 1
  done
  echo "server on :$1 did not become healthy; see $LOGS"; return 1
}

case "${1:-}" in
  netcheck)
    need_workers
    rc=0
    for w in ${WORKERS//,/ }; do
      if nc -z -G 3 "${w%:*}" "${w#*:}" 2>/dev/null; then echo "OK   $w reachable"; else echo "FAIL $w not reachable (worker not running, firewall, or Wi-Fi blocks device-to-device)"; rc=1; fi
    done
    exit $rc ;;

  baseline)
    need_model
    "$BIN/llama-bench" -m "$MODEL" -ngl 99 -p 128 -n 64 -r 3 ;;

  mesh)
    need_workers; need_model
    "$BIN/llama-bench" -m "$MODEL" -ngl 99 -p 128 -n 64 -r 3 --rpc "$WORKERS" ;;

  serve)
    # Host's own copy of the model, reachable only from this Mac.
    need_model
    curl -sf http://127.0.0.1:8081/health >/dev/null 2>&1 && { echo "host server already up on :8081"; exit 0; }
    "$BIN/llama-server" -m "$MODEL" -ngl 99 --host 127.0.0.1 --port 8081 >"$LOGS/host-server.log" 2>&1 &
    wait_health 8081 && echo "host server up on 127.0.0.1:8081" ;;

  burst|failover)
    # Request-level mesh: MESH_BACKENDS="m5=http://127.0.0.1:8081,m4=http://<ip>:8080"
    [ -n "${MESH_BACKENDS:-}" ] || { echo 'Set MESH_BACKENDS="m5=http://127.0.0.1:8081,m4=http://IP:8080"'; exit 2; }
    export MESH_BACKENDS
    if [ "$1" = burst ]; then
      python3 -I "$ROOT/mesh/poc/scheduler.py" burst "${COUNT:-12}"
    else
      echo ">>> About 10 seconds in, stop one laptop's server (Ctrl+C on it); every request should still be answered."
      python3 -I "$ROOT/mesh/poc/scheduler.py" loop "${COUNT:-20}" "${GAP:-2}"
    fi ;;

  *) echo "usage: WORKERS=ip:port[,ip:port] $0 netcheck|baseline|mesh   |   $0 serve   |   MESH_BACKENDS=... $0 burst|failover"; exit 2 ;;
esac
