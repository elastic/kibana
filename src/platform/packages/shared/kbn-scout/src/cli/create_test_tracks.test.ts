/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScoutTestConfig, ScoutTestConfigStatsEntry } from '@kbn/scout-reporting';
import { ScoutTestConfigStats } from '@kbn/scout-reporting';
import type { ScoutTestChannel } from '@kbn/scout-info';
import { ScoutTestTarget } from '@kbn/scout-info';
import type { ToolingLog } from '@kbn/tooling-log';
import { findPackageForPath } from '@kbn/repo-packages';
import { TestTrack } from '../execution/test_track';
import {
  msToHuman,
  identifyTestLoads,
  buildTrack,
  combineShortLanes,
  type ScoutCIConfig,
  type ScoutCITestLoad,
} from './create_test_tracks';

jest.mock('@kbn/scout-reporting', () => {
  const actual = jest.requireActual('@kbn/scout-reporting');
  return {
    ...actual,
    testConfigs: {
      get all(): ScoutTestConfig[] {
        return mockTestConfigs;
      },
    },
  };
});

jest.mock('@kbn/repo-packages', () => ({
  findPackageForPath: jest.fn(),
}));

const mockFindPackageForPath = findPackageForPath as jest.Mock;

let mockTestConfigs: ScoutTestConfig[] = [];

const createMockLog = (): ToolingLog =>
  ({
    info: jest.fn(),
    warning: jest.fn(),
    debug: jest.fn(),
    write: jest.fn(),
    error: jest.fn(),
    success: jest.fn(),
  }) as unknown as ToolingLog;

const createMockConfig = (overrides: Partial<ScoutTestConfig> = {}): ScoutTestConfig => ({
  path: 'plugin/test/scout/ui/config.playwright.config.ts',
  category: 'ui',
  type: 'standard',
  namespace: undefined,
  module: {
    name: 'test-plugin',
    group: 'platform',
    type: 'plugin',
    visibility: 'shared',
    root: 'plugin',
  },
  manifest: {
    path: 'plugin/test/scout/.meta/ui/standard.json',
    exists: true,
    sha1: 'abc123',
    testChannels: [],
    tests: [
      {
        id: 'test-1',
        title: 'Test 1',
        expectedStatus: 'passed',
        tags: ['@local-stateful-classic'],
        location: { file: 'test.spec.ts', line: 1, column: 1 },
      },
    ],
  },
  server: { configSet: 'default' },
  ...overrides,
});

const createStatsEntry = (
  configPath: string,
  testTarget: ScoutTestTarget,
  estimate: number
): ScoutTestConfigStatsEntry =>
  ({
    path: configPath,
    test_target: testTarget,
    target_attributes: [],
    runCount: 10,
    runtime: {
      avg: estimate,
      median: estimate,
      pc95th: estimate,
      pc99th: estimate,
      max: estimate,
      estimate,
    },
  }) as ScoutTestConfigStatsEntry;

describe('msToHuman', () => {
  it('returns "0s" for zero', () => {
    expect(msToHuman(0)).toBe('0s');
  });

  it('returns seconds for values under 60s', () => {
    expect(msToHuman(45000)).toBe('45s');
  });

  it('returns minutes and seconds', () => {
    expect(msToHuman(125000)).toBe('2m 5s');
  });

  it('returns hours, minutes, and seconds', () => {
    expect(msToHuman(3661000)).toBe('1h 1m 1s');
  });

  it('returns only hours when minutes and seconds are 0', () => {
    expect(msToHuman(3600000)).toBe('1h');
  });

  it('handles negative values with a prefix', () => {
    expect(msToHuman(-60000)).toBe('-1m');
  });

  it('returns sub-second string for values between 10ms and 999ms', () => {
    expect(msToHuman(500)).toBe('0.50s');
  });

  it('returns "0s" for values under 10ms', () => {
    expect(msToHuman(5)).toBe('0s');
  });

  it('omits zero-valued components', () => {
    expect(msToHuman(7200000)).toBe('2h');
  });
});

