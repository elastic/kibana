#!/usr/bin/env bash

set -euo pipefail

DEFAULT_CONFIG="x-pack/platform/packages/shared/kbn-evals/scripts/vault/config.json"
CONFIG_PATH="${1:-$DEFAULT_CONFIG}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

BASE_URL=""
TOKEN="${LLM_GATEWAY_TOKEN:-}"
MODELS=""

if [[ -f "$CONFIG_PATH" ]]; then
  CONFIG_JSON="$(cat "$CONFIG_PATH")"
  BASE_URL="$(jq -r '.llmGateway.baseUrl // empty' <<<"$CONFIG_JSON")"
  MODELS="$(jq -r '(.llmGateway.models // []) | join(",")' <<<"$CONFIG_JSON")"
fi

# The gateway lists more models than the connectors can run, so only the supported ones are used.
if [[ -z "$MODELS" ]]; then
  echo "Missing llmGateway.models in $CONFIG_PATH: the gateway model ids these evals support."
  echo "(see x-pack/platform/packages/shared/kbn-evals/scripts/vault/config.example.json)"
  exit 1
fi

if [[ -z "$BASE_URL" ]]; then
  echo "Missing llmGateway.baseUrl in $CONFIG_PATH"
  echo "(see x-pack/platform/packages/shared/kbn-evals/scripts/vault/config.example.json)"
  exit 1
fi

if [[ -z "$TOKEN" ]]; then
  TOKEN="$("$SCRIPT_DIR/els_token.sh")"
fi

echo "Generating KIBANA_TESTING_INFERENCE_ENDPOINTS from the LLM Gateway..."
KIBANA_TESTING_INFERENCE_ENDPOINTS="$(
  LLM_GATEWAY_TOKEN="$TOKEN" EVAL_MODEL_GROUPS= node x-pack/platform/packages/shared/kbn-evals/scripts/ci/generate_llm_gateway_connectors.js \
    --base-url "$BASE_URL" \
    --allowed-models "$MODELS"
)"

if [[ -z "${KIBANA_TESTING_INFERENCE_ENDPOINTS:-}" ]]; then
  echo "Failed to generate KIBANA_TESTING_INFERENCE_ENDPOINTS (empty output)."
  exit 1
fi

echo ""
echo "# Paste/run these in your shell:"
echo "export LLM_GATEWAY_TOKEN=\"$TOKEN\""
echo "export KIBANA_TESTING_INFERENCE_ENDPOINTS=\"$KIBANA_TESTING_INFERENCE_ENDPOINTS\""
echo ""
echo "# A token from els expires in about an hour and is stored in the generated endpoints, so a longer"
echo "# run fails with 401. Run this script again (or: els auth login --env prod) to get a fresh one."
echo ""
echo "# Then run a suite:"
echo "# EVAL_CONNECTOR_ID=<one-of-the-generated-connector-ids> node scripts/evals run --suite agent-builder"
