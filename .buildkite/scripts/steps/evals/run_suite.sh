#!/usr/bin/env bash

set -euo pipefail

# NOTE: Keep this Buildkite *step* script mostly bash + orchestration.
# - If you need non-trivial logic (parsing/transforming JSON, label/model selection, connector merging, etc),
#   put it in a standalone script under `x-pack/platform/packages/shared/kbn-evals/scripts/ci/`
#   and call it from here (see `get_fanout_matrix.js`, `merge_ai_connectors.js`, `generate_eis_connectors.js`).
# - Avoid inline `node - <<'NODE'` heredocs in this file; ops/reviewers will ask to extract them anyway.

EVAL_SUITE_ID="${EVAL_SUITE_ID:-}"
if [[ -z "$EVAL_SUITE_ID" ]]; then
  echo "EVAL_SUITE_ID is required"
  exit 1
fi

# Optional boot disk override (GB) for the fanout agents. Unset means the image default.
EVAL_AGENT_DISK_SIZE_GB="${EVAL_AGENT_DISK_SIZE_GB:-}"

# Tag inference traffic with `X-Elastic-Product-Use-Case` (forwarded from inference connector telemetry).
# The value should be the platform-level `pluginId` use-case identifier.
# `@kbn/evals` defaults this to `kbn_evals`, but you can override via KBN_EVALS_TELEMETRY_PLUGIN_ID.

# Set a base build run ID from the Buildkite build. This is used as a seed for
# generating deterministic per-task experiment IDs (not as the experiment_id itself)
# and feeds metadata.execution_id, the key the Experiments listing groups by
# (see buildExecutionId in @kbn/evals for how the suite and model are combined).
if [[ -z "${TEST_RUN_ID:-}" ]] && [[ -n "${BUILDKITE_BUILD_ID:-}" ]]; then
  export TEST_RUN_ID="bk-${BUILDKITE_BUILD_ID}"
fi

# A Buildkite retry reuses the build-scoped TEST_RUN_ID (set above or inherited from the
# fanout), so a retried pin-enabled step would export its scores under the same execution
# ID as the failed attempt's partial export and pin the union of both attempts. Salting
# the seed per job gives every attempt its own execution: the pin and the comparisons
# read the full execution ID back from this job's metadata, so nothing needs the unsalted
# form. Only the executing per-connector step salts (EVAL_PROJECT), and only once.
if [[ "${EVAL_PIN_BASELINE:-}" == "1" && -n "${EVAL_PROJECT:-}" && -n "${TEST_RUN_ID:-}" &&
  -n "${BUILDKITE_JOB_ID:-}" && "${TEST_RUN_ID}" != *"-job-"* ]]; then
  export TEST_RUN_ID="${TEST_RUN_ID}-job-${BUILDKITE_JOB_ID}"
fi

# Bootstrap workspace deps + download build artifacts (same setup as FTR/Scout CI steps)
source .buildkite/scripts/steps/functional/common.sh

EVAL_SUITE_INFO="$(
  node x-pack/platform/packages/shared/kbn-evals/scripts/ci/get_suite_info.js "$EVAL_SUITE_ID" || true
)"
EVAL_SUITE_NAME="$(printf '%s' "${EVAL_SUITE_INFO}" | jq -r '.name // empty' 2>/dev/null || true)"
# Suites comparing against a pinned baseline don't get the fresh-baseline refresh flow:
# unblocking it would post an ungated branch comparison over the pinned verdict.
EVAL_SUITE_PINNED_BASELINE="$(printf '%s' "${EVAL_SUITE_INFO}" | jq -r '.pinnedBaseline // false' 2>/dev/null || echo false)"
EVAL_SUITE_SLACK_CHANNEL="$(printf '%s' "${EVAL_SUITE_INFO}" | jq -r '.slackChannel // empty' 2>/dev/null || true)"
# Per-suite step timeout for suites that legitimately need longer than the 120m default.
EVAL_SUITE_STEP_TIMEOUT="$(printf '%s' "${EVAL_SUITE_INFO}" | jq -r '.stepTimeoutInMinutes // empty' 2>/dev/null || true)"
# A one-shard step runs a fraction of the suite, so a suite can give it a shorter budget than a
# step that runs every spec (a grep run, or a suite without shards).
EVAL_SUITE_SHARD_STEP_TIMEOUT="$(printf '%s' "${EVAL_SUITE_INFO}" | jq -r '.shardStepTimeoutInMinutes // empty' 2>/dev/null || true)"
# Per-suite fanout concurrency for suites with more shards than the default 4 lets run at once.
EVAL_SUITE_FANOUT_CONCURRENCY="$(printf '%s' "${EVAL_SUITE_INFO}" | jq -r '.fanoutConcurrency // empty' 2>/dev/null || true)"
# The suite's Scout arch/domain, for steps (e.g. the weekly pipeline) that don't pass them. The
# suite's domain only applies to its own arch, so an EVAL_SCOUT_ARCH override falls back to the
# run_suite.sh default domain for that arch instead of e.g. `stateful/observability_complete`.
_suite_scout_arch="$(printf '%s' "${EVAL_SUITE_INFO}" | jq -r '.scoutArch // "stateful"' 2>/dev/null || echo stateful)"
EVAL_SCOUT_ARCH="${EVAL_SCOUT_ARCH:-$(printf '%s' "${EVAL_SUITE_INFO}" | jq -r '.scoutArch // empty' 2>/dev/null || true)}"
if [[ -z "${EVAL_SCOUT_DOMAIN:-}" && "${EVAL_SCOUT_ARCH:-stateful}" == "$_suite_scout_arch" ]]; then
  EVAL_SCOUT_DOMAIN="$(printf '%s' "${EVAL_SUITE_INFO}" | jq -r '.scoutDomain // empty' 2>/dev/null || true)"
fi
unset _suite_scout_arch
# Resolve the Scout serverConfigSet: explicit override, else the suite's own (the on-demand pipeline
# doesn't forward it, and the default evals_tracing stack disables suite plugins), else evals_tracing.
source .buildkite/scripts/steps/evals/resolve_server_config_set.sh
EVAL_SERVER_CONFIG_SET="$(resolve_server_config_set "${EVAL_SUITE_INFO}")"

cleanup() {
  if [[ -n "${SCOUT_PID:-}" ]]; then
    kill "$SCOUT_PID" 2>/dev/null || true
  fi
  if [[ -n "${FANOUT_PIPELINE_FILE:-}" ]]; then
    rm -f "$FANOUT_PIPELINE_FILE" 2>/dev/null || true
  fi
}

