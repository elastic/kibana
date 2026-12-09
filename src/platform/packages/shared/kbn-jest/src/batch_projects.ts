/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { promises as fs } from 'fs';
import { basename, dirname, join, relative, sep } from 'path';
import { REPO_ROOT } from '@kbn/repo-info';
import { parseShardAnnotation } from './shard_config';

export const DEFAULT_BATCH_MAX_SIZE = 60;
export const BATCH_PROJECTS_MAP_ENV = 'KBN_JEST_PROJECTS_MAP_PATH';
export const SKIP_CHECKPOINT_ENV = 'KBN_JEST_SKIP_CHECKPOINT';

export interface BatchFailedTest {
  fullName: string;
  filePath: string;
  failureMessage: string;
}

export interface BatchProjectsMap {
  /** Absolute test file path -> REPO_ROOT-relative config path */
  testFileToConfig: Record<string, string>;
  /** Ordered REPO_ROOT-relative config paths included in this batch */
  configs: string[];
}

export interface BatchConfigOutcome {
  /** REPO_ROOT-relative config path */
  config: string;
  code: number;
  durationMs: number;
  failedTests: BatchFailedTest[];
}

export interface BatchResultsFile {
  outcomes: BatchConfigOutcome[];
}

export interface BatchOptions {
  enabled: boolean;
  maxBatchSize: number;
}

export interface BatchPartition {
  standalone: string[];
  batches: string[][];
}

export interface GeneratedBatchConfig {
  dir: string;
  configPath: string;
  mapPath: string;
  resultsPath: string;
  cleanup: () => Promise<void>;
}

/** Reads batching configuration from environment variables. */
export function parseBatchOptions(env: NodeJS.ProcessEnv = process.env): BatchOptions {
  const rawEnabled = env.JEST_BATCH_PROJECTS?.toLowerCase();
  const enabled = rawEnabled !== 'false' && rawEnabled !== '0';

  const parsedMax = parseInt(env.JEST_BATCH_MAX_SIZE || String(DEFAULT_BATCH_MAX_SIZE), 10);
  const maxBatchSize =
    Number.isFinite(parsedMax) && parsedMax >= 2 ? parsedMax : DEFAULT_BATCH_MAX_SIZE;

  return { enabled, maxBatchSize };
}

// Jest only reads GlobalConfig options from the root config and ignores them on projects[] entries.
const UNSUPPORTED_BATCH_CONFIG_PATTERN =
  /\b(?:projects|testTimeout|globalSetup|globalTeardown|testSequencer|workerIdleMemoryLimit|maxWorkers|forceExit)\s*:/;

/**
 * Checks whether a Jest config file declares `projects` or custom GlobalConfig options that
 * Jest ignores on individual `projects[]` entries.
 */
export async function hasNestedProjects(configPath: string): Promise<boolean> {
  try {
    const content = await fs.readFile(configPath, 'utf8');
    return UNSUPPORTED_BATCH_CONFIG_PATTERN.test(content);
  } catch {
    return false;
  }
}

/**
 * Partitions Jest configs into standalone runs and `--projects` batches.
 *
 * Sharded configs, non-unit configs (e.g. integration), and configs that declare `projects` or
 * custom GlobalConfig overrides stay standalone. Remaining unit configs are distributed round-robin
 * into balanced batches when at least two configs are eligible and `maxParallel > 1`.
 */
export async function partitionBatchableConfigs(
  configs: string[],
  maxParallel: number,
  options: BatchOptions
): Promise<BatchPartition> {
  if (!options.enabled || maxParallel <= 1 || configs.length < 2) {
    return { standalone: [...configs], batches: [] };
  }

  const standalone: string[] = [];
  const batchable: string[] = [];

  for (const entry of configs) {
    const { config: cleanConfig, shard } = parseShardAnnotation(entry);
    if (shard || basename(cleanConfig) !== 'jest.config.js') {
      standalone.push(entry);
      continue;
    }

    if (await hasNestedProjects(cleanConfig)) {
      standalone.push(entry);
      continue;
    }

    batchable.push(entry);
  }

  if (batchable.length < 2) {
    return { standalone: [...configs], batches: [] };
  }

  // Round-robin into balanced buckets so slow-first ordered configs spread evenly across batches.
  const batchCount = Math.ceil(batchable.length / options.maxBatchSize);
  const buckets: string[][] = Array.from({ length: batchCount }, () => []);
  for (let i = 0; i < batchable.length; i++) {
    buckets[i % batchCount].push(batchable[i]);
  }

  const batches: string[][] = [];
  for (const chunk of buckets) {
    if (chunk.length === 1) {
      standalone.push(chunk[0]);
    } else if (chunk.length > 1) {
      batches.push(chunk);
    }
  }

  return { standalone, batches };
}