describe('identifyTestLoads', () => {
  const testTarget = new ScoutTestTarget('local', 'stateful', 'classic');
  let log: ToolingLog;

  beforeEach(() => {
    log = createMockLog();
    mockTestConfigs = [];
  });

  it('filters out upgrade scenario configs, which need a real upgrade to run', () => {
    const upgradeConfigPath = 'x-pack/plugins/foo/test/scout_upgrade/api/playwright.config.ts';
    mockTestConfigs = [
      createMockConfig({
        path: upgradeConfigPath,
        manifest: {
          path: 'x-pack/plugins/foo/test/scout_upgrade/.meta/api/standard.json',
          exists: true,
          sha1: 'abc',
          testChannels: [],
          tests: [
            {
              id: 't1',
              title: 'Test',
              expectedStatus: 'passed',
              tags: ['@local-stateful-classic'],
              location: { file: 'prepare.spec.ts', line: 1, column: 1 },
            },
          ],
        },
      }),
    ];

    const ciConfig: ScoutCIConfig = {
      plugins: { enabled: [], disabled: [] },
      packages: { enabled: [], disabled: [] },
      excluded_configs: [],
    };

    const stats = new ScoutTestConfigStats({
      lastUpdated: new Date(),
      lookbackDays: 3,
      buildkite: {},
      configs: [],
    });

    expect(identifyTestLoads(ciConfig, stats, testTarget, [], log)).toHaveLength(0);
  });

  it('filters out excluded configs', () => {
    const config = createMockConfig({ path: 'excluded/config.ts' });
    mockTestConfigs = [config];

    const ciConfig: ScoutCIConfig = {
      plugins: { enabled: [], disabled: [] },
      packages: { enabled: [], disabled: [] },
      excluded_configs: ['excluded/config.ts'],
    };

    const stats = new ScoutTestConfigStats({
      lastUpdated: new Date(),
      lookbackDays: 3,
      buildkite: {},
      configs: [],
    });

    const loads = identifyTestLoads(ciConfig, stats, testTarget, [], log);
    expect(loads).toHaveLength(0);
  });

  it('filters configs by test target Playwright tag', () => {
    const matchingConfig = createMockConfig({
      path: 'matching/config.ts',
      manifest: {
        path: 'matching/.meta/ui/standard.json',
        exists: true,
        sha1: 'abc',
        testChannels: [],
        tests: [
          {
            id: 't1',
            title: 'Test',
            expectedStatus: 'passed',
            tags: ['@local-stateful-classic'],
            location: { file: 'test.spec.ts', line: 1, column: 1 },
          },
        ],
      },
    });

    const nonMatchingConfig = createMockConfig({
      path: 'non-matching/config.ts',
      manifest: {
        path: 'non-matching/.meta/ui/standard.json',
        exists: true,
        sha1: 'def',
        testChannels: [],
        tests: [
          {
            id: 't2',
            title: 'Test',
            expectedStatus: 'passed',
            tags: ['@local-serverless-search'],
            location: { file: 'test.spec.ts', line: 1, column: 1 },
          },
        ],
      },
    });

    mockTestConfigs = [matchingConfig, nonMatchingConfig];

    const ciConfig: ScoutCIConfig = {
      plugins: { enabled: [], disabled: [] },
      packages: { enabled: [], disabled: [] },
      excluded_configs: [],
    };

    const stats = new ScoutTestConfigStats({
      lastUpdated: new Date(),
      lookbackDays: 3,
      buildkite: {},
      configs: [],
    });

    const loads = identifyTestLoads(ciConfig, stats, testTarget, [], log);
    expect(loads).toHaveLength(1);
    expect(loads[0].config.path).toBe('matching/config.ts');
  });

  it('marks plugins as disabled when in the disabled list', () => {
    const config = createMockConfig({
      module: {
        name: 'disabled-plugin',
        group: 'platform',
        type: 'plugin',
        visibility: 'shared',
        root: 'plugin',
      },
    });
    mockTestConfigs = [config];

    const ciConfig: ScoutCIConfig = {
      plugins: { enabled: [], disabled: ['disabled-plugin'] },
      packages: { enabled: [], disabled: [] },
      excluded_configs: [],
    };

    const stats = new ScoutTestConfigStats({
      lastUpdated: new Date(),
      lookbackDays: 3,
      buildkite: {},
      configs: [],
    });

    const loads = identifyTestLoads(ciConfig, stats, testTarget, [], log);
    expect(loads).toHaveLength(1);
    expect(loads[0].enabled).toBe(false);
  });

  it('marks plugins as enabled when not in the disabled list', () => {
    const config = createMockConfig();
    mockTestConfigs = [config];

    const ciConfig: ScoutCIConfig = {
      plugins: { enabled: [], disabled: [] },
      packages: { enabled: [], disabled: [] },
      excluded_configs: [],
    };

    const stats = new ScoutTestConfigStats({
      lastUpdated: new Date(),
      lookbackDays: 3,
      buildkite: {},
      configs: [],
    });

    const loads = identifyTestLoads(ciConfig, stats, testTarget, [], log);
    expect(loads).toHaveLength(1);
    expect(loads[0].enabled).toBe(true);
  });

  it('marks packages as disabled when in the disabled list', () => {
    const config = createMockConfig({
      module: {
        name: 'disabled-package',
        group: 'platform',
        type: 'package',
        visibility: 'shared',
        root: 'packages/disabled-package',
      },
    });
    mockTestConfigs = [config];

    const ciConfig: ScoutCIConfig = {
      plugins: { enabled: [], disabled: [] },
      packages: { enabled: [], disabled: ['disabled-package'] },
      excluded_configs: [],
    };

    const stats = new ScoutTestConfigStats({
      lastUpdated: new Date(),
      lookbackDays: 3,
      buildkite: {},
      configs: [],
    });

    const loads = identifyTestLoads(ciConfig, stats, testTarget, [], log);
    expect(loads).toHaveLength(1);
    expect(loads[0].enabled).toBe(false);
  });

  it('matches stats by path and test target tag', () => {
    const config = createMockConfig({ path: 'plugin/config.ts' });
    mockTestConfigs = [config];

    const ciConfig: ScoutCIConfig = {
      plugins: { enabled: [], disabled: [] },
      packages: { enabled: [], disabled: [] },
      excluded_configs: [],
    };

    const statsEntry = createStatsEntry('plugin/config.ts', testTarget, 5000);

    const stats = new ScoutTestConfigStats({
      lastUpdated: new Date(),
      lookbackDays: 3,
      buildkite: {},
      configs: [statsEntry],
    });

    const loads = identifyTestLoads(ciConfig, stats, testTarget, [], log);
    expect(loads).toHaveLength(1);
    expect(loads[0].stats).toBeDefined();
    expect(loads[0].stats!.path).toBe('plugin/config.ts');
  });

  it('returns undefined stats when no stats match', () => {
    const config = createMockConfig({ path: 'plugin/config.ts' });
    mockTestConfigs = [config];

    const ciConfig: ScoutCIConfig = {
      plugins: { enabled: [], disabled: [] },
      packages: { enabled: [], disabled: [] },
      excluded_configs: [],
    };

    const stats = new ScoutTestConfigStats({
      lastUpdated: new Date(),
      lookbackDays: 3,
      buildkite: {},
      configs: [],
    });

    const loads = identifyTestLoads(ciConfig, stats, testTarget, [], log);
    expect(loads).toHaveLength(1);
    expect(loads[0].stats).toBeUndefined();
  });

  describe('testing-scope filter', () => {
    const ciConfig: ScoutCIConfig = {
      plugins: { enabled: [], disabled: [] },
      packages: { enabled: [], disabled: [] },
      excluded_configs: [],
    };
    const stats = new ScoutTestConfigStats({
      lastUpdated: new Date(),
      lookbackDays: 3,
      buildkite: {},
      configs: [],
    });

    beforeEach(() => {
      mockFindPackageForPath.mockReset();
    });

    describe('null filter (full scope)', () => {
      it('includes all configs and never resolves module IDs', () => {
        const config = createMockConfig({ path: 'plugin/config.ts' });
        mockTestConfigs = [config];

        const loads = identifyTestLoads(ciConfig, stats, testTarget, [], log);
        expect(loads).toHaveLength(1);
        expect(mockFindPackageForPath).not.toHaveBeenCalled();
      });
    });

    describe('kind: "modules" (dependency-tree scope)', () => {
      it('includes configs whose resolved module ID is in the filter set', () => {
        const config = createMockConfig({ path: 'plugin/config.ts' });
        mockTestConfigs = [config];
        mockFindPackageForPath.mockReturnValue({ id: '@kbn/test-plugin' });

        const loads = identifyTestLoads(
          ciConfig,
          stats,
          testTarget,
          [{ kind: 'modules', ids: new Set(['@kbn/test-plugin']) }],
          log
        );
        expect(loads).toHaveLength(1);
      });

      it('excludes configs whose resolved module ID is not in the filter set', () => {
        const config = createMockConfig({ path: 'plugin/config.ts' });
        mockTestConfigs = [config];
        mockFindPackageForPath.mockReturnValue({ id: '@kbn/other-plugin' });

        const loads = identifyTestLoads(
          ciConfig,
          stats,
          testTarget,
          [{ kind: 'modules', ids: new Set(['@kbn/test-plugin']) }],
          log
        );
        expect(loads).toHaveLength(0);
      });

      it('excludes configs that cannot be resolved to a module ID', () => {
        const config = createMockConfig({ path: 'plugin/config.ts' });
        mockTestConfigs = [config];
        mockFindPackageForPath.mockReturnValue(undefined);

        const loads = identifyTestLoads(
          ciConfig,
          stats,
          testTarget,
          [{ kind: 'modules', ids: new Set(['@kbn/test-plugin']) }],
          log
        );
        expect(loads).toHaveLength(0);
      });

      it('excludes all configs when ids set is empty', () => {
        const config = createMockConfig({ path: 'plugin/config.ts' });
        mockTestConfigs = [config];

        const loads = identifyTestLoads(
          ciConfig,
          stats,
          testTarget,
          [{ kind: 'modules', ids: new Set() }],
          log
        );
        expect(loads).toHaveLength(0);
        expect(mockFindPackageForPath).not.toHaveBeenCalled();
      });
    });

    describe('kind: "configs" (tests-only scope)', () => {
      it('includes only configs whose path is in the affected paths set', () => {
        const affected = createMockConfig({ path: 'plugin-a/test/scout/ui/playwright.config.ts' });
        const other = createMockConfig({ path: 'plugin-b/test/scout/ui/playwright.config.ts' });
        mockTestConfigs = [affected, other];

        const loads = identifyTestLoads(
          ciConfig,
          stats,
          testTarget,
          [{ kind: 'configs', paths: new Set([affected.path]) }],
          log
        );
        expect(loads).toHaveLength(1);
        expect(loads[0].config.path).toBe(affected.path);
        expect(mockFindPackageForPath).not.toHaveBeenCalled();
      });

      it('excludes everything when affected paths set is empty', () => {
        mockTestConfigs = [createMockConfig({ path: 'plugin/config.ts' })];

        const loads = identifyTestLoads(
          ciConfig,
          stats,
          testTarget,
          [{ kind: 'configs', paths: new Set() }],
          log
        );
        expect(loads).toHaveLength(0);
      });
    });

    describe('kind: "channels" (test channel scope)', () => {
      it('includes only configs whose manifest test channels overlap the selected channels', () => {
        const onCommit = createMockConfig({
          path: 'plugin-a/test/scout/ui/playwright.config.ts',
          manifest: {
            path: 'plugin-a/.meta/ui/standard.json',
            exists: true,
            sha1: 'abc',
            testChannels: ['ci-on-commit'],
            tests: [
              {
                id: 't1',
                title: 'Test',
                expectedStatus: 'passed',
                tags: ['@local-stateful-classic'],
                location: { file: 'test.spec.ts', line: 1, column: 1 },
              },
            ],
          },
        });

        const batchDaily = createMockConfig({
          path: 'plugin-b/test/scout/ui/playwright.config.ts',
          manifest: {
            path: 'plugin-b/.meta/ui/standard.json',
            exists: true,
            sha1: 'def',
            testChannels: ['ci-batch-daily'],
            tests: [
              {
                id: 't2',
                title: 'Test',
                expectedStatus: 'passed',
                tags: ['@local-stateful-classic'],
                location: { file: 'test.spec.ts', line: 1, column: 1 },
              },
            ],
          },
        });

        mockTestConfigs = [onCommit, batchDaily];

        const loads = identifyTestLoads(
          ciConfig,
          stats,
          testTarget,
          [{ kind: 'channels', channels: new Set<ScoutTestChannel>(['ci-batch-daily']) }],
          log
        );

        expect(loads).toHaveLength(1);
        expect(loads[0].config.path).toBe(batchDaily.path);
        expect(mockFindPackageForPath).not.toHaveBeenCalled();
      });

      it('excludes configs when no manifest test channels overlap', () => {
        const config = createMockConfig({
          path: 'plugin/config.ts',
          manifest: {
            path: 'plugin/.meta/ui/standard.json',
            exists: true,
            sha1: 'abc',
            testChannels: ['ci-on-commit'],
            tests: [
              {
                id: 't1',
                title: 'Test',
                expectedStatus: 'passed',
                tags: ['@local-stateful-classic'],
                location: { file: 'test.spec.ts', line: 1, column: 1 },
              },
            ],
          },
        });
        mockTestConfigs = [config];

        const loads = identifyTestLoads(
          ciConfig,
          stats,
          testTarget,
          [{ kind: 'channels', channels: new Set<ScoutTestChannel>(['ci-batch-weekly']) }],
          log
        );

        expect(loads).toHaveLength(0);
      });

      it('includes all configs when the channel set is empty', () => {
        const config = createMockConfig({
          path: 'plugin/config.ts',
          manifest: {
            path: 'plugin/.meta/ui/standard.json',
            exists: true,
            sha1: 'abc',
            testChannels: ['ci-on-commit'],
            tests: [
              {
                id: 't1',
                title: 'Test',
                expectedStatus: 'passed',
                tags: ['@local-stateful-classic'],
                location: { file: 'test.spec.ts', line: 1, column: 1 },
              },
            ],
          },
        });
        mockTestConfigs = [config];

        const loads = identifyTestLoads(
          ciConfig,
          stats,
          testTarget,
          [{ kind: 'channels', channels: new Set<ScoutTestChannel>() }],
          log
        );

        expect(loads).toHaveLength(1);
      });
    });

    describe('kind: "targetAttributes" (test limit scope)', () => {
      const createConfigWithTests = (
        configPath: string,
        tests: Array<{ id: string; tags: string[] }>
      ) =>
        createMockConfig({
          path: configPath,
          manifest: {
            path: `${configPath}.meta.json`,
            exists: true,
            sha1: 'abc',
            testChannels: [],
            tests: tests.map(({ id, tags }) => ({
              id,
              title: id,
              expectedStatus: 'passed',
              tags,
              location: { file: 'test.spec.ts', line: 1, column: 1 },
            })),
          },
        });

      it('excludes configs whose only tests for the target are limited out', () => {
        mockTestConfigs = [
          createConfigWithTests('plugin-a/config.ts', [
            { id: 'fips-only', tags: ['@local-stateful-classic', '@limit/only-fips'] },
          ]),
        ];

        expect(
          identifyTestLoads(
            ciConfig,
            stats,
            testTarget,
            [{ kind: 'targetAttributes', attributes: new Set() }],
            log
          )
        ).toHaveLength(0);

        expect(
          identifyTestLoads(
            ciConfig,
            stats,
            testTarget,
            [{ kind: 'targetAttributes', attributes: new Set(['fips'] as const) }],
            log
          )
        ).toHaveLength(1);
      });

      it('keeps configs that still have an unlimited test for the target', () => {
        mockTestConfigs = [
          createConfigWithTests('plugin-a/config.ts', [
            { id: 'fips-only', tags: ['@local-stateful-classic', '@limit/only-fips'] },
            { id: 'agnostic', tags: ['@local-stateful-classic'] },
          ]),
        ];

        expect(
          identifyTestLoads(
            ciConfig,
            stats,
            testTarget,
            [{ kind: 'targetAttributes', attributes: new Set() }],
            log
          )
        ).toHaveLength(1);
      });

      it('evaluates limits against the same test that carries the target tag', () => {
        // The only test for the requested target is limited out; the unlimited test
        // belongs to a different target and must not keep the config alive.
        mockTestConfigs = [
          createConfigWithTests('plugin-a/config.ts', [
            { id: 'fips-only', tags: ['@local-stateful-classic', '@limit/only-fips'] },
            { id: 'other-target', tags: ['@local-serverless-search'] },
          ]),
        ];

        expect(
          identifyTestLoads(
            ciConfig,
            stats,
            testTarget,
            [{ kind: 'targetAttributes', attributes: new Set() }],
            log
          )
        ).toHaveLength(0);
      });

      it('excludes except-fips-only configs when fips is declared', () => {
        mockTestConfigs = [
          createConfigWithTests('plugin-a/config.ts', [
            { id: 'non-fips', tags: ['@local-stateful-classic', '@limit/except-fips'] },
          ]),
        ];

        expect(
          identifyTestLoads(
            ciConfig,
            stats,
            testTarget,
            [{ kind: 'targetAttributes', attributes: new Set(['fips'] as const) }],
            log
          )
        ).toHaveLength(0);
      });

      describe('runtime statistics', () => {
        const attributeStats = new ScoutTestConfigStats({
          lastUpdated: new Date(),
          lookbackDays: 1,
          buildkite: {},
          configs: [
            createStatsEntry('plugin-a/config.ts', testTarget, 60000),
            {
              ...createStatsEntry('plugin-a/config.ts', testTarget, 300000),
              target_attributes: ['fips'],
            } as ScoutTestConfigStatsEntry,
          ],
        });

        beforeEach(() => {
          mockTestConfigs = [
            createConfigWithTests('plugin-a/config.ts', [
              { id: 'agnostic', tags: ['@local-stateful-classic'] },
            ]),
          ];
        });

        it('picks the statistics recorded without attributes for an attribute-less run', () => {
          const loads = identifyTestLoads(
            ciConfig,
            attributeStats,
            testTarget,
            [{ kind: 'targetAttributes', attributes: new Set() }],
            log
          );

          expect(loads[0].stats?.runtime.estimate).toBe(60000);
        });

        it('picks the fips statistics when fips is declared', () => {
          const loads = identifyTestLoads(
            ciConfig,
            attributeStats,
            testTarget,
            [{ kind: 'targetAttributes', attributes: new Set(['fips'] as const) }],
            log
          );

          expect(loads[0].stats?.runtime.estimate).toBe(300000);
        });

        const withoutFipsStats = () =>
          new ScoutTestConfigStats({
            lastUpdated: new Date(),
            lookbackDays: 1,
            buildkite: {},
            configs: [createStatsEntry('plugin-a/config.ts', testTarget, 60000)],
          });

        it('falls back to attribute-blind statistics when the attribute has no history', () => {
          const loads = identifyTestLoads(
            ciConfig,
            withoutFipsStats(),
            testTarget,
            [{ kind: 'targetAttributes', attributes: new Set(['fips'] as const) }],
            log
          );

          // Without this fallback every config would land on `buildTrack`'s whole-lane
          // estimate, opening one lane per config on the very first run under a new attribute.
          expect(loads[0].stats?.runtime.estimate).toBe(60000);
          expect(log.warning).toHaveBeenCalledWith(expect.stringContaining('falling back'));
        });

        it('does not warn about a fallback when the attribute set matches exactly', () => {
          identifyTestLoads(
            ciConfig,
            attributeStats,
            testTarget,
            [{ kind: 'targetAttributes', attributes: new Set(['fips'] as const) }],
            log
          );

          expect(log.warning).not.toHaveBeenCalledWith(expect.stringContaining('falling back'));
        });

        it('reports no statistics when the config has no history at all', () => {
          const unrelatedStats = new ScoutTestConfigStats({
            lastUpdated: new Date(),
            lookbackDays: 1,
            buildkite: {},
            configs: [createStatsEntry('plugin-z/config.ts', testTarget, 60000)],
          });

          const loads = identifyTestLoads(
            ciConfig,
            unrelatedStats,
            testTarget,
            [{ kind: 'targetAttributes', attributes: new Set(['fips'] as const) }],
            log
          );

          expect(loads[0].stats).toBeUndefined();
        });
      });
    });
  });

  it('returns empty array and logs warning when no configs match', () => {
    mockTestConfigs = [];

    const ciConfig: ScoutCIConfig = {
      plugins: { enabled: [], disabled: [] },
      packages: { enabled: [], disabled: [] },
      excluded_configs: [],
    };

    const stats = new ScoutTestConfigStats({
      lastUpdated: new Date(),
      lookbackDays: 3,
      buildkite: {},
      configs: [],
    });

    const loads = identifyTestLoads(ciConfig, stats, testTarget, [], log);
    expect(loads).toHaveLength(0);
    expect(log.warning).toHaveBeenCalledWith(expect.stringContaining('No test loads discovered'));
  });
});

