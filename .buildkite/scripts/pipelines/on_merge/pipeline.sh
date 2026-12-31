#!/bin/bash

set -euo pipefail

node .buildkite/scripts/pipelines/on_merge/pipeline.ts