record_suite_failure() {
  local exit_status="$1"
  if [[ "$exit_status" -eq 0 ]]; then
    return 0
  fi
  if [[ "${KBN_EVALS:-}" != "1" ]]; then
    return 0
  fi
  if [[ -z "${EVAL_SUITE_ID:-}" || -z "${EVAL_PROJECT:-}" ]]; then
    return 0
  fi
  if ! command -v buildkite-agent >/dev/null 2>&1; then
    return 0
  fi

  local suite_key_safe
  suite_key_safe="$(printf '%s' "$EVAL_SUITE_ID" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9_-]+/-/g; s/-+/-/g; s/^-|-$//g')"
  local project_key_safe
  project_key_safe="$(printf '%s' "$EVAL_PROJECT" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9_-]+/-/g; s/-+/-/g; s/^-|-$//g')"

  # Use one key per failing project to avoid non-atomic read/modify/write races when fanout steps fail concurrently.
  local failure_key="kbn-evals:suite-failures:${suite_key_safe}:${project_key_safe}"
  buildkite-agent meta-data set "$failure_key" "${EVAL_PROJECT}" >/dev/null 2>&1 || true

  # Shards of one model run as separate steps but share EVAL_PROJECT, and each records a
  # different excerpt, so the log needs a key per shard or the last step to fail wins.
  local failure_log_key="kbn-evals:suite-failure-log:${suite_key_safe}:${project_key_safe}"
  if [[ -n "${EVAL_SHARD_ID:-}" ]]; then
    local shard_key_safe
    shard_key_safe="$(printf '%s' "$EVAL_SHARD_ID" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9_-]+/-/g; s/-+/-/g; s/^-|-$//g')"
    failure_log_key="${failure_log_key}:${shard_key_safe}"
  fi

  if [[ -n "${KBN_EVALS_RUN_LOG:-}" && -f "${KBN_EVALS_RUN_LOG}" ]]; then
    local excerpt
    excerpt="$(
      tail -c 4000 "${KBN_EVALS_RUN_LOG}" | sed -E 's/\x1b\[[0-9;]*[a-zA-Z]//g' || true
    )"
    if [[ -n "${excerpt}" ]]; then
      buildkite-agent meta-data set "$failure_log_key" "${excerpt}" >/dev/null 2>&1 || true
    fi
  fi
}

# The token-usage data stream lives on the step's throwaway ES, so copy it into a build artifact
# before Scout is stopped. Suites that never enable token usage tracking write nothing, so an empty
# export uploads nothing. Best effort: it must never change the step's exit status, and it prints
# only counts and model ids, never the ES URL or credentials. It runs inside the EXIT trap, so the
# whole export and upload share a time budget (TOKEN_USAGE_EXPORT_BUDGET_SECONDS) and every ES call
# has its own timeout: a stuck ES must not hold the step open until Buildkite kills it.

# Runs es_curl with a timeout of $1 seconds and splits the response into TU_BODY and TU_STATUS
# (000 when curl itself failed).
token_usage_es() {
  local resp max_time="$1"
  shift
  resp="$(es_curl -sS --max-time "$max_time" -w '\n%{http_code}' "$@" 2>/dev/null)" || resp=""
  TU_STATUS="${resp##*$'\n'}"
  TU_BODY="${resp%$'\n'*}"
  if [[ ! "$TU_STATUS" =~ ^[0-9]{3}$ ]]; then
    TU_STATUS=000
    TU_BODY=""
  fi
}

export_token_usage() {
  [[ -f .scout/servers/local.json ]] || return 0
  command -v buildkite-agent >/dev/null 2>&1 || return 0
  local es_url out_dir out_file scroll_id='' next_scroll_id hits pages=0 truncated=0 incomplete=0 first=1 max_pages=500 name_part artifact_name=''
  # The scan (paging and the scroll cleanup) and the upload have separate budgets: pages already
  # collected must still be uploaded when the scan runs out of time, otherwise a slow ES turns a
  # partial export into no artifact at all.
  local deadline=$((SECONDS + ${TOKEN_USAGE_EXPORT_BUDGET_SECONDS:-180})) remaining call_timeout upload_deadline
  upload_deadline=$((deadline + ${TOKEN_USAGE_UPLOAD_BUDGET_SECONDS:-30}))
  es_url="$(jq -r '.hosts.elasticsearch // empty' .scout/servers/local.json | sed -E 's:/*$::; s:^([a-z]+\://)[^/@]*@:\1:')"
  [[ -n "$es_url" ]] || return 0
  out_dir="target/token_usage"
  mkdir -p "$out_dir"
  # Suite, model and shard in the name: shards and suites upload from separate steps, and a bare
  # EVAL_PROJECT would collide across them.
  for name_part in "$EVAL_SUITE_ID" "${EVAL_PROJECT:-all}" "${EVAL_SHARD_ID:-}"; do
    [[ -n "$name_part" ]] || continue
    artifact_name+="_$(printf '%s' "$name_part" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9_-]+/-/g; s/-+/-/g; s/^-|-$//g')"
  done
  out_file="$out_dir/token_usage${artifact_name}.ndjson"
  : >"$out_file"
  # Documents are written with the default 1s refresh interval, so the last ones of a run may not be
  # searchable yet. A refresh of a missing index returns 404, which the search below handles.
  token_usage_es 20 -X POST "$es_url/.kibana-inference-token-usage/_refresh?expand_wildcards=all"
  token_usage_es 20 "$es_url/.kibana-inference-token-usage/_search?scroll=2m&size=2000&expand_wildcards=all" \
    -H 'Content-Type: application/json' -d '{"sort":["_doc"]}'
  while true; do
    # Kept as the last valid scroll id, so a failing page still lets the context be cleared.
    next_scroll_id="$(printf '%s' "$TU_BODY" | jq -r '._scroll_id // empty' 2>/dev/null)" || next_scroll_id=""
    [[ -z "$next_scroll_id" ]] || scroll_id="$next_scroll_id"
    # A failed or partly failed page must not look like "no more documents": the artifact would be a
    # silent partial export. A 404 on the first search means the index was never created, i.e. the
    # suite wrote nothing.
    if [[ "$TU_STATUS" != 200 ]] ||
      ! printf '%s' "$TU_BODY" | jq -e '(.error // null) == null and ((._shards.failed // 0) == 0)' >/dev/null 2>&1; then
      if (( first )) && [[ "$TU_STATUS" == 404 ]]; then
        break
      fi
      incomplete=1
      echo "--- Token usage export failed (HTTP $TU_STATUS) after $pages page(s); the artifact is incomplete"
      break
    fi
    first=0
    hits="$(printf '%s' "$TU_BODY" | jq -c '.hits.hits[]?._source' 2>/dev/null)" || hits=""
    [[ -n "$hits" ]] || break
    if (( pages >= max_pages )); then
      truncated=1
      break
    fi
    printf '%s\n' "$hits" >>"$out_file"
    pages=$((pages + 1))
    [[ -n "$scroll_id" ]] || break
    remaining=$((deadline - SECONDS))
    if (( remaining <= 0 )); then
      incomplete=1
      echo "--- Token usage export hit its time budget after $pages page(s); the artifact is incomplete"
      break
    fi
    call_timeout=$(( remaining < 20 ? remaining : 20 ))
    token_usage_es "$call_timeout" "$es_url/_search/scroll" -H 'Content-Type: application/json' \
      -d "{\"scroll\":\"2m\",\"scroll_id\":\"$scroll_id\"}"
  done
  if (( truncated )); then
    echo "--- Token usage export truncated at $max_pages pages; the artifact is incomplete"
  fi
  if [[ -n "$scroll_id" ]]; then
    # Counted against the budget like every other call; with none left the context just expires
    # (the 2m scroll keep-alive) on the throwaway ES.
    remaining=$((deadline - SECONDS))
    if (( remaining > 0 )); then
      token_usage_es $(( remaining < 10 ? remaining : 10 )) -X DELETE "$es_url/_search/scroll" \
        -H 'Content-Type: application/json' -d "{\"scroll_id\":\"$scroll_id\"}"
    fi
  fi
  if [[ ! -s "$out_file" ]]; then
    echo "--- Token usage docs: 0 (nothing to upload)"
    rm -f "$out_file"
    return 0
  fi
  echo "--- Token usage docs: $(wc -l <"$out_file") (by model)$( (( incomplete || truncated )) && echo ' - INCOMPLETE' )"
  jq -r '.model.model_id // "unknown"' "$out_file" | sort | uniq -c || true
  remaining=$((upload_deadline - SECONDS))
  if (( remaining <= 0 )); then
    echo "--- Token usage export hit its time budget before the upload; the artifact was not uploaded"
    return 0
  fi
  if command -v timeout >/dev/null 2>&1; then
    timeout "$remaining" buildkite-agent artifact upload "$out_file" || echo "--- Token usage upload failed or timed out"
  else
    buildkite-agent artifact upload "$out_file" || true
  fi
}

