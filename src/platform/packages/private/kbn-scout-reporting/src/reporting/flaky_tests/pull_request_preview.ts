/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Client } from '@elastic/elasticsearch';
import { findBreakages, type SetupBuilds } from './breakages';
import { ESQL_ROW_LIMIT } from './esql';
import {
  buildPullRequestCandidatesQuery,
  fetchInfraFailureBuilds,
  fetchSetupBuilds,
  runEsql,
} from './queries';
import {
  PullRequestPreviewSchema,
  type FlakyTestReport,
  type PullRequestPreview,
  type TestFramework,
} from './schema';

interface Candidate {
  framework: TestFramework;
  file_path: string;
  suite_name: string;
  test_ids: string | string[];
}

export const qualifyingPullRequests = (
  candidate: Candidate,
  histories: ReadonlyMap<string, SetupBuilds[]>,
  infra: ReadonlyMap<string, Set<string>>,
  minimum: number,
  since: Date
): PullRequestPreview['suites'][number] | undefined => {
  const pullRequests = new Set<number>();
  const testIds = new Set<string>();
  let lastFailedAt: Date | undefined;
  for (const id of [candidate.test_ids].flat()) {
    const setups = histories.get(id) ?? [];
    const breakages = setups.flatMap(findBreakages);
    if (breakages.some(({ ongoing }) => ongoing)) {
      continue;
    }
    const excluded = new Set(
      breakages.flatMap(({ builds }) => builds.map(({ buildId }) => buildId))
    );
    for (const { builds } of setups) {
      // A passing sibling test or a pass on a different target cannot establish flakiness.
      if (!builds.some(({ outcome }) => outcome !== 'failed')) {
        continue;
      }
      for (const { buildId, pullRequest, failedAt } of builds) {
        if (!pullRequest || !failedAt || excluded.has(buildId) || infra.get(id)?.has(buildId)) {
          continue;
        }
        pullRequests.add(pullRequest);
        testIds.add(id);
        if (!lastFailedAt || failedAt > lastFailedAt) {
          lastFailedAt = failedAt;
        }
      }
    }
  }
  if (pullRequests.size < minimum || !lastFailedAt || lastFailedAt < since) {
    return undefined;
  }
  return {
    framework: candidate.framework,
    filePath: candidate.file_path,
    suiteTitle: candidate.suite_name || undefined,
    pullRequests: [...pullRequests].sort((a, b) => a - b),
    lastFailedAt,
    testIds: [...testIds].sort(),
  };
};

/** Preview suite failures across PRs without changing the report's per-branch qualification. */
export const previewPullRequests = async (
  es: Client,
  {
    window: { from, to },
    scope: { branches, frameworks },
  }: Pick<FlakyTestReport, 'window' | 'scope'>,
  minimum: number,
  recentHours: number,
  signal?: AbortSignal
): Promise<PullRequestPreview> => {
  const scope = {
    from,
    to,
    pipelines: ['kibana-pull-request'],
    branches,
    byPullRequestTarget: true,
    signal,
  };
  const since = recentHours
    ? new Date(Math.max(from.getTime(), to.getTime() - recentHours * 3600000))
    : from;
  const candidates = await runEsql<Candidate>(
    es,
    buildPullRequestCandidatesQuery(scope, frameworks, minimum, since),
    scope.signal
  );
  if (candidates.length >= ESQL_ROW_LIMIT) {
    throw new Error('PR suite query reached the ES|QL row limit');
  }
  const tests = candidates.flatMap(({ framework, test_ids: ids }) =>
    [ids].flat().map((testId) => ({ framework, testId }))
  );
  const histories = new Map<string, SetupBuilds[]>();
  const infra = new Map<string, Set<string>>();
  // PR histories can span thousands of builds per test. Bound concurrent searches.
  const batchSize = 4;
  for (let offset = 0; offset < tests.length; offset += batchSize) {
    signal?.throwIfAborted();
    const batch = tests.slice(offset, offset + batchSize);
    const [{ byTest, truncated }, failures] = await Promise.all([
      fetchSetupBuilds(es, scope, batch),
      fetchInfraFailureBuilds(es, scope, batch),
    ]);
    if (truncated.length) {
      throw new Error(`Incomplete PR build history for ${truncated.join(', ')}`);
    }
    for (const [id, setups] of byTest) histories.set(id, setups);
    for (const [id, builds] of failures) infra.set(id, builds);
  }
  const suites = candidates
    .map((candidate) => qualifyingPullRequests(candidate, histories, infra, minimum, since))
    .filter((suite) => suite !== undefined)
    .sort(
      (a, b) =>
        b.pullRequests.length - a.pullRequests.length ||
        b.lastFailedAt.getTime() - a.lastFailedAt.getTime()
    );
  return PullRequestPreviewSchema.parse({ minimum, since, suites });
};