describe('buildTrack', () => {
  const testTarget = new ScoutTestTarget('local', 'stateful', 'classic');
  let log: ToolingLog;

  beforeEach(() => {
    log = createMockLog();
  });

  const createTestLoad = (
    path: string,
    estimate: number,
    type: string = 'standard',
    stats?: ScoutTestConfigStatsEntry
  ): ScoutCITestLoad => ({
    config: createMockConfig({ path, type, server: { configSet: 'default' } }),
    enabled: true,
    stats: stats || createStatsEntry(path, testTarget, estimate),
  });

  it('sets testTarget metadata on the track', () => {
    const track = buildTrack(100, 0, testTarget, [], log);
    expect(track.metadata.testTarget).toBe(testTarget);
  });

  it('uses full lane capacity minus setup duration as estimate for loads without stats', () => {
    const load: ScoutCITestLoad = {
      config: createMockConfig({ path: 'no-stats/config.ts' }),
      enabled: true,
      stats: undefined,
    };

    const track = buildTrack(100, 20, testTarget, [load], log);
    expect(track.lanes[0].loads[0].stats.runtime.estimate).toBe(80);
  });

  it('sets agentQueue to n2-8-spot when lane has a parallel config', () => {
    const load = createTestLoad('parallel/config.ts', 5000, 'parallel');
    const track = buildTrack(100000, 0, testTarget, [load], log);
    expect(track.lanes[0].metadata.buildkite.agentQueue).toBe('n2-8-spot');
  });

  it('sets agentQueue to n2-4-spot when lane has only standard configs', () => {
    const load = createTestLoad('standard/config.ts', 5000, 'standard');
    const track = buildTrack(100000, 0, testTarget, [load], log);
    expect(track.lanes[0].metadata.buildkite.agentQueue).toBe('n2-4-spot');
  });

  it('never puts parallel and standard configs in the same lane', () => {
    // Both fit into one lane, but sharing it would run the standard config on the bigger agent
    const standardLoad = createTestLoad('standard/config.ts', 3000, 'standard');
    const parallelLoad = createTestLoad('parallel/config.ts', 3000, 'parallel');

    const track = buildTrack(100000, 0, testTarget, [standardLoad, parallelLoad], log);

    expect(track.lanes.map((lane) => lane.loads.map((load) => load.id))).toEqual([
      ['parallel/config.ts'],
      ['standard/config.ts'],
    ]);
    expect(track.lanes.map((lane) => lane.metadata.buildkite.agentQueue)).toEqual([
      'n2-8-spot',
      'n2-4-spot',
    ]);
  });

  it('packs each kind of config into as few lanes as fit and numbers the lanes in order', () => {
    const track = buildTrack(
      10000,
      0,
      testTarget,
      [
        createTestLoad('standard-a.ts', 4000),
        createTestLoad('parallel-a.ts', 6000, 'parallel'),
        createTestLoad('standard-b.ts', 4000),
        createTestLoad('parallel-b.ts', 3000, 'parallel'),
      ],
      log
    );

    expect(track.lanes.map((lane) => [lane.number, lane.loads.map((load) => load.id)])).toEqual([
      [1, ['parallel-a.ts', 'parallel-b.ts']],
      [2, ['standard-a.ts', 'standard-b.ts']],
    ]);
  });

  it('distributes loads across multiple lanes when capacity is exceeded', () => {
    const loadA = createTestLoad('config-a.ts', 8000);
    const loadB = createTestLoad('config-b.ts', 8000);

    const track = buildTrack(10000, 0, testTarget, [loadA, loadB], log);
    expect(track.laneCount).toBe(2);
  });

  it('sorts loads by runtime estimate in descending order before assignment', () => {
    const loadSmall = createTestLoad('small.ts', 1000);
    const loadLarge = createTestLoad('large.ts', 9000);
    const loadMedium = createTestLoad('medium.ts', 5000);

    const track = buildTrack(10000, 0, testTarget, [loadSmall, loadLarge, loadMedium], log);

    // largest load should be assigned first, all fitting in one lane (1000+5000+9000=15000 > 10000)
    // so we expect 2 lanes: lane 1 gets [large, small], lane 2 gets [medium]
    expect(track.laneCount).toBe(2);
    expect(track.lanes[0].loads[0].id).toBe('large.ts');
  });
});

