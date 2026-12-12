/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Fs from 'node:fs';
import { createRequire } from 'node:module';
import Path from 'node:path';

import { Minimatch } from 'minimatch';
import { getRepoFiles } from '@kbn/get-repo-files';
import { REPO_ROOT } from '@kbn/repo-info';

import { VITEST_TEST_EXCLUDE, VITEST_TEST_INCLUDE } from '../create_vitest_node_config';

export const VITEST_CONFIG_NAMES = [
  'vitest.config.ts',
  'vitest.config.mts',
  'vitest.config.js',
  'vitest.config.mjs',
] as const;

const VITEST_CONFIG_NAME_SET = new Set<string>(VITEST_CONFIG_NAMES);
const JEST_UNIT_CONFIG_NAME_SET = new Set<string>(['jest.config.js', 'jest.config.cjs']);

const INCLUDE_MATCHERS = VITEST_TEST_INCLUDE.map((pattern) => new Minimatch(pattern));
const EXCLUDE_MATCHERS = VITEST_TEST_EXCLUDE.map((pattern) => new Minimatch(pattern));

export interface VitestConfigWithTests {
  config: string;
  testFiles: string[];
}

export interface DuplicateVitestTestFile {
  testFile: string;
  configs: string[];
}

export interface JestVitestOverlap {
  testFile: string;
  vitestConfig: string;
  jestConfig: string;
}

export interface VitestConfigsSummary {
  configsWithTests: VitestConfigWithTests[];
  emptyConfigs: string[];
  duplicateTestFiles: DuplicateVitestTestFile[];
  jestVitestOverlaps: JestVitestOverlap[];
  allVitestConfigs: string[];
}

const normalizePosix = (filePath: string): string => filePath.split(Path.sep).join('/');

const isFixtureConfig = (repoRel: string): boolean =>
  /(?:^|\/)__fixtures__\//.test(normalizePosix(repoRel));

const matchesDefaultVitestRules = (relFromConfigDir: string): boolean => {
  const posixRel = normalizePosix(relFromConfigDir);
  if (posixRel.startsWith('..') || Path.isAbsolute(relFromConfigDir)) {
    return false;
  }
  if (!INCLUDE_MATCHERS.some((matcher) => matcher.match(posixRel))) {
    return false;
  }
  if (EXCLUDE_MATCHERS.some((matcher) => matcher.match(posixRel))) {
    return false;
  }
  return true;
};

/** Walks up from a test file or directory to locate the nearest `vitest.config.*` file. */
export const findVitestConfig = (startPath: string): string | undefined => {
  const absStart = Path.isAbsolute(startPath) ? startPath : Path.resolve(REPO_ROOT, startPath);
  if (/(?:^|\/)integration_tests\//.test(normalizePosix(absStart))) {
    return undefined;
  }

  let dir =
    Fs.existsSync(absStart) && Fs.statSync(absStart).isDirectory()
      ? absStart
      : Path.dirname(absStart);

  while (true) {
    for (const configName of VITEST_CONFIG_NAMES) {
      const candidate = Path.join(dir, configName);
      if (Fs.existsSync(candidate)) {
        return candidate;
      }
    }

    if (dir === REPO_ROOT || dir === Path.dirname(dir)) {
      return undefined;
    }
    dir = Path.dirname(dir);
  }
};

/** Collects test files matched by a single Vitest config path using filesystem discovery. */
export const getTestsForVitestConfig = (
  configAbsPath: string,
  allRepoTestFiles?: Iterable<string>
): string[] => {
  const configDir = Path.dirname(configAbsPath);
  const matched: string[] = [];

  if (allRepoTestFiles) {
    const prefix = `${configDir}${Path.sep}`;
    for (const testFile of allRepoTestFiles) {
      if (!testFile.startsWith(prefix)) {
        continue;
      }
      const rel = Path.relative(configDir, testFile);
      if (matchesDefaultVitestRules(rel)) {
        matched.push(testFile);
      }
    }
    return matched.sort();
  }

  const walk = (dir: string) => {
    let entries: Fs.Dirent[];
    try {
      entries = Fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (
        entry.name === 'node_modules' ||
        entry.name === 'integration_tests' ||
        entry.name === '__fixtures__' ||
        entry.name === 'target' ||
        entry.name === 'dist'
      ) {
        continue;
      }
      const fullPath = Path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        const rel = Path.relative(configDir, fullPath);
        if (matchesDefaultVitestRules(rel)) {
          matched.push(fullPath);
        }
      }
    }
  };

  walk(configDir);
  return matched.sort();
};