on_exit() {
  local exit_status=$?
  trap - EXIT
  # The pre-run snapshot is only a baseline; ES fills `.es` while the suite runs, so these are the
  # numbers that show a watermark breach. Skipped in the parent fanout step, which never starts ES.
  # Diagnostics must never abort the trap under `set -e`, or the steps below are skipped and the
  # failure goes unrecorded for triage.
  if [[ -d .es ]]; then
    echo "--- Disk usage after the run"
    df -h . || true
    du -sh .es 2>/dev/null || true
  fi
  record_suite_failure "$exit_status"
  # Last before cleanup, which stops the ES it reads from: on a timeout or cancel the trap only gets
  # a short grace period before SIGKILL, and the triage data above must already be written.
  export_token_usage || true
  cleanup
  exit "$exit_status"
}

trap on_exit EXIT

# A run that names no models uses the suite's defaultModelGroups. Resolve them once here so connector
# generation and the fanout matrix see the same explicit list. Fanout child steps inherit it.
if [[ -z "${EVAL_MODEL_GROUPS:-}" && -z "${EVAL_PROJECT:-}" ]]; then
  EVAL_MODEL_GROUPS="$(printf '%s' "${EVAL_SUITE_INFO}" | jq -r '(.defaultModelGroups // []) | join(",")' 2>/dev/null || true)"
  export EVAL_MODEL_GROUPS
fi
# `EVAL_MODEL_GROUPS=all` asks for every model. The connector generators read that as a model name,
# so they get an empty list (every model) and the fanout matrix gets `all` back afterwards.
EVAL_MODEL_GROUPS_ALL=""
if [[ "${EVAL_MODEL_GROUPS:-}" == "all" ]]; then
  EVAL_MODEL_GROUPS_ALL="true"
  EVAL_MODEL_GROUPS=""
fi

# Generate LLM Gateway connectors (or skip when only EIS models are requested).
# This must run after bootstrap so Node is available for the generator script.
source .buildkite/scripts/steps/evals/setup_connectors.sh
if [[ "${EVAL_MODEL_GROUPS_ALL}" == "true" ]]; then
  EVAL_MODEL_GROUPS="all"
fi

# Fan out into one Buildkite step per connector project when requested.
# This is the only practical way to run all connector projects within the 1h job timeout.
EVAL_FANOUT="${EVAL_FANOUT:-}"
EVAL_PROJECT="${EVAL_PROJECT:-}"
EVAL_FANOUT_CONCURRENCY="${EVAL_FANOUT_CONCURRENCY:-${EVAL_SUITE_FANOUT_CONCURRENCY:-4}}"

# Optional: extend eval connectors with EIS models (Elastic Inference Service).
# This is intentionally done here (post-bootstrap) so Node scripts can import repo packages if needed.
if [[ "${FTR_EIS_CCM:-}" =~ ^(1|true)$ ]]; then
  NEED_EIS_CONNECTORS="false"
  if [[ "${EVAL_INCLUDE_EIS_MODELS:-}" =~ ^(1|true)$ ]]; then
    NEED_EIS_CONNECTORS="true"
  fi
  if [[ "${EVAL_MODEL_GROUPS:-}" == *"eis/"* ]]; then
    NEED_EIS_CONNECTORS="true"
  fi
  # Fanout child steps only need EIS connectors when running an EIS project.
  if [[ -n "${EVAL_PROJECT:-}" ]] && [[ "${EVAL_PROJECT}" == eis-* ]]; then
    NEED_EIS_CONNECTORS="true"
  fi
  # If the judge connector is EIS-backed, we still need EIS connectors even when running an LLM Gateway project.
  if [[ -n "${EVAL_CONNECTOR_ID:-}" ]] && [[ "${EVAL_CONNECTOR_ID}" == eis-* ]]; then
    NEED_EIS_CONNECTORS="true"
  fi

  if [[ "${NEED_EIS_CONNECTORS}" == "true" ]]; then
    if [[ -z "${KIBANA_EIS_CCM_API_KEY:-}" ]]; then
      echo "FTR_EIS_CCM was set but KIBANA_EIS_CCM_API_KEY is missing"
      exit 1
    fi

    echo "--- Discovering EIS models for eval connectors"
    node scripts/discover_eis_models.js

    echo "--- Generating EIS connectors"
    EIS_CONNECTORS_B64="$(
      node x-pack/platform/packages/shared/kbn-evals/scripts/ci/generate_eis_connectors.js
    )"

    export EIS_CONNECTORS_B64

    echo "--- Merging LLM Gateway + EIS connectors"
    export KIBANA_TESTING_INFERENCE_ENDPOINTS="$(
      node x-pack/platform/packages/shared/kbn-evals/scripts/ci/merge_ai_connectors.js
    )"
  fi
fi

if [[ "${EVAL_FANOUT:-}" == "1" ]] && [[ -z "${EVAL_PROJECT:-}" ]]; then
  if ! command -v buildkite-agent >/dev/null 2>&1; then
    echo "EVAL_FANOUT=1 requires buildkite-agent; falling back to running all projects in-process"
  else
    # One JSON object per line: { connectorId, shardId, specFiles, judge? }. Read below with `jq`.
    # Weekly runs apply specModelGroups[] so a connector only gets the specs in a shard that asked for it.
    FANOUT_MATRIX="$(
      EVAL_SUITE_INFO="${EVAL_SUITE_INFO}" \
        node x-pack/platform/packages/shared/kbn-evals/scripts/ci/get_fanout_matrix.js
    )"

    if [[ -z "${FANOUT_MATRIX:-}" ]]; then
      echo "No connectors found in KIBANA_TESTING_INFERENCE_ENDPOINTS; falling back to evaluation connector only"
      if [[ -n "${EVAL_CONNECTOR_ID:-}" ]]; then
        export EVAL_PROJECT="${EVAL_CONNECTOR_ID}"
      fi
    else
      echo "--- Uploading eval connector fanout steps"

      # Buildkite YAML fragment (steps only) uploaded dynamically.
      # NOTE: we re-invoke this script with EVAL_FANOUT=0 and EVAL_PROJECT=<connector-id>
      # to avoid recursive fanout.
      group_key_safe="$(printf '%s' "$EVAL_SUITE_ID" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9_-]+/-/g; s/-+/-/g; s/^-|-$//g')"

      # NOTE: Avoid building YAML via command substitution, because it strips trailing newlines.
      # That can accidentally concatenate lines (producing invalid YAML) when appending blocks.
      FANOUT_PIPELINE_FILE="$(mktemp -t kbn-evals-fanout.XXXXXX.yml)"
      cat >"$FANOUT_PIPELINE_FILE" <<EOF
steps:
  - group: "LLM Evals: ${EVAL_SUITE_ID}"
    key: "kbn-evals-${group_key_safe}-fanout"
    steps:
