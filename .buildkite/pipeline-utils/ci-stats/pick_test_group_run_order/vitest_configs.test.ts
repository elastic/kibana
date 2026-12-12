/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { expandShardedVitestConfigs } from './vitest_configs.ts';
import { buildJestStep, registerCancelKeys } from './steps.ts';
import { STEP_KEYS, VITEST_AGENTS } from './const.ts';
import type { BuildkiteClient } from '../../buildkite/index.ts';

describe('Vitest Buildkite run-order helpers', () => {
  it('expands sharded Vitest configs with ||shard=i/N annotations', () => {
    expect(
      expandShardedVitestConfigs(['pkg/a/vitest.config.ts', 'pkg/b/vitest.config.ts'], {
        'pkg/a/vitest.config.ts': 3,
      })
    ).toEqual([
      'pkg/a/vitest.config.ts||shard=1/3',
      'pkg/a/vitest.config.ts||shard=2/3',
      'pkg/a/vitest.config.ts||shard=3/3',
      'pkg/b/vitest.config.ts',
    ]);
  });

  it('builds a parallel Vitest Tests step on n2-8-spot with key "vitest"', () => {
    const step = buildJestStep({
      command: '.buildkite/scripts/steps/test/vitest.sh',
      label: 'Vitest Tests',
      parallelism: 2,
      key: STEP_KEYS.VITEST_UNIT,
      agent: VITEST_AGENTS.UNIT,
      envFromLabels: {},
      dependsOn: [],
      retryCount: 1,
    });

    expect(step).toMatchObject({
      label: 'Vitest Tests',
      command: '.buildkite/scripts/steps/test/vitest.sh',
      parallelism: 2,
      key: 'vitest',
      env: { VITEST_MAX_PARALLEL: '6' },
    });
  });

  it('registers "vitest" cancel key when vitestUnitCount > 0', () => {
    const setMetadata = jest.fn();
    const bk = { setMetadata } as unknown as BuildkiteClient;
    registerCancelKeys(bk, {
      unitCount: 1,
      vitestUnitCount: 2,
      integrationCount: 0,
      functionalGroups: [],
    });
    expect(setMetadata).toHaveBeenCalledWith(
      'cancel_on_gate_failure_batch:test_groups',
      JSON.stringify(['jest', 'vitest'])
    );
  });
});
