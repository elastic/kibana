#!/usr/bin/env bash

set -euo pipefail
cd "$(dirname "$0")/../../.."

if [[ ! -d target/rstest_bench/deps/node_modules/@swc/plugin-emotion ]]; then
  npm install --prefix target/rstest_bench/deps --no-save --no-package-lock --no-audit --no-fund @swc/plugin-emotion@20.0.3
fi
