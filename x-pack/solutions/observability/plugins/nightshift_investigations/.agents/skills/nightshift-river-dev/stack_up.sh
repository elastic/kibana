#!/usr/bin/env bash
# Brings up serverless observability Elasticsearch, EIS, Kibana and the Nightshift
# setup in a River sandbox, from the Kibana checkout. Prints one line per step and
# stops at the first failure, after printing the tail of the log that explains it.
# Elasticsearch and Kibana keep running in the background afterwards.
set -uo pipefail
cd "$(git rev-parse --show-toplevel)"

# The Kibana scripts below finish their work and then hang retrying a CI stats
# endpoint with a self-signed certificate, unless stats are off.
export CI_STATS_DISABLED=true
AUTH='elastic_serverless:changeme'
LOG=/tmp/stack
SETUP=x-pack/solutions/observability/plugins/nightshift_investigations/scripts/setup_local_dev.js
mkdir -p "$LOG"

step() { STEP=$1; STEP_START=$SECONDS; }
ok() { printf 'STEP OK   %-26s %4ss\n' "$STEP" $((SECONDS - STEP_START)); }
fail() { # fail [logfile]
  printf 'STEP FAIL %-26s %4ss\n' "$STEP" $((SECONDS - STEP_START))
  [ -n "${1:-}" ] && { echo "--- last lines of $1"; tail -n 40 "$1"; }
  exit 1
}

# wait_for SECONDS COMMAND...: poll until the command succeeds.
wait_for() {
  local end=$((SECONDS + $1)); shift
  until "$@" >/dev/null 2>&1; do
    [ $SECONDS -lt $end ] || return 1
    sleep 3
  done
}

# run_script LOG PATTERN SECONDS MODE COMMAND...: run a setup script that prints a
# line when it is done. MODE kill: stop the script as soon as PATTERN appears, in
# case it lingers afterwards. MODE wait: let it exit; on a timeout still accept
# it if PATTERN was printed. Returns 0 when the script succeeded.
run_script() {
  local log=$1 pattern=$2 secs=$3 mode=$4; shift 4
  "$@" >"$log" 2>&1 &
  local pid=$! end=$((SECONDS + secs))
  while kill -0 "$pid" 2>/dev/null && [ $SECONDS -lt $end ]; do
    [ "$mode" = kill ] && grep -qiE -- "$pattern" "$log" && { sleep 2; break; }
    sleep 2
  done
  if kill -0 "$pid" 2>/dev/null; then
    pkill -P "$pid" 2>/dev/null; kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null
    grep -qiE -- "$pattern" "$log"
    return
  fi
  wait "$pid"
}

step "river proxy"
eval "$(river proxy)" && [ -n "${RIVER_PROXY_URL:-}" ] || fail
ok

# The River services start Elasticsearch and Kibana without EIS, on the same ports.
step "stop default services"
river service stop elasticsearch >/dev/null 2>&1
river service stop kibana >/dev/null 2>&1
ids=$(docker ps -aq 2>/dev/null)
[ -z "$ids" ] || docker rm -f $ids >/dev/null 2>&1
ok

# Serverless nodes run in Docker, where 127.0.0.1 is the container itself, so EIS
# is reached through the host.
step "elasticsearch"
setsid nohup pnpm es serverless --projectType observability --productTier complete \
  -E xpack.inference.elastic.url=http://host.docker.internal:3002 >"$LOG/es.log" 2>&1 &
wait_for 900 curl -sfk -u "$AUTH" https://localhost:9200/_cluster/health || fail "$LOG/es.log"
ok

step "eis"
run_script "$LOG/eis.log" 'successfully set' 240 kill \
  env KIBANA_EIS_CCM_API_KEY=river-eis-relay node scripts/eis.js || fail "$LOG/eis.log"
ok

# Kibana reads the config block only at startup, so write it before starting Kibana.
step "write config"
run_script "$LOG/setup-config.log" 'kibana\.dev\.yml' 300 wait \
  node "$SETUP" --river --skip-connector || fail "$LOG/setup-config.log"
ok

step "kibana"
grpc_proxy=$RIVER_PROXY_URL setsid nohup pnpm start --serverless=oblt --no-base-path \
  --server.publicBaseUrl=http://localhost:5601 \
  --xpack.nightshiftDetection.enabled=true --xpack.security.serviceAccounts.enabled=true >"$LOG/kibana.log" 2>&1 &
wait_for 900 curl -sf -u "$AUTH" http://localhost:5601/api/status || fail "$LOG/kibana.log"
ok

step "connector"
run_script "$LOG/setup-connector.log" 'Nightshift is ready for ORCA investigations' 300 kill \
  node "$SETUP" --river --connector-only || fail "$LOG/setup-connector.log"
ok

step "availability"
available() {
  curl -s -u "$AUTH" -H 'x-elastic-internal-origin: kibana' \
    http://localhost:5601/internal/nightshift/investigations/availability | grep -q '"available":true'
}
wait_for 120 available || fail "$LOG/kibana.log"
ok

echo "STACK READY: Kibana http://localhost:5601, Elasticsearch https://localhost:9200 (basic auth $AUTH), logs in $LOG"
