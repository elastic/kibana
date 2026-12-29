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
  fetchBranchStats,
  fetchInfraFailureBuilds,
  fetchSetupBuilds,
  fetchTestMetadata,
  fetchTestStats,
  runEsql,
  type FlakyTestQueryScope,
  type TestMetadataRow,
  type TestStatsRow,
} from './queries';
import type { FlakyTestEntry, FlakyTestReport, TestFramework } from './schema';

interface Candidate {
  framework: TestFramework;
  file_path: string;
  suite_name: string;
  test_ids: string | string[];
}

type Failures = NonNullable<FlakyTestEntry['pullRequestFailures']>;

interface Contribution {
  failures: Failures;
  failedBuilds: number;
  breakageBuilds: number;
  firstFailedAt: Date;
}

/** Keep only failures of a test that passed or recovered in that setup and target branch. */
export const pullRequestContribution = (
  setups: readonly SetupBuilds[],
  infra: ReadonlySet<string> = new Set()
): Contribution | undefined => {
  const breakages = setups.flatMap(findBreakages);
  if (breakages.some(({ ongoing }) => ongoing)) return;
  const excluded = new Set(breakages.flatMap(({ builds }) => builds.map(({ buildId }) => buildId)));
  const numbers = new Set<number>();
  const targets = new Set<string>();
  const failed = new Set<string>();
  let firstFailedAt: Date | undefined;
  let lastFailedAt: Date | undefined;
  for (const { branch, builds } of setups) {
    if (!builds.some(({ outcome }) => outcome !== 'failed')) continue;
    for (const { buildId, pullRequest, failedAt } of builds) {
      if (!pullRequest || !failedAt || excluded.has(buildId) || infra.has(buildId)) continue;
      numbers.add(pullRequest);
      targets.add(branch);
      failed.add(buildId);
      if (!firstFailedAt || failedAt < firstFailedAt) firstFailedAt = failedAt;
      if (!lastFailedAt || failedAt > lastFailedAt) lastFailedAt = failedAt;
    }
  }
  if (!firstFailedAt || !lastFailedAt) return;
  return {
    failures: {
      numbers: [...numbers].sort((a, b) => a - b),
      targetBranches: [...targets].sort(),
      lastFailedAt,
      skipped: false,
    },
    failedBuilds: failed.size,
    breakageBuilds: excluded.size,
    firstFailedAt,
  };
};

type Rule = Pick<FlakyTestReport, 'window' | 'thresholds'>;

const recentSince = ({ window: { from, to }, thresholds: { prRecentHours = 24 } }: Rule): Date =>
  prRecentHours ? new Date(Math.max(from.getTime(), to.getTime() - prRecentHours * 3600000)) : from;

/** Count each PR once across the suite and check recency on the remaining failures. */
export const qualifiesOnPullRequests = (failures: readonly Failures[], rule: Rule): boolean => {
  const minimum = rule.thresholds.minFailedPRs ?? 0;
  const since = recentSince(rule);
  return (
    minimum > 0 &&
    failures.some(({ lastFailedAt }) => lastFailedAt >= since) &&
    new Set(failures.flatMap(({ numbers }) => numbers)).size >= minimum
  );
};

export const pullRequestScope = ({
  from,
  to,
  branches,
}: FlakyTestQueryScope): FlakyTestQueryScope => ({
  from,
  to,
  branches,
  pipelines: ['kibana-pull-request'],
  byPullRequestTarget: true,
});

interface PullRequestTest {
  row: TestStatsRow;
  metadata: TestMetadataRow;
  failures: Failures;
}

/** Find suites across PRs independently of the per-branch build and rate thresholds. */
export const fetchPullRequestTests = async (
  es: Client,
  scope: FlakyTestQueryScope,
  frameworks: readonly TestFramework[],
  rule: Rule
): Promise<PullRequestTest[]> => {
  const { signal } = scope;
  const candidates = await runEsql<Candidate>(
    es,
    buildPullRequestCandidatesQuery(
      scope,
      frameworks,
      rule.thresholds.minFailedPRs ?? 0,
      recentSince(rule)
    ),
    signal
  );
  if (candidates.length >= ESQL_ROW_LIMIT) {
    throw new Error('PR suite query reached the ES|QL row limit');
  }
  const tests = candidates.flatMap(({ framework, test_ids: ids }) =>
    [ids].flat().map((testId) => ({ framework, testId }))
  );
  // A single PR test can span thousands of builds. Release each batch's history before the next.
  const contributions = new Map<string, Contribution>();
  const batchSize = 4;
  for (let offset = 0; offset < tests.length; offset += batchSize) {
    signal?.throwIfAborted();
    const batch = tests.slice(offset, offset + batchSize);
    const [{ byTest, truncated }, infra] = await Promise.all([
      fetchSetupBuilds(es, scope, batch),
      fetchInfraFailureBuilds(es, scope, batch),
    ]);
    if (truncated.length) {
      throw new Error(`Incomplete PR build history for ${truncated.join(', ')}`);
    }
    for (const [id, setups] of byTest) {
      const contribution = pullRequestContribution(setups, infra.get(id));
      if (contribution) contributions.set(id, contribution);
    }
  }
  const qualified = candidates.flatMap(
    ({ framework, file_path: filePath, suite_name: suiteTitle, test_ids: ids }) => {
      const members = [ids].flat().flatMap((testId) => {
        const contribution = contributions.get(testId);
        return contribution ? [{ framework, filePath, suiteTitle, testId, ...contribution }] : [];
      });
      return qualifiesOnPullRequests(
        members.map(({ failures }) => failures),
        rule
      )
        ? members
        : [];
    }
  );
  if (!qualified.length) return [];

  const ids = qualified.map(({ testId }) => testId);
  const [metadata, branches] = await Promise.all([
    fetchTestMetadata(es, scope, frameworks, ids),
    fetchBranchStats(es, scope, qualified),
  ]);
  const stats = new Map<string, TestStatsRow>();
  for (const framework of new Set(qualified.map((test) => test.framework))) {
    const paths = qualified
      .filter((test) => test.framework === framework)
      .map((test) => test.filePath);
    for (const row of await fetchTestStats(es, scope, framework, [...new Set(paths)])) {
      stats.set(row.testId, row);
    }
  }
  return qualified.map(
    ({ testId, filePath, suiteTitle, failures, failedBuilds, firstFailedAt, breakageBuilds }) => {
      const row = stats.get(testId);
      const details = metadata.get(testId);
      if (!row || !details) throw new Error(`Incomplete PR test details for ${testId}`);
      const skipped = failures.targetBranches.every((target) =>
        branches.get(testId)?.some(({ branch, skipped: omitted }) => branch === target && omitted)
      );
      return {
        row: {
          ...row,
          builds: row.builds - breakageBuilds,
          failedBuilds,
          firstFailedAt,
          lastFailedAt: failures.lastFailedAt,
          failedBranches: failures.targetBranches.length,
        },
        metadata: { ...details, filePath, suiteTitle: suiteTitle || undefined },
        failures: { ...failures, skipped },
      };
    }
  );
};
