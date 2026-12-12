/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { REPO_ROOT } from '@kbn/repo-info';

export const SHARD_ANNOTATION_SEP = '||shard=';

export type ShardMap = Record<string, number>;

export interface ShardAnnotation {
  config: string;
  shard?: string;
}

let cachedShardMap: ShardMap | undefined;

/** Reads and caches `.buildkite/sharded_vitest_configs.json`, returning `{}` if absent. */
export const loadShardConfig = (): ShardMap => {
  if (cachedShardMap !== undefined) {
    return cachedShardMap;
  }

  try {
    const jsonPath = resolve(REPO_ROOT, '.buildkite', 'sharded_vitest_configs.json');
    cachedShardMap = JSON.parse(readFileSync(jsonPath, 'utf8')) as ShardMap;
  } catch {
    cachedShardMap = {};
  }

  return cachedShardMap;
};

/** Clears the cached shard map (for unit tests). */
export const resetShardConfigCache = (): void => {
  cachedShardMap = undefined;
};

/** Splits `path/vitest.config.ts||shard=1/2` into `{ config, shard }`. */
export const parseShardAnnotation = (name: string): ShardAnnotation => {
  const idx = name.indexOf(SHARD_ANNOTATION_SEP);
  if (idx === -1) {
    return { config: name };
  }
  return {
    config: name.slice(0, idx),
    shard: name.slice(idx + SHARD_ANNOTATION_SEP.length),
  };
};

/** Appends a `||shard=i/N` annotation to a config path. */
export const annotateConfigWithShard = (config: string, shard: string): string =>
  `${config}${SHARD_ANNOTATION_SEP}${shard}`;

/** Expands config paths listed in `shardMap` into `i/N` shard-annotated entries. */
export const expandShardedConfigs = (configs: string[], shardMap: ShardMap): string[] => {
  const expanded: string[] = [];

  for (const config of configs) {
    const { config: cleanConfig, shard: existingShard } = parseShardAnnotation(config);
    if (existingShard) {
      expanded.push(config);
      continue;
    }

    const shardCount = shardMap[cleanConfig];
    if (shardCount && shardCount > 1) {
      for (let i = 1; i <= shardCount; i += 1) {
        expanded.push(annotateConfigWithShard(cleanConfig, `${i}/${shardCount}`));
      }
    } else {
      expanded.push(config);
    }
  }

  return expanded;
};

/** Returns the configured shard count for a config path, or `undefined` if not sharded. */
export const getShardCountForConfig = (configPath: string): number | undefined => {
  const shardMap = loadShardConfig();
  const relPath = relative(REPO_ROOT, configPath);
  return shardMap[relPath] ?? shardMap[configPath];
};
