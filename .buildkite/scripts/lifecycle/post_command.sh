#!/usr/bin/env bash

set -euo pipefail

# Agents from the gobld queue run a single job on a VM that's deleted afterwards, so logging out of
# gcloud there only costs time (~3 s). Other agents, such as long-lived bare-metal workers, still
# log out so the next job doesn't inherit this job's credentials.
if [[ "${BUILDKITE_AGENT_META_DATA_QUEUE:-}" != "gobld" ]]; then
  echo '--- Log out of gcloud'
  ./.buildkite/scripts/common/activate_service_account.sh --unset-impersonation || echo "Failed to unset impersonation"
  ./.buildkite/scripts/common/activate_service_account.sh --logout-gcloud || echo "Failed to log out of gcloud"
fi

IS_TEST_EXECUTION_STEP="$(buildkite-agent meta-data get "${BUILDKITE_JOB_ID}_is_test_execution_step" --default '')"

if [[ "$IS_TEST_EXECUTION_STEP" == "true" ]]; then
  echo "--- Upload Artifacts"

  ARTIFACT_PATTERNS=(
    '{examples,packages,src,x-pack}/**/.scout/test-artifacts/**/*.png'
    '.scout/reports/scout-playwright-test-failures-*/**/*'
    '.scout/reports/scout-playwright-test-failures-*/scout-failures-*.ndjson'
    'target/junit/**/*'
    'target/kibana-*'
    'target/kibana-security-solution/**/*.png'
    'target/kibana-security-solution/**/management/**/*.mp4'
    'target/kibana-osquery/**/*.png'
    'target/kibana-osquery/**/*.mp4'
    'target/kibana-fleet/**/*.png'
    'target/test-metrics/*'
    'target/test-suites-ci-plan.json'
    'target/cypress-results/**/*.ndjson'
    'test/**/screenshots/diff/*.png'
    'test/**/screenshots/failure/*.png'
    'test/**/screenshots/session/*.png'
    'src/platform/test/**/screenshots/diff/*.png'
    'src/platform/test/**/screenshots/failure/*.png'
    'src/platform/test/**/screenshots/session/*.png'
    'src/platform/test/functional/failure_debug/html/*.html'
    'x-pack/platform/test/**/screenshots/diff/*.png'
    'x-pack/platform/test/**/screenshots/failure/*.png'
    'x-pack/platform/test/**/screenshots/session/*.png'
    'x-pack/platform/test/functional/failure_debug/html/*.html'
    'x-pack/platform/test/serverless/**/screenshots/diff/*.png'
    'x-pack/platform/test/serverless/**/screenshots/failure/*.png'
    'x-pack/platform/test/serverless/**/screenshots/session/*.png'
    'x-pack/platform/test/serverless/**/failure_debug/html/*.html'
    '.es/**/*.hprof'
    'data/es_debug_*.tar.gz'
    '.es/es*.log'
    '.es/uiam*.log'
  )

  buildkite-agent artifact upload "$(printf '%s;' "${ARTIFACT_PATTERNS[@]}")"

  if [[ $BUILDKITE_COMMAND_EXIT_STATUS -ne 0 ]]; then
    # THROWAWAY: find out why the reporter's fetch() to ci-stats.kibana.dev connects directly on a
    # Citadel enforced-egress agent. Proxy credentials are masked.
    echo "--- THROWAWAY: proxy diagnostics for the Failed Test Reporter"
    env | grep -iE '^(https?_proxy|no_proxy|node_use_env_proxy|node_extra_ca_certs|node_options)=' |
      sed -E 's#//[^@/]*@#//***@#' || true
    node -e "console.log(process.version, process.execArgv, 'NODE_USE_ENV_PROXY=' + process.env.NODE_USE_ENV_PROXY)" || true
    echo "plain node fetch:"
    node -e "fetch('https://ci-stats.kibana.dev/', { signal: AbortSignal.timeout(20000) }).then((r) => console.log('status', r.status)).catch((e) => console.log('error', e.cause?.message ?? e.message))" || true
    echo "curl:"
    curl -sS -o /dev/null -m 20 -w 'status %{http_code}\n' https://ci-stats.kibana.dev/ 2>&1 || true

    if [[ $BUILDKITE_TRIGGERED_FROM_BUILD_PIPELINE_SLUG == 'elasticsearch-serverless-intake' ]]; then
      echo "--- Run Failed Test Reporter (only junit)"
      node scripts/report_failed_tests --build-url="${BUILDKITE_BUILD_URL}#${BUILDKITE_JOB_ID}" 'target/junit/**/*.xml'\
        --no-github-update --no-index-errors
    else
      echo "--- Run Failed Test Reporter (JUnit)"
      node scripts/report_failed_tests --build-url="${BUILDKITE_BUILD_URL}#${BUILDKITE_JOB_ID}" \
        'target/junit/**/*.xml'

      # Scout: only update GitHub once a Scout lane has failed in at least 2 attempts
      # of the current build. The counter is set by run_test_lane.sh on real test
      # failures (exit 10) and is not incremented by agent-lost retries (exit -1).
      # BK annotations are still produced because target/test_failures artifacts are
      # generated regardless of --no-github-update.
      SCOUT_FAILURE_COUNT=0
      if [[ -n "${BUILDKITE_STEP_KEY:-}" ]]; then
        SCOUT_FAILURE_COUNT=$(buildkite-agent meta-data get "${BUILDKITE_STEP_KEY}_scout_failure_count" --default "0" 2>/dev/null || echo 0)
      fi
      SCOUT_GH_FLAG="--no-github-update"
      SCOUT_GH_UPDATE_STATUS="disabled"
      if [[ "$SCOUT_FAILURE_COUNT" -ge 2 ]]; then
        SCOUT_GH_FLAG=""
        SCOUT_GH_UPDATE_STATUS="enabled"
      fi
      echo "--- Run Failed Test Reporter (Scout, failure_count=$SCOUT_FAILURE_COUNT, github_update=$SCOUT_GH_UPDATE_STATUS)"
      node scripts/report_failed_tests --build-url="${BUILDKITE_BUILD_URL}#${BUILDKITE_JOB_ID}" $SCOUT_GH_FLAG \
        '.scout/reports/scout-playwright-test-failures-*/scout-failures-*.ndjson'
    fi
  fi

  if [[ -d 'target/test_failures' ]]; then
    buildkite-agent artifact upload 'target/test_failures/**/*'
    node .buildkite/scripts/lifecycle/annotate_test_failures.ts
  fi

  if [[ -d 'target/agent_diagnostics' ]]; then
    buildkite-agent artifact upload 'target/agent_diagnostics/**/*'
  fi

fi

if compgen -G 'target/kibana-check*' > /dev/null 2>&1; then
  echo "--- Upload scripts/check logs"
  buildkite-agent artifact upload 'target/kibana-check*'
fi

if [[ $BUILDKITE_COMMAND_EXIT_STATUS -ne 0 ]]; then
  # If the slack team environment variable is set, ping the team in slack
  if [ -n "${PING_SLACK_TEAM:-}" ]; then
    buildkite-agent meta-data set 'slack:ping_team:body' "${PING_SLACK_TEAM}, can you please take a look at the test failures?"
  fi

  # Cancel steps registered for cancel-on-gate-failure when a check gate fails.
  if [[ "${CHECK_GATE:-}" == "true" ]]; then
    # Spot/preemptible retries use Buildkite's synthetic `-1` status. Do not
    # poison the build until a non-retryable gate attempt actually fails.
    if [[ $BUILDKITE_COMMAND_EXIT_STATUS -eq -1 ]]; then
      echo '--- Gate step exited with retryable status -1; skipping cancel-on-gate-failure'
    else
      echo '--- Cancel steps on gate failure'
      .buildkite/scripts/steps/gate_failure/cancel.sh || true
    fi
  fi
fi
