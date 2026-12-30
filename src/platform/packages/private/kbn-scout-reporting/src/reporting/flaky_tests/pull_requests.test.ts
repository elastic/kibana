/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Client } from '@elastic/elasticsearch';
import type { SetupBuild, SetupBuilds } from './breakages';
import { ToolingLog } from '@kbn/tooling-log';
import {
  fetchPullRequestTests,
  pullRequestContribution,
  pullRequestScope,
  qualifiesOnPullRequests,
} from './pull_requests';
import { ScoutFlakyTests } from './report';
import { DEFAULT_FLAKY_TEST_REPORT_OPTIONS, FlakyTestReportSchema } from './schema';
import * as queries from './queries';

const since = new Date('2026-12-20T00:00:00Z');
const old = new Date(since.getTime() - 1);
const candidate = {
  framework: 'playwright' as const,
  file_path: 'a.spec.ts',
  suite_name: 'suite',
  test_ids: ['a', 'b'],
};
const build = (
  buildNumber: number,
  outcome: SetupBuild['outcome'] = 'recovered',
  at = since
): SetupBuild => ({
  headRef: `owner:branch-${buildNumber}`,
  buildId: String(buildNumber),
  buildNumber,
  outcome,
  ranAt: at,
  failedAt: outcome === 'passed' ? undefined : at,
  freshFailure: outcome !== 'passed' && buildNumber <= 2,
});
const sevenPRs = [1, 2, 3, 4, 5, 6, 7];
const setup = (builds: SetupBuild[]): SetupBuilds => ({
  branch: 'main',
  setup: 'stateful',
  builds,
});
const options = {
  ...DEFAULT_FLAKY_TEST_REPORT_OPTIONS,
  now: new Date('2026-12-21T00:00:00Z'),
  branches: ['main'],
  thresholds: {
    ...DEFAULT_FLAKY_TEST_REPORT_OPTIONS.thresholds,
    minFailedPRs: 7,
    prLookbackDays: 5,
    prRecentHours: 24,
  },
};
const rule = {
  thresholds: options.thresholds,
  window: { from: new Date('2026-12-14T00:00:00Z'), to: options.now, lookbackDays: 7 },
};
const scope = pullRequestScope({ ...rule.window, ...options });
const qualify = (a: SetupBuild[], b: SetupBuild[] = [], infra = new Map<string, Set<string>>()) =>
  qualifiesOnPullRequests(
    [
      pullRequestContribution([setup(a)], infra.get('a')),
      pullRequestContribution([setup(b)], infra.get('b')),
    ].flatMap((test) => (test ? [test.failures] : [])),
    rule
  );

