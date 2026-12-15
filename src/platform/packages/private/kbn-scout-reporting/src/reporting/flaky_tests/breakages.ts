/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { scopeKey, type JudgedScope } from './judged_scope';

/**
 * How the test did in a build, over its in-run and Buildkite retries: `passed` when no attempt
 * failed, `recovered` when a retry passed after a failure, `failed` when every attempt failed.
 */
export type BuildOutcome = 'passed' | 'recovered' | 'failed';

/** One build of a test in one setup. */
export interface SetupBuild {
  /** Unique across pipelines, unlike the build number. */
  buildId: string;
  buildNumber: number;
  outcome: BuildOutcome;
  /** When the build first ran the test in the setup. */
  ranAt: Date;
  /** When the test last failed in the build in the setup: a later retry can be well after `ranAt`. */
  failedAt?: Date;
  /**
   * The days before the window's end the test failed on in the build in the setup, sorted: a retry
   * can fail the day after the first attempt.
   */
  failedDaysAgo?: number[];
}

/**
 * A test's builds in one setup (pipeline, config file and Scout target) on one branch, oldest
 * first, with the pipeline when it is judged on its own.
 */
export interface SetupBuilds extends JudgedScope {
  setup: string;
  builds: SetupBuild[];
}

/**
 * Builds in a row that the test failed every attempt of, one after the other in a setup, too many
 * to be chance. A build where a retry passed ends the run: the test still works there, it is flaky.
 */
export interface Breakage extends JudgedScope {
  setup: string;
  builds: SetupBuild[];
  /** Whether it runs up to the newest build of the setup: the test is broken right now. */
  ongoing: boolean;
}

/** A breakage is at least this many builds in a row failing every attempt. */
export const MIN_BREAKAGE_BUILDS = 3;

/** The most likely a run of failed builds may be, for a test failing at random, to be a breakage. */
export const MAX_BREAKAGE_CHANCE = 0.01;

/** Whether the test failed every attempt of the build: no retry passed. */
const failedEveryAttempt = ({ outcome }: SetupBuild): boolean => outcome === 'failed';

/**
 * The chance that a test failing a share `rate` of its `builds` builds at random, each build
 * independent of the others, fails `length` of them in a row somewhere. A run starts at the first
 * build or after one of the passing builds, so this sums the chance over those starting points.
 */
export const chanceOfFailingInARow = (builds: number, rate: number, length: number): number =>
  Math.min(1, (builds * (1 - rate) + 1) * rate ** length);

/**
 * The breakages in a test's builds in one setup: runs of at least `MIN_BREAKAGE_BUILDS` builds
 * failing every attempt that a test failing every attempt at random as often would show less than
 * `MAX_BREAKAGE_CHANCE` of the time. A test that failed every attempt of every build is broken
 * whatever the chance. These are the failures the consistently failing check reports.
 */
export const findBreakages = ({ branch, pipeline, setup, builds }: SetupBuilds): Breakage[] => {
  const rate = builds.filter(failedEveryAttempt).length / builds.length;
  const breakages: Breakage[] = [];
  let start = 0;
  while (start < builds.length) {
    let end = start;
    while (end < builds.length && failedEveryAttempt(builds[end])) {
      end += 1;
    }
    const length = end - start;
    if (
      length >= MIN_BREAKAGE_BUILDS &&
      (rate === 1 || chanceOfFailingInARow(builds.length, rate, length) < MAX_BREAKAGE_CHANCE)
    ) {
      breakages.push({
        branch,
        ...(pipeline ? { pipeline } : {}),
        setup,
        builds: builds.slice(start, end),
        ongoing: end === builds.length,
      });
    }
    start = end + 1;
  }
  return breakages;
};

/**
 * How many builds ran a test on a branch, of a pipeline when it is judged on its own, and how many
 * of them failed it.
 */
export interface BranchCounts extends JudgedScope {
  builds: number;
  failedBuilds: number;
}

/** A build that failed the test, to take off its counts on the branch it ran on. */
export interface ExcludedBuild extends JudgedScope {
  buildId: string;
}

/** The builds of the breakages, each with the branch, and pipeline judged on its own, it ran on. */
export const breakageBuilds = (breakages: readonly Breakage[]): ExcludedBuild[] =>
  breakages.flatMap(({ branch, pipeline, builds }) =>
    builds.map(({ buildId }) => ({ branch, ...(pipeline ? { pipeline } : {}), buildId }))
  );

/**
 * The per-branch counts leaving out the given builds. Every one of them failed the test, so each
 * is taken off both counts of its branch, once however many setups or reasons name it. A build of
 * a pipeline judged on its own is taken off that pipeline's counts.
 */
export const branchCountsExcluding = <T extends BranchCounts>(
  counts: readonly T[],
  excludedBuilds: readonly ExcludedBuild[]
): T[] => {
  const excludedByScope = new Map<string, Set<string>>();
  for (const build of excludedBuilds) {
    const key = scopeKey(build);
    const excluded = excludedByScope.get(key) ?? new Set();
    excluded.add(build.buildId);
    excludedByScope.set(key, excluded);
  }
  return counts.map((row) => {
    const excluded = excludedByScope.get(scopeKey(row))?.size ?? 0;
    return { ...row, builds: row.builds - excluded, failedBuilds: row.failedBuilds - excluded };
  });
};

/**
 * Per `scopeKey`, the days before the window's end with a build that failed every attempt in a
 * setup, sorted: the failures no retry rescued. Every day the test failed on in such a build
 * counts, not only the last. A setup the test never failed in has none and is not listed.
 */
export const unrecoveredDaysByScope = (setups: readonly SetupBuilds[]): Map<string, number[]> => {
  const byScope = new Map<string, Set<number>>();
  for (const setup of setups) {
    const days = byScope.get(scopeKey(setup)) ?? new Set<number>();
    for (const build of setup.builds) {
      if (failedEveryAttempt(build)) {
        for (const day of build.failedDaysAgo ?? []) {
          days.add(day);
        }
      }
    }
    byScope.set(scopeKey(setup), days);
  }
  return new Map([...byScope].map(([key, days]) => [key, [...days].sort((a, b) => a - b)]));
};

/** The per-branch counts leaving out the builds of the breakages (`branchCountsExcluding`). */
export const branchCountsWithout = <T extends BranchCounts>(
  counts: readonly T[],
  breakages: readonly Breakage[]
): T[] => branchCountsExcluding(counts, breakageBuilds(breakages));

/** `12 builds in a row failing every attempt on main (#113410 to #113421) in kibana-on-merge …` */
export const describeBreakage = ({ branch, setup, builds }: Breakage): string =>
  `${builds.length} builds in a row failing every attempt on ${branch} ` +
  `(#${builds[0].buildNumber} to #${builds[builds.length - 1].buildNumber}) in ${setup}`;
