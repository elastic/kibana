#!/usr/bin/env bash
# Agent Builder must be enabled (xpack.agentBuilder.enabled, true by default).
# Concurrent creates share one logical id but can store several Elasticsearch documents.
INDEX=.chat-agents
AGENT_IDS=()

agent_body() {
  printf '{"id":"%s","name":"%s %s","description":"Concurrency check","configuration":{"tools":[]}}\n' "$1" "$1" "$2"
}

setup() {
  local warmup="$RUN_ID-warmup"
  AGENT_IDS+=("$warmup")
  kbn_expect '2[0-9]{2}' POST /api/agent_builder/agents "$(agent_body "$warmup" warmup)" >/dev/null
}

round_init() {
  AGENT_ID="$RUN_ID-$1"
  AGENT_IDS+=("$AGENT_ID")
}

fire() { request POST /api/agent_builder/agents "$(agent_body "$AGENT_ID" "$2")"; }

check() {
  settle "$INDEX" || return 2
  local count conflicts
  count=$(kbn_expect 200 GET /api/agent_builder/agents |
    jq -e --arg id "$AGENT_ID" '[.results[] | select(.id == $id)] | length') || return 2
  conflicts=$(grep -Ec -- ' -> (400|409) .*already exists' "$ROUND_OUT" || true)
  printf 'Stored agents with id %s: %s\n' "$AGENT_ID" "$count"
  if [[ $count == 1 && $(count_status '2[0-9]{2}') == 1 && $conflicts == "$((PARALLEL-1))" ]]; then
    printf '%s\n' 'RESULT: OK'
  else
    printf '%s\n' 'RESULT: FAIL (expected one successful create and one stored agent)'
  fi
}

cleanup() {
  local id attempt response
  for id in "${AGENT_IDS[@]}"; do
    for (( attempt=0; attempt<=PARALLEL; attempt++ )); do
      response=$(kbn DELETE "/api/agent_builder/agents/$id") || return 2
      case "$(kbn_status "$response")" in
        404) break ;;
        2??) ;;
        *) printf 'Delete agent %s -> %s\n' "$id" "$response" >&2; return 2 ;;
      esac
    done
  done
}
