#!/usr/bin/env bash
# Agent Builder must be enabled (xpack.agentBuilder.enabled, true by default).
# First use of a fresh space can return 404 after creating its default agent.
# Use --parallel 5. Each round creates a space and cleanup deletes it.
INDEX=.chat-agents
SPACES=()

setup() { kbn_expect 200 GET /api/agent_builder/agents >/dev/null; }

round_init() {
  ROUND_SPACE="$RUN_ID-$1"
  kbn_expect 200 POST /api/spaces/space "{\"id\":\"$ROUND_SPACE\",\"name\":\"$ROUND_SPACE\"}" '' >/dev/null
  SPACES+=("$ROUND_SPACE")
}

fire() { request GET "/s/$ROUND_SPACE/api/agent_builder/agents"; }

check() {
  local document_id="${ROUND_SPACE}_elastic-ai-agent" evidence successes
  evidence=$(es_get "$INDEX" "$document_id" |
    jq -rc 'if has("found") then .found else .error end') || return 2
  printf 'Realtime GET %s found: %s\n' "$document_id" "$evidence"
  case "$evidence" in true|false) ;; *) return 2 ;; esac
  successes=$(count_status 200)
  if [[ $evidence == true && $successes == "$PARALLEL" ]]; then
    printf '%s\n' 'RESULT: OK'
  else
    printf 'RESULT: FAIL (found=%s, %s/%s requests succeeded)\n' "$evidence" "$successes" "$PARALLEL"
  fi
}

cleanup() {
  local space
  for space in "${SPACES[@]}"; do
    kbn_expect '2[0-9]{2}|404' DELETE "/api/spaces/space/$space" '' '' >/dev/null || return 2
  done
}
