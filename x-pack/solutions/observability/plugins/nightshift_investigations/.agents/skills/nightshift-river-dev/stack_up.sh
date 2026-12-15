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
# Node scripts, not `pnpm es`/`pnpm start`: a branch that pins another pnpm than the one baked into the image makes the
# pnpm shim download and verify that version, which fails in this sandbox.
setsid nohup node scripts/es serverless --projectType observability --productTier complete \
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

# River's proxy relays sandbox-api only at the host its control plane is configured for (sandbox_api_address in
# elastic/river's infra/terraform/prod.tfvars), and refuses a CONNECT to any other with a 403: the investigation
# then fails within seconds with `14 UNAVAILABLE`, and this script still reports ready. Pass that host to Kibana
# on the command line, so pull request branches that default to an older host work too, whatever the config block
# says. When River moves the relay, change these two defaults (or set the variables) and nothing else.
SANDBOX_API_HOST=${SANDBOX_API_HOST:-sandbox-api.zt.qa.elastic.cloud}
SANDBOX_API_PORT=${SANDBOX_API_PORT:-443}

# Kibana's analytics test plugin keeps every server-side telemetry event, so a check can read them back. It moved,
# so look in both places; an old branch has neither.
EBT_PLUGIN=
for dir in src/platform/test_plugins/analytics/analytics_ftr_helpers src/platform/test/analytics/plugins/analytics_ftr_helpers; do
  [ -f "$dir/kibana.jsonc" ] && { EBT_PLUGIN="$PWD/$dir"; break; }
done

step "kibana"
grpc_proxy=$RIVER_PROXY_URL setsid nohup node scripts/kibana --dev --serverless=oblt --no-base-path \
  ${EBT_PLUGIN:+--plugin-path="$EBT_PLUGIN"} \
  --server.publicBaseUrl=http://localhost:5601 \
  --xpack.sandbox.host="$SANDBOX_API_HOST" --xpack.sandbox.port="$SANDBOX_API_PORT" \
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

# Helpers for the checks: read telemetry events and drive the Slack stub of the Relay dev container.
cat >/tmp/ebt-events <<'EOF'
#!/usr/bin/env bash
# ebt-events EVENT_TYPE...: the telemetry events of these types Kibana emitted so far, as JSON. Waits up to 20 s
# for more. Types are dashed, e.g. nightshift-investigation-started, nightshift-investigation-ended.
[ $# -gt 0 ] || { echo "usage: ebt-events EVENT_TYPE..." >&2; exit 2; }
# The route rejects a single value (the query parser makes it a string, not an array), so repeat a lone type.
q=""; for t in "$@"; do q+="&eventTypes=$t"; done
[ $# -gt 1 ] || q+="&eventTypes=$1"
curl -sS -u elastic_serverless:changeme -H 'kbn-xsrf: true' -H 'x-elastic-internal-origin: kibana' \
  "http://localhost:5601/internal/analytics_ftr_helpers/events?takeNumberOfEvents=${N:-50}&withTimeoutMs=${WAIT_MS:-20000}$q"
EOF
cat >/tmp/slack-stub <<'EOF'
#!/usr/bin/env bash
# slack-stub post TEXT | messages | calls: act as a Slack user in #general of the stub workspace, and read what
# the Relay posted (messages) and which Slack API calls it made (calls). `post` prints the thread timestamp.
case "${1:-}" in
  post) shift; curl -s -XPOST localhost:3100/_stub/events -H 'content-type: application/json' \
          -d "$(python3 -c 'import json,sys; print(json.dumps({"channel":"C0GENERAL","mention":True,"text":" ".join(sys.argv[1:])}))' "$@")" ;;
  messages) curl -s localhost:3100/_stub/messages ;;
  calls) curl -s localhost:3100/_stub/calls ;;
  *) echo "usage: slack-stub post TEXT | messages | calls" >&2; exit 2 ;;
esac
EOF
chmod +x /tmp/ebt-events /tmp/slack-stub

telemetry=no
if [ -n "$EBT_PLUGIN" ]; then
  curl -sf -XPOST -u "$AUTH" -H 'kbn-xsrf: true' -H 'x-elastic-internal-origin: kibana' \
    'http://localhost:5601/internal/analytics_ftr_helpers/opt_in?consent=true' >/dev/null && telemetry=yes
fi
slack=no
curl -sf localhost:3100/_stub/messages >/dev/null 2>&1 && slack=yes

echo "CAPABILITIES: telemetry=$telemetry (/tmp/ebt-events) slack-stub=$slack (/tmp/slack-stub)"
echo "STACK READY: Kibana http://localhost:5601, Elasticsearch https://localhost:9200 (basic auth $AUTH), logs in $LOG"