const getJestRootsForConfig = (jestConfigAbsPath: string): string[] => {
  const configDir = Path.dirname(jestConfigAbsPath);
  try {
    const requireFromConfig = createRequire(jestConfigAbsPath);
    const loaded = requireFromConfig(jestConfigAbsPath) as {
      rootDir?: string;
      roots?: string[];
    };
    const rootDir = loaded.rootDir ? Path.resolve(configDir, loaded.rootDir) : configDir;
    const roots =
      Array.isArray(loaded.roots) && loaded.roots.length > 0 ? loaded.roots : ['<rootDir>'];
    return roots.map((entry) => Path.resolve(entry.replace('<rootDir>', rootDir)));
  } catch {
    return [configDir];
  }
};

/**
 * Discovers Vitest configs in the repository (or validates an explicit config list),
 * resolves each config's matched test files, and checks for empty configs, duplicate
 * Vitest ownership, and Jest/Vitest overlap.
 */
export const getVitestConfigs = async (
  explicitConfigs?: string[]
): Promise<VitestConfigsSummary> => {
  const repoFiles = await getRepoFiles();
  const allTestFiles: string[] = [];
  const discoveredVitestConfigs: string[] = [];
  const discoveredJestConfigs: string[] = [];

  for (const { repoRel, abs } of repoFiles) {
    const base = Path.basename(repoRel);
    if (VITEST_CONFIG_NAME_SET.has(base) && !isFixtureConfig(repoRel)) {
      discoveredVitestConfigs.push(abs);
      continue;
    }
    if (JEST_UNIT_CONFIG_NAME_SET.has(base) && !isFixtureConfig(repoRel)) {
      discoveredJestConfigs.push(abs);
      continue;
    }
    if (INCLUDE_MATCHERS.some((matcher) => matcher.match(normalizePosix(repoRel)))) {
      allTestFiles.push(abs);
    }
  }

  const targetConfigs = explicitConfigs
    ? explicitConfigs.map((cfg) => (Path.isAbsolute(cfg) ? cfg : Path.resolve(REPO_ROOT, cfg)))
    : discoveredVitestConfigs.sort();

  const configsWithTests: VitestConfigWithTests[] = [];
  const emptyConfigs: string[] = [];
  const ownersByTestFile = new Map<string, string[]>();

  for (const configAbsPath of targetConfigs) {
    // Explicit configs may live inside __fixtures__ (e.g. negative canary configs),
    // so scan the config directory directly when explicitConfigs are passed.
    const testFiles = explicitConfigs
      ? getTestsForVitestConfig(configAbsPath)
      : getTestsForVitestConfig(configAbsPath, allTestFiles);

    if (testFiles.length === 0) {
      emptyConfigs.push(configAbsPath);
    } else {
      configsWithTests.push({ config: configAbsPath, testFiles });
      for (const testFile of testFiles) {
        const owners = ownersByTestFile.get(testFile) ?? [];
        owners.push(configAbsPath);
        ownersByTestFile.set(testFile, owners);
      }
    }
  }

  const duplicateTestFiles: DuplicateVitestTestFile[] = [];
  for (const [testFile, configs] of ownersByTestFile.entries()) {
    if (configs.length > 1) {
      duplicateTestFiles.push({ testFile, configs });
    }
  }

  // Check Jest/Vitest dual-ownership overlap only on full-repo discovery.
  const jestVitestOverlaps: JestVitestOverlap[] = [];
  if (!explicitConfigs && ownersByTestFile.size > 0) {
    const jestRoots = discoveredJestConfigs.map((jestConfig) => ({
      jestConfig,
      roots: getJestRootsForConfig(jestConfig),
    }));

    for (const [testFile, vitestOwners] of ownersByTestFile.entries()) {
      for (const { jestConfig, roots } of jestRoots) {
        if (roots.some((root) => testFile === root || testFile.startsWith(`${root}${Path.sep}`))) {
          jestVitestOverlaps.push({
            testFile,
            vitestConfig: vitestOwners[0],
            jestConfig,
          });
        }
      }
    }
  }

  return {
    configsWithTests,
    emptyConfigs,
    duplicateTestFiles,
    jestVitestOverlaps,
    allVitestConfigs: targetConfigs,
  };
};
