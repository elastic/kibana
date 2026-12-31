#!/usr/bin/env bash

set -euo pipefail

source .buildkite/scripts/common/util.sh

# Renovate bumps the pinned iamcal/emoji-data release; this regenerates the Nightshift Slack emoji
# table in that pull request. The script does nothing while the table matches the pinned release.
echo "--- Check Slack emoji table"
node x-pack/solutions/observability/plugins/nightshift_investigations/scripts/generate_slack_emoji.js --if-outdated

check_for_changed_files 'node x-pack/solutions/observability/plugins/nightshift_investigations/scripts/generate_slack_emoji.js' true
