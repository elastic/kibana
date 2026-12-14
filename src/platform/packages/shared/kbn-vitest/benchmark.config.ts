/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { InitialBenchConfig, ScriptBenchmark } from '@kbn/bench';

function createBenchmark(name: string, configPath: string): ScriptBenchmark {
  return {
    kind: 'script',
    name,
    beforeAll: `node scripts/vitest --config ${configPath}`,
    run: `node scripts/vitest --config ${configPath}`,
    compare: {
      exists: 'lhs',
      missing: 'lhs',
    },
    ensure: {
      bootstrap: true,
    },
  };
}

const config: InitialBenchConfig = {
  name: 'vitest',
  benchmarks: [
    createBenchmark('kbn-vitest-unit', 'src/platform/packages/shared/kbn-vitest/vitest.config.ts'),
  ],
  runs: 5,
  timeout: 10 * 300_000,
};

export default config;
