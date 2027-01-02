#!/usr/bin/env bash
# Requires xpack.agenticInvestigations.enabled and xpack.agentBuilder.enabled.
# Concurrent impact attaches can exhaust retries, return 409, and omit an entity.
INDEX=.kibana-investigation-impact
IMPACT_PATH=/internal/investigations/impact
CONVERSATIONS=()

attach_body() {
  printf '{"conversationId":"%s","entities":[{"id":"%s","name":"%s"}]}\n' "$1" "$2" "$2"
}

new_conversation() {
  CONVERSATION_ID=$(kbn_expect 200 POST /api/agent_builder/conversations "{\"title\":\"$RUN_ID\"}" |
    jq -er '.id // .conversation_id') || die 'Could not create a conversation.'
  CONVERSATIONS+=("$CONVERSATION_ID")
}

setup() {
  new_conversation
  kbn_expect 200 POST "$IMPACT_PATH" "$(attach_body "$CONVERSATION_ID" warmup)" 1 >/dev/null ||
    die 'Could not attach impact. Check that xpack.agenticInvestigations.enabled is true.'
}

round_init() { new_conversation; }

fire() { request POST "$IMPACT_PATH" "$(attach_body "$CONVERSATION_ID" "host-$2")" 1; }

check() {
  settle "$INDEX" || return 2
  local entities count
  entities=$(kbn_expect 200 GET "$IMPACT_PATH?conversationId=$CONVERSATION_ID" '' 1 |
    jq -ce '[.entities[].id] | unique') || return 2
  count=$(jq -e 'length' <<<"$entities") || return 2
  printf 'Conversation %s stored entities: %s\n' "$CONVERSATION_ID" "$entities"
  if [[ $count == "$PARALLEL" && $(count_status 200) == "$PARALLEL" ]]; then
    printf '%s\n' 'RESULT: OK'
  else
    printf 'RESULT: FAIL (stored %s/%s entities)\n' "$count" "$PARALLEL"
  fi
}

cleanup() {
  local conversation
  for conversation in "${CONVERSATIONS[@]}"; do
    kbn_expect '2[0-9]{2}|404' DELETE "/api/agent_builder/conversations/$conversation" >/dev/null ||
      return 2
  done
}
