/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/* eslint "no-restricted-syntax": [
            "error",
            {
                "selector": "CallExpression[callee.object.name='console'][callee.property.name!=/^(warn|error)$/]",
                "message": "Debug logging to stdout in this file will attempt to upload the log message as yaml to buildkite, which might result in pipeline syntax error. Use emitPipeline() to upload steps, or log to stderr."
            }
        ] */

// Emits the Rstest benchmark jobs: one per CI shard of each config in src/dev/rstest_bench/configs.txt,
// with CI's shard counts from sharded_jest_configs.json.
import Fs from 'fs';
import Path from 'path';
import { emitPipeline } from '#pipeline-utils';
import { getKibanaDir } from '#pipeline-utils/get_kibana_dir';
import {
  renderSteps,
  rstestBenchJobSteps,
  type RstestBenchJob,
} from '#pipeline-utils/step-library';

const kibanaDir = getKibanaDir();
const shardCounts: Record<string, number> = JSON.parse(
  Fs.readFileSync(Path.join(kibanaDir, '.buildkite/sharded_jest_configs.json'), 'utf8')
);

const jobs: RstestBenchJob[] = Fs.readFileSync(
  Path.join(kibanaDir, 'src/dev/rstest_bench/configs.txt'),
  'utf8'
)
  .split('\n')
  .filter(Boolean)
  .flatMap((line) => {
    const [config, jestConfig] = line.split(/\s+/);
    const count = shardCounts[jestConfig] ?? 1;
    return count === 1
      ? [{ config }]
      : Array.from({ length: count }, (_, index) => ({ config, shard: `${index + 1}/${count}` }));
  });

emitPipeline([renderSteps(rstestBenchJobSteps(jobs), { header: true })]);
