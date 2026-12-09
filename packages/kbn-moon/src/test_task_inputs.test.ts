/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { REPO_ROOT } from '@kbn/repo-info';
import { getAffectedMoonJestTargets } from './query_projects';

const moon = path.join(REPO_ROOT, 'node_modules/.bin/moon');

describe('Moon Jest task inputs', () => {
  let fixtureRoot: string;
  const originalMoonWorkspaceRoot = process.env.MOON_WORKSPACE_ROOT;

  const write = (relativePath: string, contents: string): void => {
    const filePath = path.join(fixtureRoot, relativePath);
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, contents);
  };

  const affectedProjects = (tag: string, changedFile: string, downstream = 'none'): string[] => {
    const args = ['query', 'tasks', '--tags', `^${tag}$`, '--affected'];
    if (downstream !== 'none') args.push('--downstream', downstream);
    const result = execFileSync(moon, args, {
      cwd: fixtureRoot,
      encoding: 'utf8',
      input: JSON.stringify({ files: [changedFile] }),
      env: { ...process.env, CI: 'true' },
    });
    return Object.keys((JSON.parse(result) as { tasks: Record<string, object> }).tasks).sort();
  };

  beforeAll(() => {
    fixtureRoot = mkdtempSync(path.join(tmpdir(), 'kbn-moon-jest-inputs-'));
    process.env.MOON_WORKSPACE_ROOT = fixtureRoot;
    write(
      '.moon/workspace.yml',
      `projects:
  sources:
    leaf: leaf
    middle: middle
    app: app
    jest-tooling: jest-tooling
    scout-tooling: scout-tooling
    scout-helper: scout-helper
    '@kbn/scout': scout
vcs:
  client: git
  defaultBranch: main
pipeline:
  installDependencies: false
  syncWorkspace: false
  syncProjectDependencies: false
  syncProjects: false
`
    );
    write('.moon/toolchains.yml', 'node: {}\n');
    mkdirSync(path.join(fixtureRoot, '.moon/tasks'));
    for (const task of [
      'node.yml',
      'jest-unit-tests.yml',
      'jest-integration-tests.yml',
      'scout-tests.yml',
      'test-helper.yml',
    ]) {
      copyFileSync(
        path.join(REPO_ROOT, '.moon/tasks', task),
        path.join(fixtureRoot, '.moon/tasks', task)
      );
    }
    for (const [id, dependency] of [
      ['leaf', null],
      ['middle', 'leaf'],
      ['app', 'middle, scout-helper'],
    ] as const) {
      write(
        `${id}/moon.yml`,
        `id: ${id}
language: typescript
toolchains:
  default: node
dependsOn: ${dependency ? `[${dependency}]` : '[]'}
tags: [jest-unit-tests, jest-integration-tests, scout-tests]
`
      );
      write(`${id}/jest.config.js`, 'module.exports = {};\n');
      write(`${id}/jest.integration.config.js`, 'module.exports = {};\n');
      write(`${id}/test/scout/ui/playwright.config.ts`, 'export default {};\n');
      write(`${id}/index.ts`, `export const ${id} = 1;\n`);
      write(`${id}/index.test.ts`, `it('${id}', () => {});\n`);
    }
    write('leaf/__fixtures__/data.json', '{}\n');
    write('leaf/docs/README.md', '# leaf\n');
    write('leaf/docs/README.mdx', '# leaf\n');
    write('leaf/template/README.md.ejs', '# <%= name %>\n');
    write('leaf/server/notes.md', '# notes\n');
    write('leaf/public/flyout_v2/panel.test.tsx', "it('panel', () => {});\n");
    write('leaf/integration_tests/panel.test.tsx', "it('integration panel', () => {});\n");
    write('leaf/integration_tests_extra/panel.test.tsx', "it('integration panel', () => {});\n");
    write('leaf/integration_tests/panel.spec.ts', "test('integration panel', () => {});\n");
    write('leaf/server/jest.config.js', 'module.exports = {};\n');
    write('leaf/integration_tests/nested/jest.integration.config.js', 'module.exports = {};\n');
    write('leaf/test/scout/ui/fixtures/shared.ts', 'export const helper = 1;\n');
    write('leaf/test/scout/ui/tests/local.spec.ts', "test('local', () => {});\n");
    write(
      'scout/moon.yml',
      `id: '@kbn/scout'
language: typescript
toolchains:
  default: node
`
    );
    write('scout/index.ts', 'export const scout = 1;\n');
    write(
      'jest-tooling/moon.yml',
      `id: jest-tooling
language: javascript
toolchains:
  default: node
workspace:
  inheritedTasks:
    include: []
tasks:
  hash:
    command: 'true'
    inputs: ['**/*']
`
    );
    write('jest-tooling/runner.js', 'module.exports = {};\n');
    write(
      'scout-tooling/moon.yml',
      `id: scout-tooling
language: javascript
toolchains:
  default: node
workspace:
  inheritedTasks:
    include: []
tasks:
  hash:
    command: 'true'
    inputs: ['**/*']
`
    );
    write('scout-tooling/runner.js', 'module.exports = {};\n');
    write(
      'scout-helper/moon.yml',
      `id: scout-helper
language: typescript
toolchains:
  default: node
tags: [test-helper]
`
    );
    write('scout-helper/helper.ts', 'export const scoutHelper = 1;\n');
    write(
      'scripts/moon_scout_manifests.js',
      `const fs = require('fs');
const path = require('path');
for (const cfg of process.argv.slice(2)) {
  const dir = path.dirname(path.dirname(cfg));
  const cat = path.basename(path.dirname(cfg));
  const out = path.join(dir, '.meta', cat, 'standard.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ cfg }));
}
`
    );
    write(
      'scripts/moon_jest.js',
      `const fs = require('fs');
fs.appendFileSync(process.env.MOON_FIXTURE_OUTPUT, process.env.MOON_PROJECT_SOURCE + '\\n');
if (process.env.MOON_FIXTURE_ARGS_OUTPUT) fs.appendFileSync(process.env.MOON_FIXTURE_ARGS_OUTPUT, JSON.stringify(process.argv.slice(2)) + '\\n');
`
    );
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: fixtureRoot });
    execFileSync('git', ['add', '.'], { cwd: fixtureRoot });
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Moon Fixture',
        '-c',
        'user.email=moon@example.com',
        'commit',
        '-qm',
        'fixture',
      ],
      { cwd: fixtureRoot }
    );
  });

  afterAll(() => {
    if (originalMoonWorkspaceRoot === undefined) {
      delete process.env.MOON_WORKSPACE_ROOT;
    } else {
      process.env.MOON_WORKSPACE_ROOT = originalMoonWorkspaceRoot;
    }
    if (fixtureRoot) rmSync(fixtureRoot, { recursive: true, force: true });
  });

  it('selects downstream tests when a shared fixture changes', () => {
    expect(affectedProjects('jest-unit-tests', 'leaf/__fixtures__/data.json')).toEqual(['leaf']);
    expect(affectedProjects('jest-unit-tests', 'leaf/__fixtures__/data.json', 'deep')).toEqual([
      'app',
      'leaf',
      'middle',
    ]);
    expect(affectedProjects('jest-integration-tests', 'leaf/__fixtures__/data.json')).toEqual([
      'leaf',
    ]);
    expect(
      affectedProjects('jest-integration-tests', 'leaf/__fixtures__/data.json', 'deep')
    ).toEqual(['app', 'leaf', 'middle']);
  });

  it('keeps nested docs in the owning project unit tests only', () => {
    for (const doc of ['leaf/docs/README.md', 'leaf/docs/README.mdx', 'leaf/server/notes.md']) {
      expect(affectedProjects('jest-unit-tests', doc, 'deep')).toEqual(['leaf']);
      expect(affectedProjects('jest-integration-tests', doc, 'deep')).toEqual([]);
      expect(affectedProjects('scout-tests', doc, 'deep')).toEqual([]);
    }
  });

  it('treats rendered README templates as source', () => {
    const template = 'leaf/template/README.md.ejs';
    expect(affectedProjects('jest-unit-tests', template, 'deep')).toEqual([
      'app',
      'leaf',
      'middle',
    ]);
    expect(affectedProjects('jest-integration-tests', template, 'deep')).toEqual([
      'app',
      'leaf',
      'middle',
    ]);
  });

  it('keeps a test-only change in its owning project', () => {
    expect(affectedProjects('jest-unit-tests', 'leaf/index.test.ts')).toEqual(['leaf']);
    expect(affectedProjects('jest-unit-tests', 'leaf/index.test.ts', 'deep')).toEqual(['leaf']);
    expect(affectedProjects('jest-integration-tests', 'leaf/index.test.ts', 'deep')).toEqual([]);
    expect(
      affectedProjects('jest-integration-tests', 'leaf/public/flyout_v2/panel.test.tsx', 'deep')
    ).toEqual([]);
    for (const testFile of [
      'leaf/integration_tests/panel.test.tsx',
      'leaf/integration_tests_extra/panel.test.tsx',
    ]) {
      expect(affectedProjects('jest-unit-tests', testFile, 'deep')).toEqual([]);
      expect(affectedProjects('jest-integration-tests', testFile, 'deep')).toEqual(['leaf']);
      expect(affectedProjects('scout-tests', testFile, 'deep')).toEqual([]);
    }
    expect(affectedProjects('scout-tests', 'leaf/integration_tests/panel.spec.ts', 'deep')).toEqual(
      []
    );
  });

  it('keeps nested Jest config changes in their owning runner', () => {
    const unitConfig = 'leaf/server/jest.config.js';
    expect(affectedProjects('jest-unit-tests', unitConfig, 'deep')).toEqual(['leaf']);
    expect(affectedProjects('jest-integration-tests', unitConfig, 'deep')).toEqual([]);
    expect(affectedProjects('scout-tests', unitConfig, 'deep')).toEqual([]);

    const integrationConfig = 'leaf/integration_tests/nested/jest.integration.config.js';
    expect(affectedProjects('jest-unit-tests', integrationConfig, 'deep')).toEqual([]);
    expect(affectedProjects('jest-integration-tests', integrationConfig, 'deep')).toEqual(['leaf']);
    expect(affectedProjects('scout-tests', integrationConfig, 'deep')).toEqual([]);
  });

  it('selects transitive consumers for a source change', () => {
    expect(affectedProjects('jest-unit-tests', 'leaf/index.ts', 'deep')).toEqual([
      'app',
      'leaf',
      'middle',
    ]);
  });

  it('selects downstream Scout projects for shared fixtures but not local specs', () => {
    expect(
      affectedProjects('scout-tests', 'leaf/test/scout/ui/fixtures/shared.ts', 'deep')
    ).toEqual(['app', 'leaf', 'middle']);
    expect(
      affectedProjects('scout-tests', 'leaf/test/scout/ui/tests/local.spec.ts', 'deep')
    ).toEqual(['leaf']);
    expect(
      affectedProjects('scout-tests', 'leaf/test/scout/.meta/ui/standard.json', 'deep')
    ).toEqual([]);
    expect(
      affectedProjects('jest-unit-tests', 'leaf/test/scout/.meta/ui/standard.json', 'deep')
    ).toEqual([]);
    expect(
      affectedProjects('jest-integration-tests', 'leaf/test/scout/.meta/ui/standard.json', 'deep')
    ).toEqual([]);
  });

  it('runs transitive consumers when downstream expansion is requested', async () => {
    const outputFile = path.join(fixtureRoot, 'selected.txt');
    const argsFile = path.join(fixtureRoot, 'args.txt');
    writeFileSync(outputFile, '');
    writeFileSync(argsFile, '');
    const targets = await getAffectedMoonJestTargets({
      changedFilesJson: JSON.stringify({ files: ['leaf/index.ts'] }),
      downstream: 'deep',
      workspaceRoot: fixtureRoot,
    });
    const before = execFileSync(
      moon,
      [
        'run',
        ...targets,
        '--concurrency',
        '1',
        '--summary',
        'detailed',
        '--',
        '-u',
        'example.test.ts',
      ],
      {
        cwd: fixtureRoot,
        encoding: 'utf8',
        env: {
          ...process.env,
          MOON_FIXTURE_OUTPUT: outputFile,
          MOON_FIXTURE_ARGS_OUTPUT: argsFile,
        },
      }
    );
    expect(readFileSync(outputFile, 'utf8').trim().split('\n').sort()).toEqual([
      'app',
      'leaf',
      'middle',
    ]);
    const forwarded = readFileSync(argsFile, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as string[]);
    expect(forwarded).toHaveLength(3);
    forwarded.forEach((args) => {
      expect(args.slice(args.indexOf('--') + 1)).toEqual(['-u', 'example.test.ts']);
    });

    write('leaf/index.ts', 'export const leaf = 2;\n');
    const after = execFileSync(moon, ['run', 'app:jest', '--summary', 'detailed'], {
      cwd: fixtureRoot,
      encoding: 'utf8',
      env: { ...process.env, MOON_FIXTURE_OUTPUT: outputFile },
    });
    const appHash = (output: string) =>
      output
        .replace(/\x1B\[[0-9;]*[A-Za-z]/g, '')
        .match(/RunTask\(app:jest\) \([^)]*, ([^,\s)]+)\)/)?.[1];
    expect(appHash(before)).toBeDefined();
    expect(appHash(after)).toBeDefined();
    expect(appHash(after)).not.toBe(appHash(before));
  });

  it('caches and hydrates scoutManifests outputs while scoping upstream invalidation', () => {
    const taskSummaryLine = (output: string, target: string) =>
      output
        .replace(/\x1B\[[0-9;]*[A-Za-z]/g, '')
        .split('\n')
        .find((line) => line.includes(`RunTask(${target})`));
    const taskHash = (output: string, target: string) =>
      taskSummaryLine(output, target)?.match(/\([^)]*, ([^,\s)]+)\)/)?.[1];

    const first = execFileSync(moon, ['run', ':scoutManifests', '--summary', 'detailed'], {
      cwd: fixtureRoot,
      encoding: 'utf8',
    });
    const leafMeta = path.join(fixtureRoot, 'leaf/test/scout/.meta/ui/standard.json');
    expect(readFileSync(leafMeta, 'utf8')).toContain('leaf/test/scout/ui/playwright.config.ts');

    // Hydrates missing .meta files from cache without re-running tasks.
    rmSync(path.join(fixtureRoot, 'leaf/test/scout/.meta'), { recursive: true, force: true });
    const hydrated = execFileSync(moon, ['run', ':scoutManifests', '--summary', 'detailed'], {
      cwd: fixtureRoot,
      encoding: 'utf8',
    });
    expect(taskSummaryLine(hydrated, 'leaf:scoutManifests')).toContain('cached');
    expect(readFileSync(leafMeta, 'utf8')).toContain('leaf/test/scout/ui/playwright.config.ts');

    // Non-fixture product source change invalidates only owning project manifest, keeping downstream cached.
    const middleBeforeSourceChange = taskHash(first, 'middle:scoutManifests');
    const appBeforeSourceChange = taskHash(first, 'app:scoutManifests');
    write('leaf/index.ts', 'export const leaf = 3;\n');
    const afterSourceChange = execFileSync(
      moon,
      ['run', ':scoutManifests', '--summary', 'detailed'],
      { cwd: fixtureRoot, encoding: 'utf8' }
    );
    expect(taskHash(afterSourceChange, 'leaf:scoutManifests')).not.toBe(
      taskHash(first, 'leaf:scoutManifests')
    );
    expect(taskHash(afterSourceChange, 'middle:scoutManifests')).toBe(middleBeforeSourceChange);
    expect(taskHash(afterSourceChange, 'app:scoutManifests')).toBe(appBeforeSourceChange);

    // Shared Scout fixture change invalidates downstream consumer manifests.
    write('leaf/test/scout/ui/fixtures/shared.ts', 'export const helper = 2;\n');
    const afterFixtureChange = execFileSync(
      moon,
      ['run', ':scoutManifests', '--summary', 'detailed'],
      { cwd: fixtureRoot, encoding: 'utf8' }
    );
    expect(taskHash(afterFixtureChange, 'middle:scoutManifests')).not.toBe(
      middleBeforeSourceChange
    );
    expect(taskHash(afterFixtureChange, 'app:scoutManifests')).not.toBe(appBeforeSourceChange);

    // test-helper package change invalidates direct consumer (app) without invalidating middle.
    const middleBeforeHelperChange = taskHash(afterFixtureChange, 'middle:scoutManifests');
    const appBeforeHelperChange = taskHash(afterFixtureChange, 'app:scoutManifests');
    write('scout-helper/helper.ts', 'export const scoutHelper = 2;\n');
    const afterHelperChange = execFileSync(
      moon,
      ['run', ':scoutManifests', '--summary', 'detailed'],
      { cwd: fixtureRoot, encoding: 'utf8' }
    );
    expect(taskHash(afterHelperChange, 'middle:scoutManifests')).toBe(middleBeforeHelperChange);
    expect(taskHash(afterHelperChange, 'app:scoutManifests')).not.toBe(appBeforeHelperChange);
  });
});
