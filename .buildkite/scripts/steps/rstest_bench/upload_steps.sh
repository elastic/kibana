#!/usr/bin/env bash

set -euo pipefail

node .buildkite/scripts/steps/rstest_bench/upload_steps.ts | buildkite-agent pipeline upload