EOF

      fanout_preemptible=true
      if [[ "$(printf '%s' "${EVAL_PREEMPTIBLE:-1}" | tr '[:upper:]' '[:lower:]')" =~ ^(0|false|no)$ ]]; then
        fanout_preemptible=false
      fi

      # Each matrix row is a JSON object { connectorId, shardId, specFiles }; specFiles lists the spec
      # files that step runs (empty for a whole-suite step). A moved or renamed spec would otherwise
      # just stop running with the step still green, so check every referenced file here, before any
      # stack is booted, and fail fast.
      suite_root="$(dirname "$(printf '%s' "${EVAL_SUITE_INFO}" | jq -r '.configPath // ""')")"
      if [[ -n "${suite_root}" && "${suite_root}" != "." ]]; then
        missing_spec_files=()
        while IFS= read -r row; do
          [[ -z "$row" ]] && continue
          row_spec_files="$(jq -r '.specFiles | join(" ")' <<<"$row")"
          [[ -z "$row_spec_files" ]] && continue
          read -r -a row_spec_file_list <<<"$row_spec_files"
          for spec_file in ${row_spec_file_list[@]+"${row_spec_file_list[@]}"}; do
            if [[ ! -f "${suite_root}/${spec_file}" ]]; then
              missing_spec_files+=("${spec_file}")
            fi
          done
        done <<<"$FANOUT_MATRIX"
        if ((${#missing_spec_files[@]} > 0)); then
          echo "Spec files missing from ${suite_root}/:" >&2
          printf '  %s\n' "${missing_spec_files[@]}" | sort -u >&2
          echo "Update the suite's shards/specModelGroups in .buildkite/pipelines/evals/evals.suites.json." >&2
          exit 1
        fi
      fi

      # Explicit env override wins, then the suite's own budget, then the 120m default that lets
      # most suite/model combinations through without per-suite special-casing.
      timeout_in_minutes="${EVAL_STEP_TIMEOUT_IN_MINUTES:-${EVAL_SUITE_STEP_TIMEOUT:-120}}"

      # The reason is free-form prose going into a double-quoted YAML scalar that
      # buildkite-agent interpolates on upload: escape backslashes, quotes and `$`
      # (as `$$`), and flatten newlines, or the upload fails or substitutes env vars.
      eval_pin_baseline_reason_yaml="$(printf '%s' "${EVAL_PIN_BASELINE_REASON:-}" | tr '\r\n' '  ' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/\$/$$/g')"

      fanout_step_keys=()
      fanout_connector_ids=()
      # Each matrix row is one step, a JSON object { connectorId, shardId, specFiles }. shardId is ""
      # for an unsharded whole-suite step; specFiles is the (possibly empty) space-joined spec list.
      while IFS= read -r row; do
        [[ -z "$row" ]] && continue
        connector_id="$(jq -r '.connectorId' <<<"$row")"
        shard_id="$(jq -r '.shardId' <<<"$row")"
        shard_spec_file_args="$(jq -r '.specFiles | join(" ")' <<<"$row")"
        [[ -z "$connector_id" ]] && continue
        key_safe="$(printf '%s' "$connector_id" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9_-]+/-/g; s/-+/-/g; s/^-|-$//g')"
        fanout_connector_ids+=("$connector_id")

        step_key="kbn-evals-${group_key_safe}-${key_safe}"
        step_label="LLM Evals: ${EVAL_SUITE_ID} / ${connector_id}"
        if [[ -n "$shard_id" ]]; then
          shard_key_safe="$(printf '%s' "$shard_id" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9_-]+/-/g; s/-+/-/g; s/^-|-$//g')"
          step_key="${step_key}-${shard_key_safe}"
          step_label="${step_label} [${shard_id}]"
        fi
        fanout_step_keys+=("$step_key")

        # A shard's `judge` in evals.suites.json pins its evaluation connector. The agent model
        # stays EVAL_PROJECT, and shards without one keep the suite-wide judge.
        row_judge="$(jq -r '.judge // ""' <<<"$row")"
        step_judge_connector="${row_judge:-${EVAL_CONNECTOR_ID:-}}"

        # A shard in one of the suite's `concurrencyGroups` shares that group's limit, across builds,
        # instead of the suite-wide one, so heavy shards can be capped without holding back the rest.
        step_timeout_in_minutes="${timeout_in_minutes}"
        if [[ -n "$shard_id" && -z "${EVAL_STEP_TIMEOUT_IN_MINUTES:-}" && -n "${EVAL_SUITE_SHARD_STEP_TIMEOUT:-}" ]]; then
          step_timeout_in_minutes="${EVAL_SUITE_SHARD_STEP_TIMEOUT}"
        fi

        step_concurrency_group="kbn-evals-${group_key_safe}"
        step_concurrency="${EVAL_FANOUT_CONCURRENCY}"
        row_concurrency_group="$(jq -r '.concurrencyGroup // ""' <<<"$row")"
        if [[ -n "$row_concurrency_group" ]]; then
          step_concurrency="$(printf '%s' "${EVAL_SUITE_INFO}" | jq -r --arg group "$row_concurrency_group" '.concurrencyGroups[$group] // empty')"
          if [[ ! "$step_concurrency" =~ ^[1-9][0-9]*$ ]]; then
            echo "Shard ${shard_id} names concurrencyGroup \"${row_concurrency_group}\", which the suite's concurrencyGroups does not define" >&2
            exit 1
          fi
          step_concurrency_group="${step_concurrency_group}-$(printf '%s' "$row_concurrency_group" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9_-]+/-/g; s/-+/-/g; s/^-|-$//g')"
        fi

        cat >>"$FANOUT_PIPELINE_FILE" <<EOF
      - label: "${step_label}"
        key: "${step_key}"
        command: "bash .buildkite/scripts/steps/evals/run_suite.sh"
        env:
          KBN_EVALS: "1"
          KBN_EVALS_WEEKLY: "${KBN_EVALS_WEEKLY:-}"
          FTR_EIS_CCM: "${FTR_EIS_CCM:-}"
          EVAL_INCLUDE_EIS_MODELS: "${EVAL_INCLUDE_EIS_MODELS:-}"
          EVAL_MODEL_GROUPS: "${EVAL_MODEL_GROUPS:-}"
          EVAL_CONNECTOR_ID: "${step_judge_connector}"
          EVAL_SUITE_ID: "${EVAL_SUITE_ID}"
          EVAL_SUITE_NAME: "${EVAL_SUITE_NAME:-}"
          EVAL_SUITE_SLACK_CHANNEL: "${EVAL_SUITE_SLACK_CHANNEL:-}"
          EVAL_PROJECT: "${connector_id}"
          EVAL_SHARD_ID: "${shard_id}"
          EVAL_FANOUT: "0"
          TEST_RUN_ID: "${TEST_RUN_ID:-}"
          EVAL_SERVER_CONFIG_SET: "${EVAL_SERVER_CONFIG_SET:-}"
          EVAL_SCOUT_ARCH: "${EVAL_SCOUT_ARCH:-}"
          EVAL_SCOUT_DOMAIN: "${EVAL_SCOUT_DOMAIN:-}"
          EVAL_GREP: "${EVAL_GREP:-}"
          EVAL_GREP_INVERT: "${EVAL_GREP_INVERT:-}"
          EVAL_SPEC_FILES: "${shard_spec_file_args}"
          EVAL_REPETITIONS: "${EVAL_REPETITIONS:-}"
          EVAL_CONCURRENCY: "${EVAL_CONCURRENCY:-}"
          EVAL_PIN_BASELINE: "${EVAL_PIN_BASELINE:-}"
          EVAL_PIN_BASELINE_REASON: "${eval_pin_baseline_reason_yaml}"
        timeout_in_minutes: ${step_timeout_in_minutes}
        concurrency_group: "${step_concurrency_group}"
        concurrency: ${step_concurrency}
        agents:
          image: family/kibana-ubuntu-2404
          imageProject: elastic-images-prod
          provider: gcp
          machineType: n2-standard-8
EOF

          if [[ -n "$EVAL_AGENT_DISK_SIZE_GB" ]]; then
            cat >>"$FANOUT_PIPELINE_FILE" <<EOF
          diskSizeGb: ${EVAL_AGENT_DISK_SIZE_GB}
EOF
          fi

        if [[ "$fanout_preemptible" == "true" ]]; then
          cat >>"$FANOUT_PIPELINE_FILE" <<EOF
          preemptible: true
          spotZones: asia-south2-a,asia-south2-b,asia-south2-c,northamerica-northeast2-a,northamerica-northeast2-b,northamerica-northeast2-c
        retry:
          automatic:
            - exit_status: "-1"
              limit: 3
EOF
        fi
      done <<<"$FANOUT_MATRIX"

      # Resolve a PR number (if any) so triage can be posted as a PR comment:
      # GITHUB_PR_NUMBER (PR-label CI) -> BUILDKITE_PULL_REQUEST -> refs/pull/<N>/head
      # branch (how on-demand selects a PR via the New Build form).
      resolved_pr_number=""
      if [[ -n "${GITHUB_PR_NUMBER:-}" ]]; then
        resolved_pr_number="${GITHUB_PR_NUMBER}"
      elif [[ -n "${BUILDKITE_PULL_REQUEST:-}" && "${BUILDKITE_PULL_REQUEST}" != "false" ]]; then
        resolved_pr_number="${BUILDKITE_PULL_REQUEST}"
      elif [[ "${BUILDKITE_BRANCH:-}" =~ ^refs/pull/([0-9]+)/head$ ]]; then
        resolved_pr_number="${BASH_REMATCH[1]}"
      fi

      # Only ping suite owners on the pipeline's default branch (main). Manual rebuilds
      # from feature branches still run the evals but skip the Slack notification, so we
      # don't spam suite owners with results from in-progress/experimental branches.
      EVAL_NOTIFY_BRANCH="${BUILDKITE_PIPELINE_DEFAULT_BRANCH:-main}"
      
      # Enable the suite owner notify step when there is somewhere to send triage:
      # - weekly and daily: their channel, on the default branch only
      # - any run: a PR comment (PR context) or EVAL_SLACK_NOTIFICATION_CHANNEL
      enable_suite_owner_notify="false"
      if [[ "${KBN_EVALS_WEEKLY:-}" =~ ^(1|true)$ ]] && [[ -n "${EVAL_SUITE_SLACK_CHANNEL:-}" ]] && [[ "${BUILDKITE_BRANCH:-}" == "${EVAL_NOTIFY_BRANCH}" ]]; then
        enable_suite_owner_notify="true"
      elif [[ -n "${resolved_pr_number}" ]]; then
        enable_suite_owner_notify="true"
      elif [[ -n "${EVAL_SLACK_NOTIFICATION_CHANNEL:-}" ]]; then
        # A daily build on another branch (possible by overriding the pipeline's branch filter)
        # would otherwise report that branch as a daily regression.
        if [[ "${KBN_EVALS_DAILY:-}" =~ ^(1|true)$ ]] && [[ "${BUILDKITE_BRANCH:-}" != "${EVAL_NOTIFY_BRANCH}" ]]; then
          echo "Daily evals on ${BUILDKITE_BRANCH:-?}: skipping the Slack notification (only ${EVAL_NOTIFY_BRANCH} posts)"
        else
          enable_suite_owner_notify="true"
        fi
      fi

      if [[ "${enable_suite_owner_notify}" == "true" ]]; then
        fanout_step_keys_csv="$(IFS=,; echo "${fanout_step_keys[*]}")"
        cat >>"$FANOUT_PIPELINE_FILE" <<EOF
      - label: "LLM Evals: ${EVAL_SUITE_ID} (suite owner notify)"
        key: "kbn-evals-${group_key_safe}-suite-owner-notify"
        command: "bash .buildkite/scripts/steps/evals/suite_owner_notify.sh"
        env:
          KBN_EVALS: "1"
          KBN_EVALS_WEEKLY: "${KBN_EVALS_WEEKLY:-}"
          KBN_EVALS_DAILY: "${KBN_EVALS_DAILY:-}"
          EVAL_SUITE_ID: "${EVAL_SUITE_ID}"
          EVAL_SUITE_SLACK_CHANNEL: "${EVAL_SUITE_SLACK_CHANNEL:-}"
          EVAL_SLACK_NOTIFICATION_CHANNEL: "${EVAL_SLACK_NOTIFICATION_CHANNEL:-}"
          EVAL_PR_NUMBER: "${resolved_pr_number}"
          EVAL_SUITE_NAME: "${EVAL_SUITE_NAME:-}"
          EVAL_FANOUT_STEP_KEYS: "${fanout_step_keys_csv}"
        depends_on:
EOF
        for key in "${fanout_step_keys[@]}"; do
          printf '          - "%s"\n' "$key" >>"$FANOUT_PIPELINE_FILE"
        done

        cat >>"$FANOUT_PIPELINE_FILE" <<EOF
        timeout_in_minutes: 10
        allow_dependency_failure: true
        soft_fail: true
        agents:
          image: family/kibana-ubuntu-2404
          imageProject: elastic-images-prod
          provider: gcp
          machineType: n2-standard-2
          preemptible: true
          spotZones: asia-south2-a,asia-south2-b,asia-south2-c,northamerica-northeast2-a,northamerica-northeast2-b,northamerica-northeast2-c
EOF
      fi

      # PR-only steps: post-comparison comment + refresh baseline block/trigger.
      # Both live here in the fanout so they start only after all model steps
      # complete and execution IDs are written by evaluate.ts.
      if [[ -n "${BUILDKITE_PULL_REQUEST:-}" && "${BUILDKITE_PULL_REQUEST}" != "false" ]]; then
        suite_display_name="${EVAL_SUITE_NAME:-$EVAL_SUITE_ID}"

        # Post-comparison step (inside the fanout group — 6-space indent).
        cat >>"$FANOUT_PIPELINE_FILE" <<EOF
      - label: "LLM Evals: ${EVAL_SUITE_ID} (post comparison)"
        key: "kbn-evals-${group_key_safe}-post-comparison"
        command: "bash .buildkite/scripts/steps/evals/post_eval_comment.sh"
        env:
          KBN_EVALS: "1"
          EVAL_SUITE_ID: "${EVAL_SUITE_ID}"
          EVAL_SUITE_IDS: "${EVAL_SUITE_ID}"
        depends_on:
EOF
        for key in "${fanout_step_keys[@]}"; do
          printf '          - "%s"\n' "$key" >>"$FANOUT_PIPELINE_FILE"
        done
        cat >>"$FANOUT_PIPELINE_FILE" <<EOF
        timeout_in_minutes: 10
        allow_dependency_failure: true
        agents:
          image: family/kibana-ubuntu-2404
          imageProject: elastic-images-prod
          provider: gcp
          machineType: n2-standard-2
          preemptible: true
          spotZones: asia-south2-a,asia-south2-b,asia-south2-c,northamerica-northeast2-a,northamerica-northeast2-b,northamerica-northeast2-c
EOF
        # Refresh baseline block + trigger (top-level — 2-space indent).
        # The trigger fires a fresh main eval run so the PR comment is updated
        # with a same-day baseline when the auto-discovered one is stale. Pinned-baseline
        # suites skip it: their reference is the pin, and the fresh-baseline run would
        # post an ungated branch comparison over the pinned verdict.
        if [[ "${EVAL_SUITE_PINNED_BASELINE}" != "true" ]]; then
        cat >>"$FANOUT_PIPELINE_FILE" <<EOF
  - block: "LLM Evals: Refresh ${suite_display_name}"
    key: "kbn-evals-${group_key_safe}-refresh-block"
    depends_on:
      - "kbn-evals-${group_key_safe}-post-comparison"
    allow_dependency_failure: true
  - trigger: kibana-evals-on-demand-llm-evals
    label: "LLM Evals: Refresh ${suite_display_name}"
    key: "kbn-evals-${group_key_safe}-refresh-trigger"
    async: true
    soft_fail: true
    depends_on:
      - "kbn-evals-${group_key_safe}-refresh-block"
    build:
      branch: main
      message: "Fresh baseline for PR #${BUILDKITE_PULL_REQUEST}: ${EVAL_SUITE_ID}"
      env:
        EVAL_SUITE_ID: "${EVAL_SUITE_ID}"
        EVAL_SUITE_IDS: "${EVAL_SUITE_ID}"
        FRESH_BASELINE_PR_EXPERIMENT_ID: "bk-${BUILDKITE_BUILD_ID}"
        EVAL_PR_NUMBER: "${BUILDKITE_PULL_REQUEST}"
        EVAL_CONNECTOR_ID: "${EVAL_CONNECTOR_ID:-}"
        EVAL_INCLUDE_EIS_MODELS: "${EVAL_INCLUDE_EIS_MODELS:-}"
        EVAL_MODEL_GROUPS: "${EVAL_MODEL_GROUPS:-}"
        EVAL_SERVER_CONFIG_SET: "${EVAL_SERVER_CONFIG_SET:-}"
        EVAL_SCOUT_ARCH: "${EVAL_SCOUT_ARCH:-}"
        EVAL_SCOUT_DOMAIN: "${EVAL_SCOUT_DOMAIN:-}"
EOF
        fi
      elif [[ -n "${FRESH_BASELINE_PR_EXPERIMENT_ID:-}" ]]; then
        # Fresh-baseline mode: emit the post-comparison step inside the fanout so
        # it starts only after all model steps have written their execution IDs to
        # Buildkite metadata.
        cat >>"$FANOUT_PIPELINE_FILE" <<EOF
      - label: "LLM Evals: ${EVAL_SUITE_ID} (fresh baseline comparison)"
        key: "kbn-evals-${group_key_safe}-fresh-compare"
        command: "bash .buildkite/scripts/steps/evals/post_eval_comment.sh"
        env:
          KBN_EVALS: "1"
          EVAL_SUITE_ID: "${EVAL_SUITE_ID}"
          EVAL_SUITE_IDS: "${EVAL_SUITE_ID}"
          EVAL_PR_NUMBER: "${EVAL_PR_NUMBER:-}"
          FRESH_BASELINE_PR_EXPERIMENT_ID: "${FRESH_BASELINE_PR_EXPERIMENT_ID}"
        depends_on:
EOF
        for key in "${fanout_step_keys[@]}"; do
          printf '          - "%s"\n' "$key" >>"$FANOUT_PIPELINE_FILE"
        done
        cat >>"$FANOUT_PIPELINE_FILE" <<EOF
        timeout_in_minutes: 10
        allow_dependency_failure: true
        agents:
          image: family/kibana-ubuntu-2404
          imageProject: elastic-images-prod
          provider: gcp
          machineType: n2-standard-2
          preemptible: true
          spotZones: asia-south2-a,asia-south2-b,asia-south2-c,northamerica-northeast2-a,northamerica-northeast2-b,northamerica-northeast2-c
EOF
      fi

      if ! buildkite-agent pipeline upload "$FANOUT_PIPELINE_FILE"; then
        echo "Fanout pipeline upload failed. Dumping generated YAML with line numbers:"
        nl -ba "$FANOUT_PIPELINE_FILE" || true
        exit 1
      fi

      # Publish the connector list so the post-comparison step can discover
      # which models ran without querying the experiments API. Dedup because per-spec fanout can
      # emit the same connector across several shards.
      _connectors_csv="$(
        printf '%s\n' ${fanout_connector_ids[@]+"${fanout_connector_ids[@]}"} \
          | awk 'NF && !seen[$0]++' | tr '\n' ',' | sed 's/,$//'
      )"
      buildkite-agent meta-data set "kbn-evals:connectors:${EVAL_SUITE_ID}" "$_connectors_csv" 2>/dev/null || true

      # The `evals gate` waits on this status until the post-comparison step replaces it with the
      # verdict. No-op for suites without a regressionGate.
      if [[ -n "${BUILDKITE_PULL_REQUEST:-}" && "${BUILDKITE_PULL_REQUEST}" != "false" ]]; then
        node .buildkite/scripts/steps/evals/regression_gate.ts pending "$EVAL_SUITE_ID" || true
      fi

      echo "Fanout uploaded. Exiting parent step."
      exit 0
    fi
  fi
fi

# Free space on the ES data path drives the merge scheduler's disk watermark: once it drops below
# `min(5% of total, 100GB)` Elasticsearch stops merging segments and only says so in a repeated
# warning. Record the numbers up front so a recurrence is diagnosable from the build log alone.
echo "--- Disk usage before starting Scout"
df -h .
du -sh .es node_modules "${KIBANA_BUILD_LOCATION:-}" 2>/dev/null || true

# A suite's `scoutHook` reads the evals config on stdin and prints `{ env }`, exported for Scout and
# Playwright so the suite's server config set can read it. A suite with a `vaultSecret` gets its own
# secret instead of the general config, so its credentials rotate without touching other suites.
EVAL_SUITE_SCOUT_HOOK="$(printf '%s' "${EVAL_SUITE_INFO}" | jq -r '.scoutHook // empty' 2>/dev/null || true)"
EVAL_SUITE_VAULT_SECRET="$(printf '%s' "${EVAL_SUITE_INFO}" | jq -r '.vaultSecret // empty' 2>/dev/null || true)"
if [[ -n "$EVAL_SUITE_SCOUT_HOOK" ]]; then
  if [[ -n "$EVAL_SUITE_VAULT_SECRET" ]]; then
    if [[ ! "$EVAL_SUITE_VAULT_SECRET" =~ ^[a-z0-9][a-z0-9_-]*$ ]]; then
      echo "Invalid vaultSecret \"$EVAL_SUITE_VAULT_SECRET\" in evals.suites.json" >&2
      exit 1
    fi
    _scout_hook_config="$(retry 5 5 vault kv get -field=config "kv/ci-shared/kbn-evals/$EVAL_SUITE_VAULT_SECRET" | base64 -d)"
  elif [[ -n "${KBN_EVALS_CONFIG_B64:-}" ]]; then
    _scout_hook_config="$(printf '%s' "$KBN_EVALS_CONFIG_B64" | base64 -d)"
  else
    _scout_hook_config='{}'
  fi
  _scout_hook_output="$(printf '%s' "$_scout_hook_config" | bash "$EVAL_SUITE_SCOUT_HOOK")"
  # The native evals CLI invokes this hook again; give it the same suite-owned input.
  KBN_EVALS_SCOUT_HOOK_CONFIG_B64="$(printf '%s' "$_scout_hook_config" | base64)"
  export KBN_EVALS_SCOUT_HOOK_CONFIG_B64
  # Piped, not `<<<`: older bash backs here-strings with a temp file, and this holds the private key.
  while IFS= read -r _scout_hook_name; do
    [[ -z "$_scout_hook_name" ]] && continue
    export "$_scout_hook_name=$(printf '%s' "$_scout_hook_output" | jq -r --arg name "$_scout_hook_name" '.env[$name]')"
  done < <(printf '%s' "$_scout_hook_output" | jq -r '(.env // {}) | keys[]')
  unset _scout_hook_config _scout_hook_output _scout_hook_name
fi

# Scout arch/domain come from the suite's scoutArch/scoutDomain (EVAL_SCOUT_ARCH/EVAL_SCOUT_DOMAIN),
# stateful/classic by default.
SCOUT_ARCH="${EVAL_SCOUT_ARCH:-stateful}"
SCOUT_DOMAIN="${EVAL_SCOUT_DOMAIN:-classic}"
echo "Scout target: ${SCOUT_ARCH}/${SCOUT_DOMAIN}"

# Serverless ES serves https with the dev CA and authenticates as elastic_serverless, so read the
# credentials Scout wrote to local.json instead of assuming elastic:changeme.
es_curl() {
  local user password
  user="$(jq -r '.auth.username // "elastic"' .scout/servers/local.json)"
  password="$(jq -r '.auth.password // "changeme"' .scout/servers/local.json)"
  curl --cacert src/platform/packages/shared/kbn-dev-utils/certs/ca.crt -u "${user}:${password}" "$@"
}

# Start Scout server in background (run Kibana from the distributable)
SCOUT_SERVER_ARGS=(start-server --location local --arch "$SCOUT_ARCH" --domain "$SCOUT_DOMAIN" --kibanaInstallDir "${KIBANA_BUILD_LOCATION:?}")
SCOUT_SERVER_ARGS+=(--serverConfigSet "$EVAL_SERVER_CONFIG_SET")

node scripts/scout "${SCOUT_SERVER_ARGS[@]}" &
SCOUT_PID=$!

# Wait for Scout to write servers config (and fail fast if the Scout server process exits)
for _ in {1..60}; do
  if [[ -f .scout/servers/local.json ]]; then
    break
  fi
  if ! kill -0 "$SCOUT_PID" 2>/dev/null; then
    echo "Scout server exited before writing .scout/servers/local.json"
    wait "$SCOUT_PID" || true
    exit 1
  fi
  sleep 1
done

if [[ ! -f .scout/servers/local.json ]]; then
  echo "Timed out waiting for .scout/servers/local.json"
  exit 1
fi

# Enable EIS Cloud Connected Mode (CCM) on the Scout ES cluster so EIS-backed
# inference endpoints are available for `.inference` connectors.
if [[ "${FTR_EIS_CCM:-}" =~ ^(1|true)$ ]]; then
  NEED_EIS_RUNTIME="false"
  if [[ -n "${EVAL_PROJECT:-}" ]] && [[ "${EVAL_PROJECT}" == eis-* ]]; then
    NEED_EIS_RUNTIME="true"
  fi
  if [[ -n "${EVAL_CONNECTOR_ID:-}" ]] && [[ "${EVAL_CONNECTOR_ID}" == eis-* ]]; then
    NEED_EIS_RUNTIME="true"
  fi
  if [[ "${EVAL_MODEL_GROUPS:-}" == *"eis/"* ]]; then
    NEED_EIS_RUNTIME="true"
  fi

  if [[ "${NEED_EIS_RUNTIME}" != "true" ]]; then
    echo "EIS CCM enabled but not required for this run; skipping CCM setup"
  else
    if [[ -z "${KIBANA_EIS_CCM_API_KEY:-}" ]]; then
      echo "FTR_EIS_CCM was set but KIBANA_EIS_CCM_API_KEY is missing"
      exit 1
    fi

    ES_URL="$(jq -r '.hosts.elasticsearch' .scout/servers/local.json | sed 's:/*$::')"

    echo "--- Waiting for Elasticsearch to be ready at $ES_URL"
    ES_READY="false"
    # Serverless starts three ES containers (and may pull the image) before it is ready.
    ES_READY_ATTEMPTS=120
    [[ "$SCOUT_ARCH" == "serverless" ]] && ES_READY_ATTEMPTS=600
    for (( _attempt = 1; _attempt <= ES_READY_ATTEMPTS; _attempt++ )); do
      if ! kill -0 "$SCOUT_PID" 2>/dev/null; then
        echo "Scout server exited before Elasticsearch became ready"
        wait "$SCOUT_PID" || true
        exit 1
      fi

      if es_curl -sSf \
        "$ES_URL/_cluster/health?wait_for_status=yellow&timeout=1s" >/dev/null 2>&1; then
        ES_READY="true"
        break
      fi

      sleep 1
    done

    if [[ "${ES_READY}" != "true" ]]; then
      echo "Timed out waiting for Elasticsearch at $ES_URL"
      exit 1
    fi

    echo "--- Enabling EIS Cloud Connected Mode (CCM) on $ES_URL"

    es_curl -sSf \
      -H 'content-type: application/json' \
      -X PUT "$ES_URL/_inference/_ccm" \
      -d "{\"api_key\":\"${KIBANA_EIS_CCM_API_KEY:?}\"}" >/dev/null

    echo "--- Waiting for EIS inference endpoints"
    for attempt in {1..10}; do
      if es_curl -sSf "$ES_URL/_inference/_all" \
        | jq -e '.endpoints | any(.task_type=="chat_completion" and .service=="elastic")' >/dev/null; then
        echo "✅ EIS endpoints available"
        break
      fi
      if [[ "$attempt" == "10" ]]; then
        echo "❌ Timed out waiting for EIS endpoints"
        es_curl -sSf "$ES_URL/_inference/_all" || true
        exit 1
      fi
      sleep 3
    done
  fi
fi

# Wait for Kibana to be ready (and fail fast if the Scout server process exits)
KIBANA_URL="$(jq -r '.hosts.kibana' .scout/servers/local.json)"
KIBANA_URL="$(printf '%s' "$KIBANA_URL" | sed 's:/*$::')"

for _ in {1..180}; do
  if ! kill -0 "$SCOUT_PID" 2>/dev/null; then
    echo "Scout server exited before Kibana became ready"
    wait "$SCOUT_PID" || true
    exit 1
  fi

  if curl -sSf "$KIBANA_URL/api/status" >/dev/null; then
    echo "Kibana is ready at $KIBANA_URL"
    break
  fi

  sleep 5
done

# Run eval suite via @kbn/evals CLI (internal executor by default).
# If EVAL_PROJECT is set, run a single Playwright project (used by CI fanout steps).
# If EVAL_GREP / EVAL_GREP_INVERT are set, pass Playwright --grep / --grep-invert to filter tests
# by name/pattern. This is the manual override for ad-hoc runs.
# If EVAL_SPEC_FILES is set, pass those paths as Playwright file filters. Sharded suites use this
# to split one suite across several steps; the fanout step has already checked the paths exist.
# Otherwise, Playwright will run all projects defined by the suite config (useful locally).
EVAL_RUN_ARGS=()
if [[ -n "${EVAL_GREP:-}" ]]; then
  EVAL_RUN_ARGS+=(--grep "${EVAL_GREP}")
fi
if [[ -n "${EVAL_GREP_INVERT:-}" ]]; then
  EVAL_RUN_ARGS+=(--grep-invert "${EVAL_GREP_INVERT}")
fi
if [[ -n "${EVAL_SPEC_FILES:-}" ]]; then
  read -r -a EVAL_SPEC_FILE_LIST <<<"${EVAL_SPEC_FILES}"
  EVAL_RUN_ARGS+=(${EVAL_SPEC_FILE_LIST[@]+"${EVAL_SPEC_FILE_LIST[@]}"})
fi

# stdin is detached so the CLI never prompts for a profile on agents that attach a terminal.
run_eval_suite() {
  if [[ -n "${EVAL_PROJECT:-}" ]]; then
    KBN_EVALS_RUN_LOG="$(mktemp -t kbn-evals-run.XXXXXX.log)"
    export KBN_EVALS_RUN_LOG
    set +e
    node scripts/evals run --suite "$EVAL_SUITE_ID" --project "$EVAL_PROJECT" "${EVAL_RUN_ARGS[@]}" </dev/null 2>&1 | tee "$KBN_EVALS_RUN_LOG"
    local eval_exit="${PIPESTATUS[0]}"
    set -e
    return "${eval_exit}"
  fi

  node scripts/evals run --suite "$EVAL_SUITE_ID" "${EVAL_RUN_ARGS[@]}" </dev/null
}

# Static pin preconditions, knowable before the suite runs: an off-main or filtered run
# that can never pin must fail up front, not after an hour of evaluating every model.
validate_pin_preconditions() {
  if [[ "${EVAL_PIN_BASELINE:-}" != "1" ]]; then
    return 0
  fi
  # A baseline must represent main: `on_demand.sh` passes EVAL_PIN_BASELINE through, so
  # without this check an on-demand run of a feature branch could become the reference
  # every PR is compared against. The override is two deliberate variables, not one
  # accident, for the rare legitimate pin from another ref.
  if [[ "${BUILDKITE_BRANCH:-}" != "main" && "${EVAL_PIN_BASELINE_ALLOW_BRANCH:-}" != "1" ]]; then
    echo "EVAL_PIN_BASELINE=1 on branch '${BUILDKITE_BRANCH:-unknown}': baselines are pinned from main only. Set EVAL_PIN_BASELINE_ALLOW_BRANCH=1 to pin from another ref deliberately."
    return 1
  fi
  # The branch is a build label, not proof of the checked-out code: an on-demand build
  # selects branch and commit separately. Require the evaluated commit to sit on main's
  # history too, whenever the ref is available to check against. The local origin/main
  # can be stale on agents that check out by SHA, so refresh it first: a commit newer
  # than a stale ref would otherwise be rejected as off-main.
  if [[ "${EVAL_PIN_BASELINE_ALLOW_BRANCH:-}" != "1" ]]; then
    git fetch --quiet origin main 2>/dev/null || true
    if git rev-parse --verify -q origin/main >/dev/null 2>&1; then
      if ! git merge-base --is-ancestor HEAD origin/main 2>/dev/null; then
        echo "EVAL_PIN_BASELINE=1 but the checked-out commit is not on main's history; refusing to pin it as the baseline."
        return 1
      fi
    fi
  fi
  # An explicitly requested pin that cannot be published must fail the step: a scheduled
  # baseline run finishing green with the active baseline unchanged would go unnoticed.
  if [[ -n "${EVAL_GREP:-}" || -n "${EVAL_GREP_INVERT:-}" ]]; then
    echo "EVAL_PIN_BASELINE=1 with EVAL_GREP/EVAL_GREP_INVERT would pin a filtered run as the suite baseline; refusing."
    return 1
  fi
  # Spec-file filtering restricts the run the same way grep does; sharded suites set it
  # too, but they are refused on EVAL_SHARD_ID below, so this covers unsharded use.
  if [[ -n "${EVAL_SPEC_FILES:-}" ]]; then
    echo "EVAL_PIN_BASELINE=1 with EVAL_SPEC_FILES would pin a subset of the suite as the baseline; refusing."
    return 1
  fi
  # Shards of one suite/model share a composite execution ID but run as independent
  # steps, so a per-shard pin could publish a partial execution as the baseline (and a
  # successful shard would pin even when a sibling shard failed).
  if [[ -n "${EVAL_SHARD_ID:-}" ]]; then
    echo "Baseline pinning is not supported for sharded suites; cannot pin shard ${EVAL_SHARD_ID}."
    return 1
  fi
}

validate_pin_preconditions
run_eval_suite

# Scheduled baseline runs (EVAL_PIN_BASELINE=1, e.g. the monthly regression baseline
# pipeline) pin this run's scores as the new baseline for the suite/model after the run
# succeeds. PR runs never set this: they only compare against the pinned baseline.
pin_baseline() {
  if [[ "${EVAL_PIN_BASELINE:-}" != "1" ]]; then
    return 0
  fi
  # Re-checked after the run: the env cannot change mid-step, but a refactor moving the
  # pre-run call must not silently drop these guards.
  validate_pin_preconditions || return 1
  if [[ -z "${EVAL_PROJECT:-}" ]]; then
    echo "EVAL_PIN_BASELINE=1 requires a per-connector step (EVAL_PROJECT); cannot pin."
    return 1
  fi

  local composite=""
  local ingest_failures=""
  if command -v buildkite-agent >/dev/null 2>&1; then
    composite="$(buildkite-agent meta-data get "kbn-evals:execution-id:${EVAL_SUITE_ID}:${EVAL_PROJECT}" 2>/dev/null || true)"
    # evaluate.ts records score-export failures under this key, scoped by job ID so a
    # clean retry of the step is not poisoned by a previous attempt's marker. With
    # `--default ''` an unset key reads as empty with exit 0, so a non-zero exit is a
    # metadata API error: pinning without knowing whether the export completed fails closed.
    if ! ingest_failures="$(buildkite-agent meta-data get "kbn-evals:score-ingest-failures:${EVAL_SUITE_ID}:${EVAL_PROJECT}:${BUILDKITE_JOB_ID:-}" --default '' 2>/dev/null)"; then
      echo "Could not read the score-ingest-failure marker for ${EVAL_SUITE_ID}/${EVAL_PROJECT}; refusing to pin without confirmation that the score export completed."
      return 1
    fi
  fi
  if [[ -z "$composite" ]]; then
    echo "No execution ID recorded for ${EVAL_SUITE_ID}/${EVAL_PROJECT}; cannot pin baseline."
    return 1
  fi
  # The execution-id key is build-scoped while pin executions are attempt-scoped (the
  # job-salted TEST_RUN_ID): if this attempt's key write was lost, the key may still hold
  # a previous attempt's execution, whose export this attempt's ingest marker says
  # nothing about. Only pin what this attempt exported.
  if [[ -n "${TEST_RUN_ID:-}" && "$composite" != "${TEST_RUN_ID}::"* ]]; then
    echo "Execution ${composite} does not belong to this attempt (expected base ${TEST_RUN_ID}); refusing to pin another attempt's scores."
    return 1
  fi
  # A green run can still have holes in its exported scores, and a baseline must be a
  # complete snapshot. evaluate.ts also fails the eval step itself when a pin-enabled run
  # loses scores; this marker is the backstop in case that signal is lost.
  if [[ -n "$ingest_failures" ]]; then
    echo "Score export reported ${ingest_failures} ingest failure(s) for ${EVAL_SUITE_ID}/${EVAL_PROJECT}; refusing to pin an incomplete baseline."
    return 1
  fi

  echo "--- Pinning baseline for ${EVAL_SUITE_ID}/${EVAL_PROJECT}: ${composite}"
  node scripts/evals ext pin-baseline \
    --suite "$EVAL_SUITE_ID" \
    --execution-id "$composite" \
    --reason "${EVAL_PIN_BASELINE_REASON:-scheduled baseline run}"
}

pin_baseline
