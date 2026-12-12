/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Path from 'node:path';

import { globbySync } from 'globby';

import { loadBuildkiteJson } from '../../load_buildkite_json.ts';
import { globsForSolutions, SHARD_ANNOTATION_SEP } from './jest_configs.ts';
import { getKibanaDir } from '#pipeline-utils';

const DISABLED_VITEST_CONFIGS = loadBuildkiteJson<
  typeof import('../../../disabled_vitest_configs.json')
>('disabled_vitest_configs.json');
const SHARDED_VITEST_CONFIGS = loadBuildkiteJson<
  typeof import('../../../sharded_vitest_configs.json')
>('sharded_vitest_configs.json');

const VITEST_TEST_GLOB = '**/*.{test,vitest}.{js,mjs,ts,tsx}';
const VITEST_TEST_IGNORE = [
  '**/node_modules/**',
  '**/integration_tests/**',
  '**/__fixtures__/**',
  '**/target/**',
  '**/dist/**',
];

/** Returns true when the Vitest config directory contains at least one unit test file. */
export function vitestConfigHasTests(configRelPath: string, rootDir = getKibanaDir()): boolean {
  const configDir = Path.dirname(Path.resolve(rootDir, configRelPath));
  const matches = globbySync([VITEST_TEST_GLOB], {
    cwd: configDir,
    ignore: VITEST_TEST_IGNORE,
    onlyFiles: true,
  });
  return matches.length > 0;
}

/**
 * Expands Vitest config entries listed in `.buildkite/sharded_vitest_configs.json`
 * into `||shard=i/N`-annotated entries.
 */
export function expandShardedVitestConfigs(
  configs: string[],
  shardMap: Record<string, number> = SHARDED_VITEST_CONFIGS as Record<string, number>
): string[] {
  const expanded: string[] = [];

  for (const config of configs) {
    const shardCount = shardMap[config];
    if (shardCount && shardCount > 1) {
      for (let i = 1; i <= shardCount; i += 1) {
        expanded.push(`${config}${SHARD_ANNOTATION_SEP}${i}/${shardCount}`);
      }
    } else {
      expanded.push(config);
    }
  }

  return expanded;
}

/**
 * Discover Vitest unit configs honoring `LIMIT_SOLUTIONS`, the disabled list,
 * empty-config filtering, and `.buildkite/sharded_vitest_configs.json` sharding.
 */
export function discoverVitestUnitConfigs(limitSolutions: string[] | undefined): string[] {
  const raw = globbySync(
    globsForSolutions(
      [
        '**/vitest.config.ts',
        '**/vitest.config.mts',
        '**/vitest.config.js',
        '**/vitest.config.mjs',
        '!**/__fixtures__/**',
        '!vitest.config.ts',
        '!vitest.config.mts',
        '!vitest.config.js',
        '!vitest.config.mjs',
      ],
      limitSolutions
    ),
    {
      cwd: getKibanaDir(),
      absolute: false,
      ignore: [...DISABLED_VITEST_CONFIGS, '**/node_modules/**'],
    }
  );

  return expandShardedVitestConfigs(raw.filter((config) => vitestConfigHasTests(config)));
}
