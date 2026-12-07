#!/usr/bin/env bash

set -euo pipefail

source .buildkite/scripts/common/util.sh

echo --- Agent Docs Paths
# Runs on every PR: a path named in AGENTS.md or a skill can break from a change anywhere in the repo.
node scripts/jest --config .agents/jest.config.js
