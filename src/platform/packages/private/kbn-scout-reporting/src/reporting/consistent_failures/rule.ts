/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** What one build's runs of a test in one setup add up to, across the job's attempts. */
export interface BuildRun {
  build: number;
  buildUrl?: string;
  /** The job that last reported the test failing, on its first try at least. */
  jobId?: string;
  commit?: string;
  /** When the build last reported the test. */
  lastAt: Date;
  passed: number;
  /** Runs that failed every in-run attempt. */
  failed: number;
  /** Runs that failed, then passed on an in-run retry. */
  recovered: number;
  skipped: number;
  /** Whether the job's last allowed attempt reported the test; a failure before that is pending. */
  settled: boolean;
}

export type BuildVerdict = 'passed' | 'recovered' | 'failed' | 'pending' | 'skipped';

/**
 * What one build says about the test. A build in which the test has only failed so far is
 * pending until it settles: a retry may still decide whether it failed every attempt or
 * recovered.
 */
export const verdictOf = (run: BuildRun): BuildVerdict => {
  if (run.passed > 0) {
    return run.failed > 0 || run.recovered > 0 ? 'recovered' : 'passed';
  }
  if (run.recovered > 0) {
    return 'recovered';
  }
  if (run.failed > 0) {
    return run.settled ? 'failed' : 'pending';
  }
  return 'skipped';
};

/** Failed every attempt, passed on retry, or not retried yet. */
const isFailing = (verdict: BuildVerdict): boolean =>
  verdict === 'failed' || verdict === 'recovered' || verdict === 'pending';

export interface ConsistentFailureRule {
  /** Builds a break shows in, counting its first failing one; as many passed in a row end it. */
  withinBuilds: number;
  /** Runs before the break that must all have passed; fewer when the test has run less often. */
  cleanRunsBefore: number;
}

/**
 * A build that failed every attempt plus another failing build close by tell a break from a
 * flaky test, and a clean history tells it from a test that was already failing now and then.
 */
export const DEFAULT_CONSISTENT_FAILURE_RULE: ConsistentFailureRule = {
  withinBuilds: 5,
  cleanRunsBefore: 20,
};

export interface ConsistentFailure {
  /** The builds the test failed in since the break began, oldest first. */
  failingBuilds: BuildRun[];
  /** The last build the test passed in before those, when it did within the runs given. */
  lastPassingBuild?: BuildRun;
}

/**
 * Finds a break in a test's runs in one setup: after passing build after build, the test failed
 * every attempt of one build and failed in another one close by.
 *
 * Builds are sorted oldest first and each gets a verdict, skipped builds left out. The break
 * begins at the latest failing build that follows `cleanRunsBefore` passed builds; fewer builds
 * are fine, so a new test can break too. The `withinBuilds` builds from there on must hold a
 * `failed` build and one more failing build, in any order. A pending build may still pass on
 * retry: it counts as the other failing build and against the clean history, never as the
 * `failed` one.
 *
 * The same break is found again on later builds until `withinBuilds` builds in a row passed;
 * callers tell a new break from a known one by the issue they filed.
 */
export const findConsistentFailure = (
  runs: readonly BuildRun[],
  rule: ConsistentFailureRule = DEFAULT_CONSISTENT_FAILURE_RULE
): ConsistentFailure | undefined => {
  const sorted = [...runs]
    .sort((a, b) => a.build - b.build)
    .map((run) => ({ run, verdict: verdictOf(run) }));
  // a test skipped in its latest build has been dealt with
  if (sorted.at(-1)?.verdict === 'skipped') {
    return undefined;
  }
  const verdicts = sorted.filter(({ verdict }) => verdict !== 'skipped');

  const isCleanBefore = (index: number): boolean =>
    verdicts
      .slice(Math.max(0, index - rule.cleanRunsBefore), index)
      .every(({ verdict }) => verdict === 'passed');
  const holdsBreak = (index: number): boolean => {
    const failing = verdicts
      .slice(index, index + rule.withinBuilds)
      .filter(({ verdict }) => isFailing(verdict));
    return failing.length > 1 && failing.some(({ verdict }) => verdict === 'failed');
  };
  const start = verdicts.findLastIndex(
    ({ verdict }, index) => isFailing(verdict) && isCleanBefore(index) && holdsBreak(index)
  );
  if (start === -1) {
    return undefined;
  }

  // the test passing build after build again means the break is over
  let passedInARow = 0;
  for (const { verdict } of verdicts.slice(start)) {
    passedInARow = verdict === 'passed' ? passedInARow + 1 : 0;
    if (passedInARow >= rule.withinBuilds) {
      return undefined;
    }
  }

  return {
    failingBuilds: verdicts
      .slice(start)
      .filter(({ verdict }) => isFailing(verdict))
      .map(({ run }) => run),
    lastPassingBuild: verdicts.slice(0, start).findLast(({ verdict }) => verdict === 'passed')?.run,
  };
};
