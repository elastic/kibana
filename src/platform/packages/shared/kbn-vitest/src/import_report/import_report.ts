/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Path from 'node:path';

export interface ImportRecord {
  testPath: string;
  modules: Array<[string, string | null]>;
}

export interface TestFileImports {
  testFile: string;
  modules: number;
  packages: Record<string, number>;
}

export interface PackageImports {
  name: string;
  modules: number;
  testFiles: number;
}

export interface ImportReport {
  modules: number;
  testFiles: TestFileImports[];
  packages: PackageImports[];
}

export interface ImportChain {
  chain: string[];
  testFiles: string[];
}

export type FindKibanaModuleId = (filePath: string) => string | undefined;

const NODE_MODULES = `${Path.sep}node_modules${Path.sep}`;

/** Maps a loaded module path to its npm package name, Kibana module ID, or repo-relative prefix. */
export const getPackageName = (
  filePath: string,
  repoRoot: string,
  findKibanaModuleId: FindKibanaModuleId
): string => {
  const nodeModulesIndex = filePath.lastIndexOf(NODE_MODULES);
  if (nodeModulesIndex !== -1) {
    const [scopeOrName, name] = filePath
      .slice(nodeModulesIndex + NODE_MODULES.length)
      .split(Path.sep);
    return scopeOrName.startsWith('@') ? `${scopeOrName}/${name}` : scopeOrName;
  }

  const kibanaModuleId = findKibanaModuleId(filePath);
  if (kibanaModuleId) {
    return kibanaModuleId;
  }

  const repoRelative = Path.relative(repoRoot, filePath);
  return repoRelative.startsWith('..')
    ? filePath
    : repoRelative.split(Path.sep).slice(0, 2).join('/');
};

/** Aggregates loaded module counts per test file and per package. */
export const createImportReport = (
  records: readonly ImportRecord[],
  repoRoot: string,
  getPackage: (filePath: string) => string
): ImportReport => {
  const packages = new Map<string, PackageImports>();
  let totalModules = 0;

  const testFiles = records.map(({ testPath, modules: loaded }): TestFileImports => {
    const counts: Record<string, number> = {};
    for (const [modPath] of loaded) {
      const name = getPackage(modPath);
      counts[name] = (counts[name] ?? 0) + 1;
    }

    for (const [name, count] of Object.entries(counts)) {
      const stats = packages.get(name) ?? { name, modules: 0, testFiles: 0 };
      stats.modules += count;
      stats.testFiles += 1;
      packages.set(name, stats);
    }

    totalModules += loaded.length;
    return {
      testFile: Path.relative(repoRoot, testPath),
      modules: loaded.length,
      packages: counts,
    };
  });

  return {
    modules: totalModules,
    testFiles: testFiles.sort((left, right) => right.modules - left.modules),
    packages: [...packages.values()].sort((left, right) => right.modules - left.modules),
  };
};

/** Finds grouped import chains explaining why `packageName` was loaded by test files. */
export const findImportChains = (
  records: readonly ImportRecord[],
  packageName: string,
  repoRoot: string,
  getPackage: (filePath: string) => string
): ImportChain[] => {
  const chains = new Map<string, ImportChain>();

  for (const { testPath, modules } of records) {
    const first = modules.find(([modPath]) => getPackage(modPath) === packageName);
    if (!first) {
      continue;
    }

    const parents = new Map(modules);
    const chain: string[] = [];
    for (
      let current: string | null | undefined = first[0];
      current && current !== testPath;
      current = parents.get(current)
    ) {
      chain.unshift(Path.relative(repoRoot, current));
    }

    const key = chain.join('\n');
    const group = chains.get(key) ?? { chain, testFiles: [] };
    group.testFiles.push(Path.relative(repoRoot, testPath));
    chains.set(key, group);
  }

  return [...chains.values()].sort((left, right) => right.testFiles.length - left.testFiles.length);
};
