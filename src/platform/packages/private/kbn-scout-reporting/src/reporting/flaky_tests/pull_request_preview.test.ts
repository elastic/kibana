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
import { previewPullRequests, qualifyingPullRequests } from './pull_request_preview';
import { PullRequestPreviewSchema } from './schema';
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
  pullRequest: number,
  outcome: SetupBuild['outcome'] = 'recovered',
  at = since
): SetupBuild => ({
  pullRequest,
  buildId: String(pullRequest),
  buildNumber: pullRequest,
  outcome,
  ranAt: at,
  failedAt: outcome === 'passed' ? undefined : at,
});
const setup = (builds: SetupBuild[]): SetupBuilds => ({
  branch: 'main',
  setup: 'stateful',
  builds,
});
const qualify = (a: SetupBuild[], b: SetupBuild[] = [], infra = new Map<string, Set<string>>()) =>
  qualifyingPullRequests(
    candidate,
    new Map([
      ['a', [setup(a)]],
      ['b', [setup(b)]],
    ]),
    infra,
    5,
    since
  );

describe('PR suite preview', () => {
  it('counts the union across tests, including recoveries and the recency boundary', () => {
    expect(qualify([build(2), build(1), build(3)], [build(3), build(4), build(5)])).toEqual({
      framework: 'playwright',
      filePath: 'a.spec.ts',
      suiteTitle: 'suite',
      testIds: ['a', 'b'],
      pullRequests: [1, 2, 3, 4, 5],
      lastFailedAt: since,
    });
  });
  it('never counts a second build, another test or a missing PR as a fifth PR', () => {
    expect(
      qualify(
        [build(1), build(2), build(3), build(4)],
        [
          { ...build(4), buildId: 'another' },
          { ...build(5), pullRequest: undefined },
        ]
      )
    ).toBeUndefined();
  });
  it('requires a pass of the contributing test in its setup', () => {
    expect(qualify([build(1), build(2), build(3), build(4)], [build(5, 'failed')])).toBeUndefined();
  });
  it('rechecks distinct PRs after excluding infrastructure-only failures', () => {
    expect(
      qualify(
        [1, 2, 3, 4, 5].map((n) => build(n)),
        [],
        new Map([['a', new Set(['5'])]])
      )
    ).toBeUndefined();
  });
  it('does not use a recent infra failure to qualify five stale PRs', () => {
    expect(
      qualify(
        [...[1, 2, 3, 4, 5].map((n) => build(n, 'recovered', old)), build(6)],
        [],
        new Map([['a', new Set(['6'])]])
      )
    ).toBeUndefined();
  });
  it('excludes a past breakage and drops a test with an ongoing breakage', () => {
    const passes = Array.from({ length: 50 }, (_, i) => build(100 + i, 'passed'));
    const streak = [6, 7, 8, 9, 10].map((n) => build(n, 'failed'));
    expect(qualify([...passes, ...streak, build(11, 'passed')])).toBeUndefined();
    expect(
      qualify([...[1, 2, 3, 4, 5].map((n) => build(n)), ...passes, ...streak])
    ).toBeUndefined();
  });

  const es = new Client({ node: 'http://localhost:9200' });
  const report = {
    scope: {
      branches: ['main'],
      pipelines: ['kibana-on-merge'],
      frameworks: [candidate.framework],
      classifications: ['flaky' as const],
    },
    window: {
      lookbackDays: 7,
      from: new Date('2026-12-14T00:00:00Z'),
      to: new Date('2026-12-21T00:00:00Z'),
    },
  };
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('uses only PR history and survives the JSON artifact round trip', async () => {
    const query = jest
      .spyOn(queries, 'runEsql')
      .mockResolvedValue([{ ...candidate, test_ids: 'a' }]);
    const history = jest.spyOn(queries, 'fetchSetupBuilds').mockResolvedValue({
      byTest: new Map([['a', [setup([1, 2, 3, 4, 5].map((n) => build(n)))]]]),
      truncated: [],
    });
    jest.spyOn(queries, 'fetchInfraFailureBuilds').mockResolvedValue(new Map());
    const result = await previewPullRequests(es, report, 5, 24);
    expect(query.mock.calls[0][1]).toContain('buildkite.pipeline.slug IN ("kibana-pull-request")');
    expect(query.mock.calls[0][1]).toContain('buildkite.target_branch IN ("main")');
    expect(query.mock.calls[0][1]).toContain('MV_COUNT(prs) >= 5');
    expect(query.mock.calls[0][1]).toContain('BY reporter.type, test.file.path, suite_name');
    expect(history.mock.calls[0][1]).toMatchObject({
      byPullRequestTarget: true,
      pipelines: ['kibana-pull-request'],
    });
    expect(result.suites[0].pullRequests).toEqual([1, 2, 3, 4, 5]);
    expect(result.since).toEqual(since);
    expect(PullRequestPreviewSchema.parse(JSON.parse(JSON.stringify(result)))).toEqual(result);
  });

  it('rejects incomplete histories rather than counting unchecked failures', async () => {
    jest.spyOn(queries, 'runEsql').mockResolvedValue([candidate]);
    jest
      .spyOn(queries, 'fetchSetupBuilds')
      .mockResolvedValue({ byTest: new Map(), truncated: ['a'] });
    jest.spyOn(queries, 'fetchInfraFailureBuilds').mockResolvedValue(new Map());
    await expect(previewPullRequests(es, report, 5, 24)).rejects.toThrow(
      'Incomplete PR build history'
    );
  });
});
