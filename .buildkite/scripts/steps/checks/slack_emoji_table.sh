#!/usr/bin/env bash

set -euo pipefail

source .buildkite/scripts/common/util.sh

# Renovate bumps the pinned iamcal/emoji-data release; this regenerates the Slack emoji
# table in that pull request. The script does nothing while the table matches the pinned release.
echo "--- Check Slack emoji table"
node x-pack/platform/packages/shared/kbn-slack-emoji/scripts/generate_slack_emoji.js --if-outdated

check_for_changed_files 'node x-pack/platform/packages/shared/kbn-slack-emoji/scripts/generate_slack_emoji.js' true
