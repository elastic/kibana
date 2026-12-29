#!/usr/bin/env bash

set -euo pipefail

# Generate KIBANA_TESTING_INFERENCE_ENDPOINTS from the LLM Gateway (when needed).
#
# This script is sourced by run_suite.sh after the pre-command hook has
# exported KBN_EVALS_CONFIG_B64 and EVAL_CONNECTOR_ID.
#
# When EVAL_MODEL_GROUPS contains only EIS models (eis/...) and the judge
# connector is also EIS-backed (or unset), LLM Gateway connector generation is
# skipped entirely. This avoids failing eval runs when the LLM Gateway is
# unavailable but the eval doesn't need it at all.

if [[ -z "${KBN_EVALS_CONFIG_B64:-}" ]]; then
  echo "ERROR: KBN_EVALS_CONFIG_B64 is not set. Was setup_job_env.sh sourced?"
  exit 1
fi

KBN_EVALS_CONFIG_JSON="$(printf '%s' "$KBN_EVALS_CONFIG_B64" | base64 -d)"

GATEWAY_BASE_URL="$(jq -r '.llmGateway.baseUrl // empty' <<<"$KBN_EVALS_CONFIG_JSON")"
# The gateway model ids these evals support, comma-separated.
LLM_GATEWAY_MODELS="$(jq -r '(.llmGateway.models // []) | join(",")' <<<"$KBN_EVALS_CONFIG_JSON")"

NEED_LLM_GATEWAY_CONNECTORS="true"

# Check 1: If EVAL_MODEL_GROUPS only contains EIS models, the LLM Gateway is not needed.
if [[ -n "${EVAL_MODEL_GROUPS:-}" ]]; then
  _all_eis="true"
  IFS=',' read -ra _model_groups <<< "$EVAL_MODEL_GROUPS"
  for _mg in "${_model_groups[@]}"; do
    _mg="${_mg## }"; _mg="${_mg%% }"
    if [[ -n "$_mg" ]] && [[ "$_mg" != eis/* ]]; then
      _all_eis="false"
      break
    fi
  done
  if [[ "$_all_eis" == "true" ]]; then
    NEED_LLM_GATEWAY_CONNECTORS="false"
  fi
fi

# Check 2: Fanout child steps set EVAL_PROJECT to a connector id.
# If the project is EIS-backed, this step only needs EIS connectors.
if [[ -n "${EVAL_PROJECT:-}" ]] && [[ "${EVAL_PROJECT}" == eis-* ]]; then
  NEED_LLM_GATEWAY_CONNECTORS="false"
fi

# Override: if the judge connector is LLM Gateway-backed, we always need the LLM Gateway.
if [[ -n "${EVAL_CONNECTOR_ID:-}" ]] && [[ "${EVAL_CONNECTOR_ID}" == llm-gateway-* ]]; then
  NEED_LLM_GATEWAY_CONNECTORS="true"
fi

if [[ "$NEED_LLM_GATEWAY_CONNECTORS" == "true" ]]; then
  echo "--- Generating LLM Gateway connectors"

  if [[ -z "$GATEWAY_BASE_URL" ]]; then
    echo "ERROR: Missing llmGateway.baseUrl in KBN_EVALS_CONFIG_JSON"
    exit 1
  fi

  if [[ -z "$LLM_GATEWAY_MODELS" ]]; then
    echo "ERROR: Missing llmGateway.models in KBN_EVALS_CONFIG_JSON: the gateway model ids these evals support."
    exit 1
  fi

  # The gateway needs a token to list its models. This gets one from the Buildkite identity of the build.
  source .buildkite/scripts/common/llm_gateway_token.sh
  if ! export_llm_gateway_token; then
    echo "ERROR: Could not get an LLM Gateway token, which the gateway needs to list its models."
    exit 1
  fi

  SKIPPED_MODELS_FILE="$(mktemp)"
  KIBANA_TESTING_INFERENCE_ENDPOINTS="$(
    node x-pack/platform/packages/shared/kbn-evals/scripts/ci/generate_llm_gateway_connectors.js \
      --base-url "$GATEWAY_BASE_URL" \
      --allowed-models "$LLM_GATEWAY_MODELS" \
      --skipped-out "$SKIPPED_MODELS_FILE"
  )"
  export KIBANA_TESTING_INFERENCE_ENDPOINTS

  # A requested model that is not supported is left out and the run goes on without it. Show that on
  # the build page too, so a comparison with a missing model is not missed. Every step of the build
  # uses the same context, so the build shows one annotation.
  if [[ -s "$SKIPPED_MODELS_FILE" ]] && command -v buildkite-agent >/dev/null 2>&1; then
    SKIPPED_MODELS_ANNOTATION="$(
      jq -r --arg supported "$LLM_GATEWAY_MODELS" '
        if length == 0 then empty else
          "**LLM Gateway models left out of this run:** " + (map("`" + gsub("[`<>]"; "") + "`") | join(", ")) +
          ". They are not in the supported models (`llmGateway.models`), so the build runs without them. Supported: " +
          ($supported | gsub("[`<>]"; "") | split(",") | map("`" + . + "`") | join(", ")) + "."
        end' "$SKIPPED_MODELS_FILE" || true
    )"
    if [[ -n "$SKIPPED_MODELS_ANNOTATION" ]]; then
      buildkite-agent annotate --context 'kbn-evals-skipped-models' --style 'warning' "$SKIPPED_MODELS_ANNOTATION" || true
    fi
  fi
  rm -f "$SKIPPED_MODELS_FILE"

  if [[ -z "${KIBANA_TESTING_INFERENCE_ENDPOINTS:-}" ]]; then
    echo "ERROR: Failed to generate KIBANA_TESTING_INFERENCE_ENDPOINTS (empty output)."
    exit 1
  fi

  if [[ -n "${EVAL_CONNECTOR_ID:-}" ]] && [[ "${EVAL_CONNECTOR_ID}" == llm-gateway-* ]]; then
    if ! node -e "const b=process.env.KIBANA_TESTING_INFERENCE_ENDPOINTS||'';const s=Buffer.from(b,'base64').toString('utf8');const o=JSON.parse(s);const id=process.env.EVAL_CONNECTOR_ID;process.exit(Object.prototype.hasOwnProperty.call(o,id)?0:1);" ; then
      echo "ERROR: EVAL_CONNECTOR_ID ($EVAL_CONNECTOR_ID) is not present in generated connectors."
      echo "Sample generated connector ids:"
      node -e "const b=process.env.KIBANA_TESTING_INFERENCE_ENDPOINTS||'';const s=Buffer.from(b,'base64').toString('utf8');const o=JSON.parse(s);console.log(Object.keys(o).slice(0,20).join('\\n'));"
      exit 1
    fi
  fi
else
  echo "--- Skipping LLM Gateway connector generation (only EIS models requested)"
  KIBANA_TESTING_INFERENCE_ENDPOINTS="$(printf '{}' | base64)"
  export KIBANA_TESTING_INFERENCE_ENDPOINTS
fi
