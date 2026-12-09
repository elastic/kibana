/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { execFileSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';

import { REPO_ROOT } from '@kbn/repo-info';
import { getPackages } from '@kbn/repo-packages';

describe('FTR tooling exclusions', () => {
  const { fileGroups } = parse(
    readFileSync(path.join(REPO_ROOT, '.moon/projects/ftr/moon.yml'), 'utf8')
  ) as { fileGroups: { excludeTooling: string[] } };
  const packages = getPackages(REPO_ROOT);
  const tools = packages.filter(({ normalizedRepoRelativeDir }) =>
    fileGroups.excludeTooling.includes(`!/${normalizedRepoRelativeDir}/**/*`)
  );

  it('only excludes whole, existing dev tools outside the FTR framework and suites', () => {
    expect(tools.length).toBeGreaterThan(0);
    expect(
      tools.map(({ normalizedRepoRelativeDir }) => `!/${normalizedRepoRelativeDir}/**/*`).sort()
    ).toEqual([...fileGroups.excludeTooling].sort());
    for (const tool of tools) {
      expect(tool.isDevOnly()).toBe(true);
      expect(tool.name).not.toMatch(/@kbn\/test$|ftr|test-suites|journeys/);
    }
  });

  it('has no downstream consumers outside the excluded tools', () => {
    const files = tools.map(
      ({ normalizedRepoRelativeDir }) => `${normalizedRepoRelativeDir}/kibana.jsonc`
    );
    const result = execFileSync(
      path.join(REPO_ROOT, 'node_modules/.bin/moon'),
      ['query', 'projects', '--affected', '--downstream', 'deep'],
      {
        cwd: REPO_ROOT,
        input: JSON.stringify({ files }),
        encoding: 'utf8',
        env: { ...process.env, CI: 'true' },
        maxBuffer: 64 * 1024 * 1024,
      }
    );
    const { projects } = JSON.parse(result) as { projects: Array<{ id: string }> };
    expect(projects.map(({ id }) => id).sort()).toEqual(tools.map(({ name }) => name).sort());
  });

  it('keeps direct imports in FTR runtime code covered even if a graph edge is missing', () => {
    const imports = new Set<string>();
    for (const id of [
      '@kbn/test',
      '@kbn/ftr-common-functional-services',
      '@kbn/ftr-common-functional-ui-services',
    ]) {
      const pkg = packages.find(({ name }) => name === id);
      if (!pkg) throw new Error(`Missing FTR runtime package ${id}`);
      const files = globSync('**/*.{ts,tsx,js,jsx,mjs,cjs}', {
        cwd: pkg.directory,
        exclude: [
          '**/{node_modules,target,__snapshots__,__mocks__,__fixtures__}/**',
          '**/*.test.*',
        ],
      });
      for (const file of files) {
        const contents = readFileSync(path.join(pkg.directory, file), 'utf8');
        for (const [, name] of contents.matchAll(/['"](@kbn\/[\w-]+)(?:['"]|\/)/g)) {
          imports.add(name);
        }
      }
    }
    expect(tools.filter(({ name }) => imports.has(name)).map(({ name }) => name)).toEqual([]);
  });
});
