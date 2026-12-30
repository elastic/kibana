#!/usr/bin/env bash

set -euo pipefail

source .buildkite/scripts/common/util.sh

echo --- Check Telemetry Schema

check_dynamic_keys() {
  if ! node scripts/jest src/platform/plugins/shared/telemetry/schema/schema_checks.test.ts; then
    echo "The telemetry schema checks failed."
    echo "New usages of DYNAMIC_KEY are not allowed. Report an array of objects instead, keeping the dynamic value"
    echo "as a property of each item (it can be decomposed later at index time). For example, instead of:"
    echo '  { "by_type": { "<type>": { "total": 1 } } }'
    echo "report:"
    echo '  { "by_type": [{ "type": "<type>", "total": 1 }] }'
    echo "If you only removed existing DYNAMIC_KEY usages, update the snapshot locally with:"
    echo "  node scripts/jest src/platform/plugins/shared/telemetry/schema/schema_checks.test.ts -u"
    exit 1
  fi
}

if is_pr && ! is_auto_commit_disabled; then
  node scripts/telemetry_check --baseline "${GITHUB_PR_MERGE_BASE:-}" --fix
  check_dynamic_keys
  check_for_changed_files "node scripts/telemetry_check" true
elif is_pr; then
  node scripts/telemetry_check --baseline "${GITHUB_PR_MERGE_BASE:-}"
  check_dynamic_keys
else
  # assume on-merge pipeline; compare against the previous commit, already present locally
  node scripts/telemetry_check --baseline "HEAD~1"
fi
