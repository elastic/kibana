#!/usr/bin/env bash

# Set the eval deadline just before Playwright starts, using time elapsed since run_suite.sh started.
set_playwright_timeout() {
  if [[ -n "${PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS:-}" || ! "${BUILDKITE_TIMEOUT:-}" =~ ^[1-9][0-9]*$ ]]; then
    return 0
  fi

  local elapsed_seconds=$1
  local job_seconds=$((BUILDKITE_TIMEOUT * 60))
  # Leave ten minutes for teardown and reports, capped at half the budget for short jobs.
  local reserve_seconds=600
  if (( job_seconds / 2 < reserve_seconds )); then
    reserve_seconds=$((job_seconds / 2))
  fi

  local remaining_seconds=$((job_seconds - elapsed_seconds - reserve_seconds))
  if (( remaining_seconds <= 0 )); then
    echo "No time left to start Playwright: job budget ${job_seconds}s, setup ${elapsed_seconds}s, reserve ${reserve_seconds}s." >&2
    return 1
  fi

  export PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS="$remaining_seconds"
}