describe('PR suite rule', () => {
  it('requires seven distinct PRs across tests, including recoveries at the recency boundary', () => {
    const first = [build(1), build(2), build(3), build(4)];
    const second = [build(4), build(5), build(6)];
    expect(qualify(first, second)).toBe(false);
    expect(qualify(first, [...second, build(7)])).toBe(true);
  });

  it('counts two fresh PRs across tests even if a different PR supplied the recent failure', () => {
    expect(
      qualify(
        [build(1, 'recovered', old), build(3)],
        [build(2, 'recovered', old), build(4), build(5), build(6), build(7)]
      )
    ).toBe(true);
  });

  it('requires two distinct fresh PRs after exclusions, even across retries and tests', () => {
    const builds = [build(1), build(3), build(4), build(5), build(6), build(7), build(8)];
    expect(qualify(builds, [{ ...build(1), buildId: 'another' }])).toBe(false);
    expect(qualify(builds, [{ ...build(2), freshFailure: undefined }])).toBe(false);
    expect(qualify(builds, [build(2)], new Map([['b', new Set(['2'])]]))).toBe(false);
    expect(qualify(builds, [build(2)])).toBe(true);
  });

  it('never counts a second build, another test or a missing head ref as a seventh PR', () => {
    expect(
      qualify(
        [build(1), build(2), build(3), build(4), build(5), build(6)],
        [
          { ...build(4), buildId: 'another' },
          { ...build(7), headRef: undefined },
        ]
      )
    ).toBe(false);
  });
  it('counts a reused branch once and keeps identical branch names in different forks separate', () => {
    const builds = [
      build(1),
      build(2),
      build(3),
      build(4),
      build(5),
      { ...build(6), headRef: 'elastic:fix' },
    ];
    expect(qualify([...builds, { ...build(7), headRef: 'elastic:fix' }])).toBe(false);
    expect(qualify([...builds, { ...build(7), headRef: 'another:fix' }])).toBe(true);
  });

  it('requires a pass of the contributing test in its setup', () => {
    expect(
      qualify(
        [1, 2, 3, 4, 5, 6].map((n) => build(n)),
        [build(7, 'failed')]
      )
    ).toBe(false);
  });
  it('keeps only qualifying setups and builds for the PR error lookup', () => {
    const contribution = pullRequestContribution(
      [
        setup([build(1), build(2), build(3, 'passed')]),
        { ...setup([build(1, 'failed')]), setup: 'serverless' },
      ],
      new Set(['2'])
    );
    expect(contribution?.buildsBySetup).toEqual(new Map([['stateful', ['1']]]));
  });

  it('rechecks distinct PRs after excluding infrastructure-only failures', () => {
    expect(
      qualify(
        sevenPRs.map((n) => build(n)),
        [],
        new Map([['a', new Set(['5'])]])
      )
    ).toBe(false);
  });
  it('does not use a recent infra failure to qualify seven PRs with older failures', () => {
    expect(
      qualify(
        [...sevenPRs.map((n) => build(n, 'recovered', old)), build(8)],
        [],
        new Map([['a', new Set(['8'])]])
      )
    ).toBe(false);
  });
  it('excludes a past breakage and drops a test with an ongoing breakage', () => {
    const passes = Array.from({ length: 50 }, (_, i) => build(100 + i, 'passed'));
    const streak = sevenPRs.map((n) => ({ ...build(n + 7, 'failed'), freshFailure: true }));
    expect(qualify([...passes, ...streak, build(15, 'passed')])).toBe(false);
    expect(qualify([...sevenPRs.map((n) => build(n)), ...passes, ...streak])).toBe(false);
  });

  const es = new Client({ node: 'http://localhost:9200' });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('admits PR-only tests to the normal report, retaining evidence through JSON', async () => {
    jest.spyOn(queries, 'fetchFailingFiles').mockResolvedValue([]);
    const query = jest
      .spyOn(queries, 'runEsql')
      .mockResolvedValue([{ ...candidate, test_ids: 'a' }]);
    const history = jest.spyOn(queries, 'fetchSetupBuilds').mockResolvedValue({
      byTest: new Map([['a', [setup(sevenPRs.map((n) => build(n)))]]]),
      truncated: [],
    });
    jest.spyOn(queries, 'fetchInfraFailureBuilds').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchTestMetadata').mockResolvedValue(
      new Map([
        [
          'a',
          {
            testId: 'a',
            title: 'recovers',
            owners: ['team'],
            areas: [],
          },
        ],
      ])
    );
    jest.spyOn(queries, 'fetchTestStats').mockResolvedValue([
      {
        framework: 'playwright',
        testId: 'a',
        runs: 7,
        fails: 7,
        retryFlakes: 7,
        builds: 7,
        failedBuilds: 7,
        failedBranches: 7,
        firstFailedAt: since,
        lastFailedAt: since,
      },
    ]);
    jest.spyOn(queries, 'fetchBranchStats').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchTargetStats').mockResolvedValue(new Map());
    const errors = jest
      .spyOn(queries, 'fetchTestErrors')
      .mockResolvedValue(new Map())
      .mockResolvedValueOnce(
        new Map([
          [
            'a',
            [
              {
                key: 'timeout',
                message: 'timeout',
                branches: ['owner:branch-1'],
                buildsCount: 1,
                byPipeline: [],
                targets: [],
                firstFailedAt: since,
                lastFailedAt: since,
              },
            ],
          ],
        ])
      );
    jest.spyOn(queries, 'fetchFilePipelineStats').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchSampleFailures').mockResolvedValue(new Map());
    const { data } = await ScoutFlakyTests.fromElasticsearch(es, options, new ToolingLog());
    expect(query.mock.calls[0][1]).toContain('buildkite.pipeline.slug IN ("kibana-pull-request")');
    expect(query.mock.calls[0][1]).toContain('buildkite.target_branch IN ("main")');
    expect(query.mock.calls[0][1]).toContain('head_refs = VALUES(buildkite.branch)');
    expect(query.mock.calls[0][1]).toContain('MV_COUNT(head_refs) >= 7');
    expect(query.mock.calls[0][1]).toContain('MV_COUNT(fresh_refs) >= 2');
    expect(query.mock.calls[0][1]).toContain('@timestamp >= "2026-12-16T00:00:00.000Z"');
    expect(query.mock.calls[0][1]).toContain('BY reporter.type, test.file.path, suite_name');
    expect(history.mock.calls[0][1]).toMatchObject({
      byPullRequestTarget: true,
      pipelines: ['kibana-pull-request'],
    });
    expect(errors.mock.calls[0][3]).toEqual([
      { testId: 'a', setup: 'stateful', buildIds: ['1', '2', '3', '4', '5', '6', '7'] },
    ]);
    const parsed = FlakyTestReportSchema.parse(JSON.parse(JSON.stringify(data)));
    expect(parsed.summary.totalFlaky).toBe(1);
    expect(parsed.thresholds.prLookbackDays).toBe(5);
    expect(parsed.flaky).toMatchObject([
      {
        testId: 'a',
        title: 'recovers',
        filePath: 'a.spec.ts',
        suiteTitle: 'suite',
        byBranch: [],
        pullRequestFailures: {
          errors: [{ key: 'timeout', branches: ['owner:branch-1'], lastFailedAt: since }],
          freshHeadRefs: ['owner:branch-1', 'owner:branch-2'],
          headRefs: [
            'owner:branch-1',
            'owner:branch-2',
            'owner:branch-3',
            'owner:branch-4',
            'owner:branch-5',
            'owner:branch-6',
            'owner:branch-7',
          ],
          targetBranches: ['main'],
          lastFailedAt: since,
        },
      },
    ]);
    expect(parsed.files[0].testIds).toEqual(['a']);
  });

  it('does not query PRs for a consistently-failing report', async () => {
    jest.spyOn(queries, 'fetchFailingFiles').mockResolvedValue([]);
    const query = jest.spyOn(queries, 'runEsql').mockResolvedValue([]);
    await ScoutFlakyTests.fromElasticsearch(
      es,
      { ...options, classifications: ['consistently-failing'] },
      new ToolingLog()
    );
    expect(query).not.toHaveBeenCalled();
  });

  it('rejects incomplete histories rather than counting unchecked failures', async () => {
    jest.spyOn(queries, 'runEsql').mockResolvedValue([candidate]);
    jest
      .spyOn(queries, 'fetchSetupBuilds')
      .mockResolvedValue({ byTest: new Map(), truncated: ['a'] });
    jest.spyOn(queries, 'fetchInfraFailureBuilds').mockResolvedValue(new Map());
    await expect(fetchPullRequestTests(es, scope, options.frameworks, rule)).rejects.toThrow(
      'Incomplete PR build history'
    );
  });
});
