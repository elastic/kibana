/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { REPO_ROOT } from '@kbn/repo-info';
import { parse } from 'yaml';
import { getAffectedMoonJestTargets } from './query_projects';

const moon = path.join(REPO_ROOT, 'node_modules/.bin/moon');

describe('Moon test task inputs', () => {
  let fixtureRoot: string;
  const originalMoonWorkspaceRoot = process.env.MOON_WORKSPACE_ROOT;

  const write = (relativePath: string, contents: string): void => {
    const filePath = path.join(fixtureRoot, relativePath);
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, contents);
  };

  const queryAffectedTasks = (files: string[], filters: string[]) => {
    const result = execFileSync(moon, ['query', 'tasks', '--affected', ...filters], {
      cwd: fixtureRoot,
      encoding: 'utf8',
      input: JSON.stringify({ files }),
      env: { ...process.env, CI: 'true' },
    });
    return JSON.parse(result) as {
      tasks: Record<string, Record<string, object>>;
      options: { affected: { tasks?: Record<string, object> } };
    };
  };

  const affectedTasks = (tag: string, changedFile: string, downstream = 'none') =>
    queryAffectedTasks([changedFile], ['--tags', `^${tag}$`, '--downstream', downstream]).tasks;

  const affectedProjects = (tag: string, changedFile: string, downstream = 'none'): string[] =>
    Object.keys(affectedTasks(tag, changedFile, downstream)).sort();

  beforeAll(() => {
    // Moon compares the workspace root with the canonical working directory.
    fixtureRoot = realpathSync(mkdtempSync(path.join(tmpdir(), 'kbn-moon-test-inputs-')));
    process.env.MOON_WORKSPACE_ROOT = fixtureRoot;
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: fixtureRoot });
    write(
      '.moon/workspace.yml',
      `projects:
  sources:
    apm: apm
    security: security
    downstream: downstream
    consumer: consumer
    leaf: leaf
    middle: middle
    app: app
    optimizer: optimizer
    browser: browser
    registry: registry
    ftr: .moon/projects/ftr
    kibana-buildkite: .buildkite
    jest-tooling: .moon/projects/jest-tooling
    '@kbn/scout': scout
vcs:
  client: git
  defaultBranch: main
experiments:
  asyncAffectedTracking: false
pipeline:
  installDependencies: false
  syncWorkspace: false
  syncProjectDependencies: false
  syncProjects: false
`
    );
    write('config/node.options', '');
    write('fleet_packages.json', '{}');
    write('.moon/toolchains.yml', 'node: {}\n');
    write('.buildkite/moon.yml', readFileSync(path.join(REPO_ROOT, '.buildkite/moon.yml'), 'utf8'));
    for (const project of ['ftr', 'jest-tooling']) {
      const config = `.moon/projects/${project}/moon.yml`;
      write(config, readFileSync(path.join(REPO_ROOT, config), 'utf8'));
    }
    mkdirSync(path.join(fixtureRoot, '.moon/tasks'));
    for (const task of [
      'all.yml',
      'ftr.yml',
      'jest-inputs.yml',
      'node.yml',
      'jest-unit-tests.yml',
      'jest-integration-tests.yml',
      'scout-tests.yml',
      'shared-browser.yml',
    ]) {
      copyFileSync(
        path.join(REPO_ROOT, '.moon/tasks', task),
        path.join(fixtureRoot, '.moon/tasks', task)
      );
    }
    write(
      '.moon/tasks/ftr-inputs.yml',
      `inheritedBy:
  tags: [ftr]
fileGroups:
  excludePrivateSolutions: ['!/apm/**/*', '!/security/**/*', '!/downstream/**/*']
`
    );
    for (const [id, group, dependencies] of [
      ['apm', 'observability', []],
      ['security', 'security', []],
      ['downstream', 'security', []],
      ['consumer', 'platform', ['downstream']],
    ] as const) {
      write(
        `${id}/moon.yml`,
        `id: ${id}
toolchains:
  default: node
tags: [private, group-${group}]
dependsOn: [${dependencies.join(', ')}]
`
      );
      write(`${id}/index.ts`, '');
    }
    write(
      '.buildkite/scripts/moon_ftr.ts',
      `require('node:fs').appendFileSync('workloads.txt', process.argv.slice(2).join(' ') + '\\n');`
    );
    for (const [id, dependencies] of [
      ['leaf', []],
      ['middle', ['leaf', 'optimizer']],
      ['app', ['middle', 'browser']],
    ] as const) {
      write(
        `${id}/moon.yml`,
        `id: ${id}
language: typescript
toolchains:
  default: node
dependsOn: [${dependencies.join(', ')}]
tags: [jest-unit-tests, jest-integration-tests, scout-tests${
          id === 'app' ? ', registry-publisher' : ''
        }]
`
      );
      write(`${id}/jest.config.js`, 'module.exports = {};\n');
      write(`${id}/jest.integration.config.js`, 'module.exports = {};\n');
      write(`${id}/test/scout/ui/playwright.config.ts`, 'export default {};\n');
      write(`${id}/index.ts`, `export const ${id} = 1;\n`);
      write(`${id}/index.test.ts`, `it('${id}', () => {});\n`);
    }
    write('leaf/__fixtures__/data.json', '{}\n');
    write('leaf/src/test/helpers.ts', 'export const helper = 1;\n');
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
    write('leaf/test/scout_custom/scope/.meta/ui/parallel.json', '{}\n');
    write(
      'optimizer/moon.yml',
      `id: optimizer
language: typescript
toolchains:
  default: node
tags: [jest-unit-tests, jest-integration-tests]
${readFileSync(path.join(REPO_ROOT, 'packages/kbn-rspack-optimizer/moon.extend.yml'), 'utf8')}`
    );
    write('optimizer/jest.config.js', 'module.exports = {};\n');
    write('optimizer/jest.integration.config.js', 'module.exports = {};\n');
    write('optimizer/limits.yml', '{}\n');
    write('optimizer/index.ts', 'export const optimizer = 1;\n');
    write(
      'browser/moon.yml',
      `id: browser
language: typescript
toolchains:
  default: node
tags: [shared-browser]
`
    );
    write('browser/index.tsx', 'export const browser = 1;\n');
    write('browser/kibana.jsonc', '{}\n');
    write('app/test/scout/api/playwright.config.ts', 'export default {};\n');
    write(
      'scout/moon.yml',
      `id: '@kbn/scout'
language: typescript
toolchains:
  default: node
`
    );
    write('scout/index.ts', 'export const scout = 1;\n');
    // A registry suite owned by leaf whose publisher, app, sits downstream of leaf.
    write(
      'registry/moon.yml',
      `id: registry
language: javascript
toolchains:
  default: node
workspace:
  inheritedTasks:
    include: []
tasks:
  leafRegistry:
    command: noop
    args: [leaf/test/scout/ui/playwright.config.ts]
    tags: [scout-tests]
    deps:
      - target: '#registry-publisher:test-source-upstream'
        cacheStrategy: hash
    inputs: ['/leaf/test/scout/ui/**/*', '/**/kibana.jsonc']
`
    );
    // Populate the real tooling task's explicit inputs before running Jest in the fixture.
    const tooling = execFileSync(moon, ['task', 'jest-tooling:hash', '--json'], {
      cwd: fixtureRoot,
      encoding: 'utf8',
    });
    const { inputFiles } = JSON.parse(tooling) as { inputFiles: Record<string, object> };
    for (const file of Object.keys(inputFiles)) {
      write(file, file === '.nvmrc' ? process.versions.node : '{}');
    }
    write(
      'scripts/moon_jest.js',
      `const fs = require('fs');
fs.appendFileSync(process.env.MOON_FIXTURE_OUTPUT, process.env.MOON_PROJECT_SOURCE + '\\n');
if (process.env.MOON_FIXTURE_ARGS_OUTPUT) fs.appendFileSync(process.env.MOON_FIXTURE_ARGS_OUTPUT, JSON.stringify(process.argv.slice(2)) + '\\n');
`
    );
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

  it.each(['package.json', 'pnpm-lock.yaml', '.nvmrc'])(
    'propagates a change to %s to every test runner',
    (file) => {
      const { tasks, options } = queryAffectedTasks([file], ['--downstream', 'direct']);
      expect(options.affected.tasks).toHaveProperty('ftr:shared');
      expect(tasks.ftr).toHaveProperty('platform');
      expect(Object.keys(tasks.app)).toEqual(
        expect.arrayContaining([
          'jest',
          'jestIntegrationConfigs',
          'scoutUiConfigs',
          'scoutApiConfigs',
        ])
      );
    }
  );

  describe('FTR', () => {
    const all = ['observability', 'platform', 'search', 'security', 'vectordb'];
    const affected = (...files: string[]): string[] => {
      const { tasks } = queryAffectedTasks(files, ['--project', '^ftr$', '--downstream', 'deep']);
      return Object.keys(tasks.ftr ?? {}).sort();
    };

    it('selects private solutions and keeps shared and unowned paths covered', () => {
      expect(affected('apm/index.ts', 'security/index.test.ts', 'leaf/README.md')).toEqual([
        'observability',
        'platform',
      ]);
      expect(affected('security/index.ts')).toEqual(['platform', 'security']);
      expect(affected('apm/index.ts', 'security/index.ts')).toEqual([
        'observability',
        'platform',
        'security',
      ]);
      expect(affected('apm/index.ts', 'apm_other/index.ts')).toEqual(all);
      expect(affected('apm/index.ts', 'leaf/index.ts')).toEqual(all);
      expect(affected('downstream/index.ts')).toEqual(all);
    });

    it('runs the same workload arguments as the affected task query', () => {
      const files = ['apm/index.ts', 'security/index.test.ts'];
      execFileSync(
        moon,
        [
          'run',
          'ftr:*',
          '--no-actions',
          '--concurrency',
          '1',
          '--upstream',
          'none',
          '--affected',
          '--stdin',
          '--include-relations',
          '--downstream',
          'deep',
          '--',
          '--list',
        ],
        {
          cwd: fixtureRoot,
          input: JSON.stringify({ files }),
          env: { ...process.env, CI: 'true' },
        }
      );
      expect(
        readFileSync(path.join(fixtureRoot, 'workloads.txt'), 'utf8').trim().split('\n').sort()
      ).toEqual(affected(...files).map((name) => `${name} --list`));
    });

    it('ignores Jest tests and their snapshots, including tests of the selector', () => {
      expect(
        affected(
          'leaf/index.test.ts',
          'leaf/__snapshots__/index.test.ts.snap',
          'leaf/integration_tests/__snapshots__/panel.test.tsx.snap',
          '.buildkite/scripts/pipelines/pull_request/__snapshots__/pipeline.scenarios.test.ts.snap',
          'leaf/public/flyout_v2/panel.test.tsx',
          'leaf/integration_tests/panel.test.tsx',
          'app/server.test.js',
          'app/server.test.mjs',
          '.buildkite/pipeline-utils/affected-packages/strategy_moon.test.ts',
          'leaf/src/test/helpers.ts'
        )
      ).toEqual([]);
    });

    it('ignores unrelated CI changes both alone and alongside private solution changes', () => {
      const files = [
        '.buildkite/pipeline-resource-definitions/evals/kibana-evals-daily.yml',
        '.buildkite/scripts/pipelines/static_checks/pipeline.ts',
        '.buildkite/scripts/steps/test/jest.sh',
        '.buildkite/scripts/steps/test/scout/test_run_builder.ts',
      ];
      expect(affected(...files)).toEqual([]);
      expect(affected(...files, 'apm/index.ts')).toEqual(['observability', 'platform']);
    });

    it.each([
      '.buildkite/pipeline-resource-definitions/kibana-pr.yml',
      '.buildkite/pipeline-utils/step-library/steps/pull_request_base.ts',
      '.buildkite/pipeline-utils/ci-stats/pick_test_group_run_order/selective_ftr.ts',
      '.buildkite/scripts/steps/test/pick_test_group_run_order.sh',
      '.buildkite/scripts/steps/test/ftr_configs.sh',
      '.buildkite/scripts/steps/functional/common.sh',
      '.buildkite/scripts/moon_ftr.ts',
      '.buildkite/scripts/common/setup_job_env.sh',
      '.buildkite/scripts/bootstrap.sh',
      '.buildkite/scripts/download_build_artifacts.sh',
      '.buildkite/scripts/setup_es_snapshot_cache.sh',
      '.buildkite/scripts/steps/build_kibana.sh',
    ])('keeps full coverage when %s changes alongside private code', (file) => {
      expect(affected('apm/index.ts', file)).toEqual(all);
    });

    it('ignores isolated tools before considering other affected sources', () => {
      const files = [
        'packages/kbn-dependency-ownership/src/rule.ts',
        'src/platform/packages/private/kbn-workflow-step-schema-cli/generated/index.json',
        'src/platform/packages/shared/kbn-cypress-config/index.ts',
      ];
      expect(affected(...files)).toEqual([]);
      expect(affected(...files, 'app/index.ts')).toEqual(all);
      expect(affected(...files, 'packages/kbn-dependency-ownership/kibana.jsonc')).toEqual(all);
    });

    it('ignores docs, ownership, Scout trees and optimizer limits', () => {
      expect(
        affected(
          'docs/extend/testing.md',
          'LICENSE.txt',
          'NOTICE.txt',
          'leaf/README.txt',
          'leaf/CHANGELOG.md',
          'CODEOWNERS',
          'x-pack/.i18nrc.json',
          '.i18nrc.json',
          'leaf/test/scout/ui/fixtures/shared.ts',
          'leaf/test/scout_custom/scope/.meta/ui/parallel.json',
          'packages/kbn-rspack-optimizer/limits.yml',
          'renovate.json',
          'README'
        )
      ).toEqual([]);
    });

    it.each([
      'app/index.ts',
      'leaf/__fixtures__/data.json',
      'scripts/unknown.js',
      'leaf/limits.yml',
      'app/logo.svg',
      'src/platform/packages/shared/kbn-scout/src/cli/index.ts',
      'src/platform/packages/private/kbn-jest-serializers/index.ts',
      'x-pack/platform/test/fleet_api_integration/apis/epm/__snapshots__/bulk_get_assets.snap',
      'leaf/__snapshots__/other.snap',
      '.buildkite/pipeline-utils/affected-packages/strategy_moon.ts',
    ])('keeps %s relevant alongside Jest edits', (file) => {
      expect(affected(file, 'leaf/index.test.ts')).toEqual(all);
    });

    it.each([
      '.buildkite/ftr-manifests/ftr_platform_stateful_configs.yml',
      '.buildkite/ftr-manifests/ftr_security_stateful_configs.yml',
      '.buildkite/scripts/steps/test/ftr_smart_retry.sh',
      'x-pack/platform/test/functional/__snapshots__/fixture.test.ts.snap',
      'config/serverless.yml',
      'fleet_packages.json',
      'app/moon.yml',
      'app/kibana.jsonc',
      'x-pack/platform/test/functional/apps/foo.test.ts',
      'src/platform/test/api_integration/foo.test.ts',
      'x-pack/solutions/security/test_suites/foo.test.ts',
    ])('propagates shared input %s to the FTR task', (file) => {
      expect(affected(file)).toEqual(all);
    });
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
    const toolingSnapshot =
      'src/platform/packages/shared/kbn-jest/src/__snapshots__/runner.test.ts.snap';
    expect(affectedProjects('jest-unit-tests', toolingSnapshot, 'deep')).toEqual([]);
    const snapshot = 'leaf/__snapshots__/index.test.ts.snap';
    expect(affectedProjects('jest-unit-tests', snapshot, 'deep')).toEqual(['leaf']);
    expect(affectedProjects('jest-integration-tests', snapshot, 'deep')).toEqual([]);
    expect(affectedProjects('scout-tests', snapshot, 'deep')).toEqual([]);
    expect(affectedProjects('jest-unit-tests', 'leaf/index.test.ts')).toEqual(['leaf']);
    expect(affectedProjects('jest-unit-tests', 'leaf/index.test.ts', 'deep')).toEqual(['leaf']);
    expect(affectedProjects('jest-integration-tests', 'leaf/index.test.ts', 'deep')).toEqual([]);
    expect(
      affectedProjects('jest-integration-tests', 'leaf/public/flyout_v2/panel.test.tsx', 'deep')
    ).toEqual([]);
    for (const testFile of [
      'leaf/integration_tests/panel.test.tsx',
      'leaf/integration_tests_extra/panel.test.tsx',
      'leaf/integration_tests/__snapshots__/panel.test.tsx.snap',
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

  it('keeps package-internal test helper changes in the owning project', () => {
    const helper = 'leaf/src/test/helpers.ts';
    expect(affectedProjects('jest-unit-tests', helper, 'deep')).toEqual(['leaf']);
    expect(affectedProjects('jest-integration-tests', helper, 'deep')).toEqual(['leaf']);
    expect(affectedProjects('scout-tests', helper, 'deep')).toEqual(['leaf']);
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
    ).toEqual(['app', 'leaf', 'middle', 'registry']);
    // The registry suite hashes the leaf UI suite it runs.
    expect(
      affectedProjects('scout-tests', 'leaf/test/scout/ui/tests/local.spec.ts', 'deep')
    ).toEqual(['leaf', 'registry']);
  });

  it('ignores generated Scout manifests for test execution', () => {
    const manifest = 'leaf/test/scout_custom/scope/.meta/ui/parallel.json';
    expect(affectedProjects('scout-tests', manifest, 'deep')).toEqual([]);
    expect(affectedProjects('jest-unit-tests', manifest, 'deep')).toEqual([]);
    expect(affectedProjects('jest-integration-tests', manifest, 'deep')).toEqual([]);
  });

  it('selects only the UI task for a browser-only dependency change', () => {
    const browser = affectedTasks('scout-tests', 'browser/index.tsx', 'deep');
    expect(Object.keys(browser.app)).toEqual(['scoutUiConfigs']);

    const server = affectedTasks('scout-tests', 'leaf/index.ts', 'deep');
    expect(Object.keys(server.app).sort()).toEqual(['scoutApiConfigs', 'scoutUiConfigs']);
  });

  it('selects a registry suite when a downstream publisher changes, without a cycle', () => {
    expect(Object.keys(affectedTasks('scout-tests', 'app/index.ts', 'deep').registry)).toEqual([
      'leafRegistry',
    ]);
    expect(affectedProjects('scout-tests', 'middle/index.ts', 'deep')).toContain('registry');
    expect(affectedProjects('scout-tests', 'browser/index.tsx', 'deep')).toContain('registry');
  });

  it('selects a registry suite when a plugin manifest drops its publisher dependency', () => {
    // An untagged project's manifest change stands in for a publisher that lost its tag.
    expect(Object.keys(affectedTasks('scout-tests', 'browser/kibana.jsonc').registry)).toEqual([
      'leafRegistry',
    ]);

    const { tasks } = parse(
      readFileSync(path.join(REPO_ROOT, '.moon/projects/registry-checks/moon.yml'), 'utf8')
    ) as { tasks: Record<string, { inputs: string[] }> };
    for (const { inputs } of Object.values(tasks)) {
      expect(inputs).toContain('/{examples,packages,src,x-pack}/**/kibana.jsonc');
    }
  });

  it('ignores the optimizer limits for tests but keeps downstream coverage for source', () => {
    for (const tag of ['scout-tests', 'jest-unit-tests', 'jest-integration-tests']) {
      expect(affectedProjects(tag, 'optimizer/limits.yml', 'deep')).toEqual([]);
      const projects =
        tag === 'scout-tests' ? ['app', 'middle', 'registry'] : ['app', 'middle', 'optimizer'];
      expect(affectedProjects(tag, 'optimizer/index.ts', 'deep')).toEqual(projects);
    }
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
});