/** Maps a test file path back to its owning REPO_ROOT-relative Jest config path. */
export function resolveConfigForTestFile(
  testFilePath: string,
  map: BatchProjectsMap,
  repoRoot: string = REPO_ROOT
): string | undefined {
  const direct = map.testFileToConfig[testFilePath];
  if (direct) {
    return direct;
  }

  // Fallback for dynamically matched files: pick the config whose directory is the longest prefix.
  const relTestFile = relative(repoRoot, testFilePath);
  let bestConfig: string | undefined;
  let bestDirLen = -1;

  for (const relConfig of map.configs) {
    const configDir = dirname(relConfig);
    const prefix = configDir === '.' ? '' : `${configDir}${sep}`;
    if (prefix === '' || relTestFile.startsWith(prefix)) {
      if (configDir.length > bestDirLen) {
        bestDirLen = configDir.length;
        bestConfig = relConfig;
      }
    }
  }

  return bestConfig;
}

/** Generates a temporary root Jest config combining `batchConfigs` via `projects`. */
export async function createProjectsBatchConfig(
  batchConfigs: string[],
  testFilesByConfig: Map<string, string[]>,
  batchIndex: number
): Promise<GeneratedBatchConfig> {
  const batchRoot = join(REPO_ROOT, 'data/jest-cache');
  await fs.mkdir(batchRoot, { recursive: true });
  const dir = await fs.mkdtemp(join(batchRoot, `kibana-jest-batch-${batchIndex}-`));
  const mapPath = join(dir, 'batch_map.json');
  const resultsPath = join(dir, 'batch_results.json');
  const configPath = join(dir, 'jest.config.js');

  const testFileToConfig: Record<string, string> = {};
  const relConfigs: string[] = [];

  for (const absConfig of batchConfigs) {
    const relConfig = relative(REPO_ROOT, absConfig);
    relConfigs.push(relConfig);
    const files = testFilesByConfig.get(absConfig) ?? [];
    for (const file of files) {
      testFileToConfig[file] = relConfig;
    }
  }

  const batchMap: BatchProjectsMap = {
    testFileToConfig,
    configs: relConfigs,
  };
  await fs.writeFile(mapPath, JSON.stringify(batchMap), 'utf8');

  const presetPath = join(REPO_ROOT, 'src/platform/packages/shared/kbn-jest/jest-preset.js');
  const batchReporterPath = join(
    REPO_ROOT,
    'src/platform/packages/shared/kbn-jest/src/batch_results_reporter.ts'
  );
  const cacheDirectory = join(REPO_ROOT, 'data/jest-cache');

  const configSource = `const preset = require(${JSON.stringify(presetPath)});
module.exports = {
  rootDir: ${JSON.stringify(REPO_ROOT)},
  cacheDirectory: ${JSON.stringify(cacheDirectory)},
  ...(preset.testTimeout !== undefined ? { testTimeout: preset.testTimeout } : {}),
  ...(preset.testResultsProcessor ? { testResultsProcessor: preset.testResultsProcessor } : {}),
  workerIdleMemoryLimit: '1536MB',
  reporters: [
    ...(preset.reporters || ['default']),
    [${JSON.stringify(batchReporterPath)}, { mapPath: ${JSON.stringify(mapPath)}, resultsPath: ${JSON.stringify(resultsPath)} }],
  ],
  projects: ${JSON.stringify(batchConfigs, null, 2)},
};
`;

  await fs.writeFile(configPath, configSource, 'utf8');

  return {
    dir,
    configPath,
    mapPath,
    resultsPath,
    cleanup: async () => {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    },
  };
}