describe('combineShortLanes', () => {
  const testTarget = new ScoutTestTarget('local', 'stateful', 'classic');
  // Lanes shorter than half of the runtime target are considered short
  const runtimeTarget = 1000;
  const shortLaneThreshold = runtimeTarget / 2;
  const laneSetupDuration = 100;
  let log: ToolingLog;

  beforeEach(() => {
    log = createMockLog();
  });

  const createTrack = (
    configSet: string,
    loadEstimates: number[],
    { agentQueue = 'n2-4-spot', target = testTarget } = {}
  ): TestTrack => {
    const track = new TestTrack({ runtimeTarget, estimatedLaneSetupDuration: laneSetupDuration });
    track.metadata.testTarget = target;
    track.metadata.server = { configSet };

    loadEstimates.forEach((estimate, index) => {
      const lane = track.addLane();
      lane.loads.push({
        id: `${configSet}-${index}.ts`,
        stats: {
          runCount: 1,
          runtime: { avg: 0, median: 0, pc95th: 0, pc99th: 0, max: 0, estimate },
        },
        metadata: {},
      });
      lane.metadata.buildkite = { agentQueue };
    });

    return track;
  };

  it('moves short lanes into a combined track and keeps the other lanes in place', () => {
    const defaultTrack = createTrack('default', [700, 100]);
    const tracks = combineShortLanes(
      [defaultTrack, createTrack('config_a', [150]), createTrack('config_b', [200])],
      shortLaneThreshold,
      log
    );

    expect(tracks).toHaveLength(2);
    expect(tracks[0]).toBe(defaultTrack);
    expect(defaultTrack.lanes.map((lane) => [lane.number, lane.loads[0].id])).toEqual([
      [1, 'default-0.ts'],
    ]);

    const [combinedLane] = tracks[1].lanes;
    expect(tracks[1].metadata.testTarget).toBe(testTarget);
    expect(tracks[1].laneCount).toBe(1);
    expect(combinedLane.metadata.buildkite.agentQueue).toBe('n2-4-spot');
    // Each group restarts the server, so every combined lane keeps its setup duration
    expect(combinedLane.estimatedSetupDuration).toBe(3 * laneSetupDuration);
    expect(combinedLane.runtimeEstimate).toBe(750);
    expect(tracks[1].specification.lanes[0].metadata.loadGroups).toEqual([
      { configSet: 'config_b', loads: ['config_b-0.ts'] },
      { configSet: 'config_a', loads: ['config_a-0.ts'] },
      { configSet: 'default', loads: ['default-1.ts'] },
    ]);
  });

  it('does not combine lanes with different agent queues or test targets', () => {
    const tracks = [
      createTrack('config_a', [100]),
      createTrack('config_b', [100], { agentQueue: 'n2-8-spot' }),
      createTrack('config_c', [100], {
        target: new ScoutTestTarget('local', 'serverless', 'search'),
      }),
    ];

    expect(combineShortLanes([...tracks], shortLaneThreshold, log)).toEqual(tracks);
    tracks.forEach((track) => expect(track.laneCount).toBe(1));
  });

  it('places the longest short lanes first and opens a new lane when the runtime target is exceeded', () => {
    const tracks = combineShortLanes(
      [
        createTrack('config_a', [100]),
        createTrack('config_b', [300]),
        createTrack('config_c', [300]),
        createTrack('config_d', [300]),
      ],
      shortLaneThreshold,
      log
    );

    expect(tracks).toHaveLength(1);
    expect(
      tracks[0].lanes.map((lane) =>
        lane.metadata.loadGroups.map(({ configSet }: { configSet: string }) => configSet)
      )
    ).toEqual([['config_b', 'config_c', 'config_a'], ['config_d']]);
    tracks[0].lanes.forEach((lane) => expect(lane.isCongested).toBe(false));
  });
});
