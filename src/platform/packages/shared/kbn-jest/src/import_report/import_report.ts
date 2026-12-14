/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Path from 'path';

/** What the import report runtime (`create_import_report_runtime.js`) writes for one test file. */
export interface ImportRecord {
  testPath: string;
  /** [module path, path of the module that first loaded it or null for setup and test files], in load order */
  modules: Array<[string, string | null]>;
}

export interface TestFileImports {
  testFile: string;
  modules: number;
  packages: Record<string, number>;
}

export interface PackageImports {
  name: string;
  /** modules from this package, summed over all test files */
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

/** Maps a repo file to the id of the Kibana module that owns it, if any. */
export type FindKibanaModuleId = (path: string) => string | undefined;

const NODE_MODULES = `${Path.sep}node_modules${Path.sep}`;

/**
 * Names the package a loaded module belongs to: the npm package for files in node_modules
 * (the innermost one when node_modules are nested), the Kibana module id for repo files, and
 * the first two directories of the repo-relative path for repo files outside any module.
 */
export const getPackageName = (
  path: string,
  repoRoot: string,
  findKibanaModuleId: FindKibanaModuleId
): string => {
  const nodeModulesIndex = path.lastIndexOf(NODE_MODULES);
  if (nodeModulesIndex !== -1) {
    const [scopeOrName, name] = path.slice(nodeModulesIndex + NODE_MODULES.length).split(Path.sep);
    return scopeOrName.startsWith('@') ? `${scopeOrName}/${name}` : scopeOrName;
  }

  const kibanaModuleId = findKibanaModuleId(path);
  if (kibanaModuleId) {
    return kibanaModuleId;
  }

  const repoRelative = Path.relative(repoRoot, path);
  return repoRelative.startsWith('..') ? path : repoRelative.split(Path.sep).slice(0, 2).join('/');
};

/** Counts the modules each test file loaded, overall and per package, and per package over all test files. */
export const createImportReport = (
  records: readonly ImportRecord[],
  repoRoot: string,
  getPackage: (path: string) => string
): ImportReport => {
  const packages = new Map<string, PackageImports>();
  let modules = 0;

  const testFiles = records.map(({ testPath, modules: loaded }): TestFileImports => {
    const counts: Record<string, number> = {};
    for (const [path] of loaded) {
      const name = getPackage(path);
      counts[name] = (counts[name] ?? 0) + 1;
    }

    for (const [name, count] of Object.entries(counts)) {
      const stats = packages.get(name) ?? { name, modules: 0, testFiles: 0 };
      stats.modules += count;
      stats.testFiles += 1;
      packages.set(name, stats);
    }

    modules += loaded.length;
    return {
      testFile: Path.relative(repoRoot, testPath),
      modules: loaded.length,
      packages: counts,
    };
  });

  return {
    modules,
    testFiles: testFiles.sort((a, b) => b.modules - a.modules),
    packages: [...packages.values()].sort((a, b) => b.modules - a.modules),
  };
};

/**
 * For each test file that loaded `packageName`, follows the first module of that package back to
 * the test file or setup file that started the import, and groups test files sharing the same
 * chain. Chains that start at the test file leave it out, so test files can share them.
 */
export const findImportChains = (
  records: readonly ImportRecord[],
  packageName: string,
  repoRoot: string,
  getPackage: (path: string) => string
): ImportChain[] => {
  const chains = new Map<string, ImportChain>();

  for (const { testPath, modules } of records) {
    const first = modules.find(([path]) => getPackage(path) === packageName);
    if (!first) {
      continue;
    }

    const parents = new Map(modules);
    const chain: string[] = [];
    for (
      let path: string | null | undefined = first[0];
      path && path !== testPath;
      path = parents.get(path)
    ) {
      chain.unshift(Path.relative(repoRoot, path));
    }

    const key = chain.join('\n');
    const group = chains.get(key) ?? { chain, testFiles: [] };
    group.testFiles.push(Path.relative(repoRoot, testPath));
    chains.set(key, group);
  }

  return [...chains.values()].sort((a, b) => b.testFiles.length - a.testFiles.length);
};
