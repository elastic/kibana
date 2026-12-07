#!/bin/bash

set -euo pipefail

node .buildkite/scripts/pipelines/merge_queue/pipeline.ts
