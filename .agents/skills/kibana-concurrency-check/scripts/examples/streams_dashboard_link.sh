#!/usr/bin/env bash
# Two wired streams link the same dashboard and one link is lost despite two 200s.
# Run on a disposable stack. Setup enables wired Streams and uses logs.otel and logs.ecs.
# Use --parallel 2 so each request links a different stream.
INDEX=.kibana_streams_attachments
DASHBOARDS=()

new_dashboard() {
  local title=$1
  DASHBOARD=$(kbn_expect 201 POST /api/dashboards "{\"title\":\"$title\"}" | jq -er '.id') ||
    die 'Could not create a dashboard.'
  DASHBOARDS+=("$DASHBOARD")
}

setup() {
  [[ $PARALLEL == 2 ]] || die 'The Streams example requires --parallel 2.'
  kbn_expect 200 POST /api/streams/_enable >/dev/null
  new_dashboard "$RUN_ID-warmup"
  kbn_expect 200 PUT "/api/streams/logs.otel/attachments/dashboard/$DASHBOARD" '{}' >/dev/null
}

round_init() { new_dashboard "$RUN_ID-$1"; }

fire() {
  local stream=logs.otel
  if [[ $2 == 2 ]]; then stream=logs.ecs; fi
  request PUT "/api/streams/$stream/attachments/dashboard/$DASHBOARD" '{}'
}

check() {
  settle "$INDEX" || return 2
  local otel ecs
  otel=$(kbn_expect 200 GET /api/streams/logs.otel/attachments |
    jq -e --arg id "$DASHBOARD" '[.attachments[] | select(.id == $id)] | length') || return 2
  ecs=$(kbn_expect 200 GET /api/streams/logs.ecs/attachments |
    jq -e --arg id "$DASHBOARD" '[.attachments[] | select(.id == $id)] | length') || return 2
  printf 'Dashboard %s links: logs.otel=%s logs.ecs=%s\n' "$DASHBOARD" "$otel" "$ecs"
  if [[ $otel == 1 && $ecs == 1 && $(count_status 200) == 2 ]]; then
    printf '%s\n' 'RESULT: OK'
  else
    printf '%s\n' 'RESULT: FAIL (expected two successful links)'
  fi
}

cleanup() {
  local dashboard
  for dashboard in "${DASHBOARDS[@]}"; do
    kbn_expect '200|404' DELETE "/api/streams/logs.otel/attachments/dashboard/$dashboard" >/dev/null ||
      return 2
    kbn_expect '200|404' DELETE "/api/streams/logs.ecs/attachments/dashboard/$dashboard" >/dev/null ||
      return 2
    kbn_expect '2[0-9]{2}|404' DELETE "/api/dashboards/$dashboard" >/dev/null || return 2
  done
}
