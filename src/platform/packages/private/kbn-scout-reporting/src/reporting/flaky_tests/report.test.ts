/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ToolingLog } from '@kbn/tooling-log';
import type { BuildOutcome, SetupBuilds } from './breakages';
import {
  branchStatsWithoutInfraFailures,
  checkFlakyTest,
  classifyTest,
  flakiestQualifyingBranch,
  latestRunAcrossBranches,
  mayQualify,
  rankTests,
  ScoutFlakyTests,
} from './report';
import {
  DEFAULT_FLAKY_TEST_REPORT_OPTIONS,
  FlakyTestReportSchema,
  type FlakyTestBranchStats,
} from './schema';
import * as queries from './queries';
import * as pullRequests from './pull_requests';

const thresholds = { minBuilds: 10, minFailedBuilds: 2, minFailRate: 0 };

describe('DEFAULT_FLAKY_TEST_REPORT_OPTIONS', () => {
  it('requires a 3% build failure rate on a branch by default', () => {
    expect(DEFAULT_FLAKY_TEST_REPORT_OPTIONS.thresholds.minFailRate).toBe(0.03);
  });

  it('also takes 3 failed of the newest 15 builds of a branch by default', () => {
    expect(DEFAULT_FLAKY_TEST_REPORT_OPTIONS.thresholds).toMatchObject({
      recentBuilds: 15,
      minRecentFailedBuilds: 3,
    });
  });
});

describe('mayQualify', () => {
  it('needs enough builds and failed builds in total, ignoring the failure rate', () => {
    expect(mayQualify({ builds: 9, failedBuilds: 5 }, thresholds)).toBe(false);
    expect(mayQualify({ builds: 50, failedBuilds: 1 }, thresholds)).toBe(false);
    expect(mayQualify({ builds: 10, failedBuilds: 2 }, thresholds)).toBe(true);
    // a 0.4% total may still hide a branch above any rate threshold
    const strict = { ...thresholds, minFailRate: 0.5 };
    expect(mayQualify({ builds: 500, failedBuilds: 2 }, strict)).toBe(true);
  });
});

describe('flakiestQualifyingBranch', () => {
  const branch = (name: string, builds: number, failedBuilds: number) => ({
    branch: name,
    builds,
    failedBuilds,
  });

  it('picks the branch with the highest failure rate among those clearing every threshold', () => {
    expect(
      flakiestQualifyingBranch(
        [branch('main', 500, 10), branch('9.5', 100, 8), branch('9.4', 50, 2)],
        thresholds
      )
    ).toEqual({ branch: '9.5', builds: 100, failedBuilds: 8, buildFailRate: 0.08 });
  });

  it('is not diluted: a branch qualifies on its own numbers even when the total would not', () => {
    // 10 of 610 in total is 1.6%; 9.5 alone is 8%
    const byBranch = [branch('main', 500, 2), branch('9.5', 100, 8), branch('9.4', 10, 0)];
    expect(flakiestQualifyingBranch(byBranch, { ...thresholds, minFailRate: 0.05 })).toEqual({
      branch: '9.5',
      builds: 100,
      failedBuilds: 8,
      buildFailRate: 0.08,
    });
  });

  it('ignores branches with too few builds or failed builds, whatever their rate', () => {
    expect(
      flakiestQualifyingBranch(
        // 9.4 is at 100% but on a single build; 9.5 failed once
        [branch('main', 500, 5), branch('9.5', 100, 1), branch('9.4', 1, 1)],
        thresholds
      )
    ).toEqual({ branch: 'main', builds: 500, failedBuilds: 5, buildFailRate: 0.01 });
  });

  it('is undefined when no branch clears the thresholds on its own', () => {
    // 4 failed builds in total, but 2 per branch on branches of 500 builds: 0.4% < 1%
    expect(
      flakiestQualifyingBranch([branch('main', 500, 2), branch('9.5', 500, 2)], {
        ...thresholds,
        minFailRate: 0.01,
      })
    ).toBeUndefined();
    expect(flakiestQualifyingBranch([branch('main', 9, 5)], thresholds)).toBeUndefined();
    expect(flakiestQualifyingBranch([], thresholds)).toBeUndefined();
  });

  it('breaks rate ties by failed builds', () => {
    expect(
      flakiestQualifyingBranch([branch('main', 100, 10), branch('9.5', 20, 2)], thresholds)?.branch
    ).toBe('main');
  });

  it('judges a pipeline judged on its own apart from the same branch of the others', () => {
    // 4 of 514 judged together would be 0.8%; FIPS alone is 29%
    const byBranch = [
      branch('main', 500, 0),
      { ...branch('main', 14, 4), pipeline: 'kibana-fips' },
    ];
    expect(flakiestQualifyingBranch(byBranch, { ...thresholds, minFailRate: 0.03 })).toEqual({
      branch: 'main',
      pipeline: 'kibana-fips',
      builds: 14,
      failedBuilds: 4,
      buildFailRate: 4 / 14,
    });
  });
});

describe('flakiestQualifyingBranch with the recent builds rule', () => {
  const fast = { ...thresholds, minFailRate: 0.03, recentBuilds: 15, minRecentFailedBuilds: 3 };
  const main = { branch: 'main', builds: 366, failedBuilds: 3 };

  it('qualifies a branch below the rate that failed in enough of its newest builds', () => {
    // 0.8% over the week, but all 3 failures are in the newest 15 builds
    expect(
      flakiestQualifyingBranch([{ ...main, recentBuilds: 15, recentFailedBuilds: 3 }], fast)
    ).toEqual({ ...main, buildFailRate: 3 / 366, recentBuilds: 15, recentFailedBuilds: 3 });
  });

  it('needs enough failed newest builds, and enough builds over the window', () => {
    expect(
      flakiestQualifyingBranch([{ ...main, recentBuilds: 15, recentFailedBuilds: 2 }], fast)
    ).toBeUndefined();
    expect(flakiestQualifyingBranch([main], fast)).toBeUndefined();
    expect(
      flakiestQualifyingBranch(
        [{ branch: 'main', builds: 9, failedBuilds: 3, recentBuilds: 9, recentFailedBuilds: 3 }],
        { ...fast, minFailRate: 0.5 }
      )
    ).toBeUndefined();
  });

  it('is off without both of its thresholds', () => {
    const row = { ...main, recentBuilds: 15, recentFailedBuilds: 3 };
    expect(flakiestQualifyingBranch([row], { ...thresholds, minFailRate: 0.03 })).toBeUndefined();
    expect(flakiestQualifyingBranch([row], { ...fast, recentBuilds: 0 })).toBeUndefined();
    expect(flakiestQualifyingBranch([row], { ...fast, minRecentFailedBuilds: 0 })).toBeUndefined();
  });

  it('still puts the branch with the highest rate over the window first', () => {
    expect(
      flakiestQualifyingBranch(
        [
          { ...main, recentBuilds: 15, recentFailedBuilds: 3 },
          { branch: '9.5', builds: 100, failedBuilds: 8 },
        ],
        fast
      )?.branch
    ).toBe('9.5');
  });
});

/** Builds run an hour apart, build 0 on Oct 1, 2026. */
const FIRST_BUILD_AT = Date.UTC(2026, 9, 1);
const HOUR_MS = 60 * 60 * 1000;

const OUTCOMES: Readonly<Record<string, BuildOutcome>> = {
  x: 'failed',
  r: 'recovered',
  '.': 'passed',
};

/**
 * Builds of one setup numbered from `first` on, oldest first: `x` failed every attempt, `r` failed
 * then passed on a retry, `.` passed.
 */
const setupBuilds = (pattern: string, first = 1, branch = 'main'): SetupBuilds => ({
  branch,
  setup: 'kibana-on-merge a.config.ts stateful-classic local',
  builds: [...pattern].map((mark, index) => {
    const ranAt = new Date(FIRST_BUILD_AT + (first + index) * HOUR_MS);
    return {
      buildId: `build-${first + index}`,
      buildNumber: first + index,
      outcome: OUTCOMES[mark],
      ranAt,
      failedAt: mark !== '.' ? ranAt : undefined,
    };
  }),
});

const branchCounts = (branch: string, builds: number, failedBuilds: number) => ({
  branch,
  builds,
  failedBuilds,
});

describe('checkFlakyTest', () => {
  const strict = { ...thresholds, minFailRate: 0.03 };
  /** An hour after the build numbered `last`. */
  const after = (last: number, hours = 1) => new Date(FIRST_BUILD_AT + (last + hours) * HOUR_MS);

  it('does nothing to a test without breakages that still fails', () => {
    expect(
      checkFlakyTest(
        [setupBuilds(`${'.'.repeat(45)}x....x....`)],
        [branchCounts('main', 55, 2)],
        strict,
        after(55, 48)
      )
    ).toEqual({ outcome: 'none' });
    expect(checkFlakyTest([], [], strict, after(0))).toEqual({ outcome: 'none' });
  });

  it('drops a test broken up to its latest build, whatever its other builds show', () => {
    const setups = [
      setupBuilds(`${'.'.repeat(80)}${'x'.repeat(20)}`),
      // flaky enough on 9.5 on its own
      setupBuilds(`${'.'.repeat(15)}x...x.x...`, 500, '9.5'),
    ];
    const counts = [branchCounts('main', 100, 20), branchCounts('9.5', 25, 3)];

    expect(checkFlakyTest(setups, counts, strict, after(524))).toEqual({
      outcome: 'dropped',
      cause: 'broken',
      reason:
        'broken right now, 20 builds in a row failing every attempt on main (#81 to #100) in ' +
        'kibana-on-merge a.config.ts stateful-classic local',
    });
  });

  it('keeps a test that failed then passed on a retry in every build', () => {
    // a retry passed in each of those builds: the test is at its flakiest, not broken
    const setups = [setupBuilds('r'.repeat(89), 500, '9.5')];

    expect(checkFlakyTest(setups, [branchCounts('9.5', 89, 89)], strict, after(589))).toEqual({
      outcome: 'none',
    });
  });

  it('drops a test that clears the thresholds only thanks to a past breakage', () => {
    // 13 of 200 failed, 12 of them in a row: 1 of 188 builds otherwise
    const setups = [setupBuilds(`${'.'.repeat(90)}${'x'.repeat(12)}${'.'.repeat(90)}x.......`)];

    expect(checkFlakyTest(setups, [branchCounts('main', 200, 13)], strict, after(200))).toEqual({
      outcome: 'dropped',
      cause: 'breakages',
      reason:
        'below the thresholds without its breakage, 12 builds in a row failing every attempt ' +
        'on main (#91 to #102) in kibana-on-merge a.config.ts stateful-classic local',
    });
  });

  it('names the longest of several past breakages', () => {
    const setups = [
      setupBuilds(`${'.'.repeat(90)}xxxxx${'.'.repeat(50)}${'x'.repeat(8)}${'.'.repeat(50)}`),
    ];

    expect(checkFlakyTest(setups, [branchCounts('main', 203, 13)], strict, after(203))).toEqual({
      outcome: 'dropped',
      cause: 'breakages',
      reason:
        'below the thresholds without its 2 breakages, the longest 8 builds in a row failing ' +
        'every attempt on main (#146 to #153) in kibana-on-merge a.config.ts stateful-classic local',
    });
  });

  it('keeps a test flaky apart from a past breakage, counted without it', () => {
    // 8 of 170 builds still failed outside the breakage
    const scattered = `${'.'.repeat(20)}x`.repeat(4);
    const pattern = `${scattered}.${'x'.repeat(12)}.${scattered}`;
    const counts = [branchCounts('main', 182, 20)];
    const kept = {
      outcome: 'kept',
      breakageBuilds: 12,
      infraFailures: [],
      flakiestBranch: { branch: 'main', builds: 170, failedBuilds: 8, buildFailRate: 8 / 170 },
    };

    expect(checkFlakyTest([setupBuilds(pattern)], counts, strict, after(182))).toEqual(kept);
    // the same builds broke in a second setup: each is taken off once
    const secondSetup = {
      ...setupBuilds(pattern),
      setup: 'kibana-on-merge b.config.ts serverless local',
    };
    expect(checkFlakyTest([setupBuilds(pattern), secondSetup], counts, strict, after(182))).toEqual(
      kept
    );
  });

  describe('a test with infra failures', () => {
    // 2 of 55 failed, at builds 46 and 51
    const setups = [setupBuilds(`${'.'.repeat(45)}x....x....`)];
    const counts = [branchCounts('main', 55, 2)];

    it('is dropped when it clears the thresholds only with them', () => {
      const infraBuildIds = new Set(['build-46', 'build-51']);
      expect(checkFlakyTest(setups, counts, strict, after(55), infraBuildIds)).toEqual({
        outcome: 'dropped',
        cause: 'infra',
        reason: 'below the thresholds without its 2 infra failures (builds #46, #51)',
      });
      // one infra failure is enough to leave a single failed build
      expect(checkFlakyTest(setups, counts, strict, after(55), new Set(['build-51']))).toEqual({
        outcome: 'dropped',
        cause: 'infra',
        reason: 'below the thresholds without its infra failure (build #51)',
      });
    });

    it('is kept when it is flaky without them, with their builds no longer counted as failed', () => {
      // 3 of 55 failed, one of them on infrastructure
      const flaky = setupBuilds(`${'.'.repeat(40)}x....x....x....`);
      const kept = {
        outcome: 'kept',
        breakageBuilds: 0,
        infraFailures: [{ branch: 'main', buildNumber: 46 }],
        flakiestBranch: { branch: 'main', builds: 55, failedBuilds: 2, buildFailRate: 2 / 55 },
      };
      const flakyCounts = [branchCounts('main', 55, 3)];
      const infraBuildIds = new Set(['build-46']);

      expect(checkFlakyTest([flaky], flakyCounts, strict, after(55), infraBuildIds)).toEqual(kept);
      // the same builds failed in a second setup: each is taken off once
      const secondSetup = { ...flaky, setup: 'kibana-on-merge b.config.ts serverless local' };
      expect(
        checkFlakyTest([flaky, secondSetup], flakyCounts, strict, after(55), infraBuildIds)
      ).toEqual(kept);
    });

    it('still counts their builds as builds, so a test with few builds is reported', () => {
      // 3 of 10 failed, one of them on infrastructure: 2 of 10, where 9 builds would be too few
      expect(
        checkFlakyTest(
          [setupBuilds('..x..x..x.')],
          [branchCounts('main', 10, 3)],
          strict,
          after(10),
          new Set(['build-6'])
        )
      ).toEqual({
        outcome: 'kept',
        breakageBuilds: 0,
        infraFailures: [{ branch: 'main', buildNumber: 6 }],
        flakiestBranch: { branch: 'main', builds: 10, failedBuilds: 2, buildFailRate: 2 / 10 },
      });
    });

    it('is taken off the failed builds of the pipeline it ran in, when judged on its own', () => {
      const cloud = 'appex-qa-serverless-kibana-scout-tests';
      const cloudSetup = { ...setups[0], pipeline: cloud, setup: `${cloud} a.config.ts` };
      const bothCounts = [branchCounts('main', 200, 10), { ...counts[0], pipeline: cloud }];
      // still flaky in the pipelines judged together, whose builds are other builds
      expect(
        checkFlakyTest(
          [cloudSetup, setupBuilds(`${'.'.repeat(19)}x`.repeat(10), 1000)],
          bothCounts,
          strict,
          after(1199),
          new Set(['build-46', 'build-51'])
        )
      ).toEqual({
        outcome: 'kept',
        breakageBuilds: 0,
        infraFailures: [
          { branch: 'main', pipeline: cloud, buildNumber: 46 },
          { branch: 'main', pipeline: cloud, buildNumber: 51 },
        ],
        flakiestBranch: { branch: 'main', builds: 200, failedBuilds: 10, buildFailRate: 10 / 200 },
      });
    });

    it('ignores a build the test passed in', () => {
      expect(checkFlakyTest(setups, counts, strict, after(55), new Set(['build-1']))).toEqual({
        outcome: 'none',
      });
    });

    it('leaves a build of a breakage to the breakage', () => {
      // 20 of 182 failed, 12 of them in a row at builds 86 to 97
      const scattered = `${'.'.repeat(20)}x`.repeat(4);
      const pattern = `${scattered}.${'x'.repeat(12)}.${scattered}`;
      expect(
        checkFlakyTest(
          [setupBuilds(pattern)],
          [branchCounts('main', 182, 20)],
          strict,
          after(182),
          new Set(['build-90'])
        )
      ).toEqual({
        outcome: 'kept',
        breakageBuilds: 12,
        infraFailures: [],
        flakiestBranch: { branch: 'main', builds: 170, failedBuilds: 8, buildFailRate: 8 / 170 },
      });
    });

    it('is dropped for its breakage when that alone takes it below the thresholds', () => {
      // 13 of 200 failed, 12 of them in a row; the one left failed on infrastructure
      const withBreakage = [
        setupBuilds(`${'.'.repeat(90)}${'x'.repeat(12)}${'.'.repeat(90)}x.......`),
      ];
      expect(
        checkFlakyTest(
          withBreakage,
          [branchCounts('main', 200, 13)],
          strict,
          after(200),
          new Set(['build-193'])
        )
      ).toMatchObject({ outcome: 'dropped', cause: 'breakages' });
    });
  });

  describe('a test that stopped failing', () => {
    // 10 of 150 failed, the last at build 100, then 50 clean builds: 3.3 failures missed at 6.7%
    const pattern = `${'.........x'.repeat(10)}${'.'.repeat(50)}`;
    const counts = [branchCounts('main', 150, 10)];

    it('is dropped as fixed once it missed enough failures, a day after its last one', () => {
      expect(checkFlakyTest([setupBuilds(pattern)], counts, strict, after(100, 24))).toEqual({
        outcome: 'dropped',
        cause: 'fixed',
        reason: 'fixed, no failures in the 50 builds on main since 2026-10-05',
      });
    });

    it('is dropped as fixed with an infra failure since its last failure', () => {
      // build 140 failed on infrastructure only, among the 50 clean builds
      const withInfra = `${'.........x'.repeat(10)}${'.'.repeat(39)}x${'.'.repeat(10)}`;
      expect(
        checkFlakyTest(
          [setupBuilds(withInfra)],
          [branchCounts('main', 150, 11)],
          strict,
          after(150),
          new Set(['build-140'])
        )
      ).toEqual({
        outcome: 'dropped',
        cause: 'fixed',
        reason: 'fixed, no failures in the 50 builds on main since 2026-10-05',
      });
    });

    it('is kept within a day of its last failure', () => {
      expect(checkFlakyTest([setupBuilds(pattern)], counts, strict, after(100, 23))).toEqual({
        outcome: 'none',
      });
    });

    it('is kept until it missed enough failures', () => {
      // 15 clean builds: 1.3 failures missed at 8.7%
      const fewer = `${'.........x'.repeat(10)}${'.'.repeat(15)}`;
      expect(
        checkFlakyTest([setupBuilds(fewer)], [branchCounts('main', 115, 10)], strict, after(500))
      ).toEqual({ outcome: 'none' });
    });

    it('is kept while it still fails on another branch it qualifies on', () => {
      const setups = [setupBuilds(pattern), setupBuilds('.........x'.repeat(10), 1000, '9.6')];
      const bothCounts = [...counts, branchCounts('9.6', 100, 10)];
      expect(checkFlakyTest(setups, bothCounts, strict, after(1100, 24))).toEqual({
        outcome: 'none',
      });
    });

    it('is judged in a pipeline judged on its own by that pipeline’s builds only', () => {
      // stopped failing in the pipelines judged together, still failing in FIPS on the same branch
      const fips = {
        ...setupBuilds('.........x'.repeat(10), 1000),
        pipeline: 'kibana-fips',
        setup: 'kibana-fips a.config.ts stateful-classic local',
      };
      const fipsCounts = [...counts, { ...branchCounts('main', 100, 10), pipeline: 'kibana-fips' }];
      expect(
        checkFlakyTest([setupBuilds(pattern), fips], fipsCounts, strict, after(1100, 24))
      ).toEqual({ outcome: 'none' });

      // stopped failing in FIPS too, 20 builds ago: dropped, the least fixed pipeline named
      const fixedInFips = {
        ...fips,
        builds: setupBuilds(`${'.........x'.repeat(10)}${'.'.repeat(20)}`, 1000).builds,
      };
      const fixedCounts = [
        ...counts,
        { ...branchCounts('main', 120, 10), pipeline: 'kibana-fips' },
      ];
      expect(
        checkFlakyTest([setupBuilds(pattern), fixedInFips], fixedCounts, strict, after(1100, 24))
      ).toMatchObject({
        outcome: 'dropped',
        cause: 'fixed',
        reason: expect.stringContaining('builds on main in kibana-fips since'),
      });
    });

    it('is judged on its failure rate without its breakages', () => {
      // 5 of 110 failed outside a 20 build breakage: 1.4 failures missed, 5.8 with the breakage
      const flaky = '.........x'.repeat(5);
      const withBreakage = `${'.'.repeat(30)}${'x'.repeat(20)}${flaky}${'.'.repeat(30)}`;
      const breakageCounts = [branchCounts('main', 130, 25)];
      expect(
        checkFlakyTest([setupBuilds(withBreakage)], breakageCounts, strict, after(100, 24))
      ).toMatchObject({ outcome: 'kept' });
    });

    it('counts a breakage as its last failure', () => {
      // 10 of 145 failed outside a 12 build breakage that ended 5 builds ago: 35 clean builds
      // since the failure before it would be enough, the 5 since the breakage are not
      const breakageSince = `${'.........x'.repeat(10)}${'.'.repeat(30)}${'x'.repeat(12)}.....`;
      expect(
        checkFlakyTest(
          [setupBuilds(breakageSince)],
          [branchCounts('main', 157, 22)],
          strict,
          after(157, 48)
        )
      ).toEqual({
        outcome: 'kept',
        breakageBuilds: 12,
        infraFailures: [],
        flakiestBranch: { branch: 'main', builds: 145, failedBuilds: 10, buildFailRate: 10 / 145 },
      });
    });
  });
});

describe('checkFlakyTest with the recent builds rule', () => {
  const fast = { ...thresholds, minFailRate: 0.03, recentBuilds: 15, minRecentFailedBuilds: 3 };
  const after = (last: number) => new Date(FIRST_BUILD_AT + (last + 1) * HOUR_MS);
  const newest = (...buildNumbers: number[]) => [
    { branch: 'main', builds: 15, failedBuildIds: buildNumbers.map((number) => `build-${number}`) },
  ];

  it('drops a test whose newest failures are a breakage that is over', () => {
    // 3 of 200 failed, in a row
    const setups = [setupBuilds(`${'.'.repeat(190)}xxx.......`)];

    expect(
      checkFlakyTest(
        setups,
        [branchCounts('main', 200, 3)],
        fast,
        after(200),
        new Set(),
        newest(191, 192, 193)
      )
    ).toEqual({
      outcome: 'dropped',
      cause: 'breakages',
      reason:
        'below the thresholds without its breakage, 3 builds in a row failing every attempt ' +
        'on main (#191 to #193) in kibana-on-merge a.config.ts stateful-classic local',
    });
  });

  it('drops a test that has enough failed newest builds only with its infra failures', () => {
    // 3 of 200 failed, at builds 189, 193 and 197
    const setups = [setupBuilds(`${'.'.repeat(188)}x...x...x...`)];

    expect(
      checkFlakyTest(
        setups,
        [branchCounts('main', 200, 3)],
        fast,
        after(200),
        new Set(['build-193']),
        newest(189, 193, 197)
      )
    ).toEqual({
      outcome: 'dropped',
      cause: 'infra',
      reason: 'below the thresholds without its infra failure (build #193)',
    });
  });

  it('keeps a test with enough failed newest builds without its infra failures', () => {
    // 4 of 200 failed, at builds 185, 189, 193 and 197, one of them on infrastructure
    const setups = [setupBuilds(`${'.'.repeat(184)}x...x...x...x...`)];

    expect(
      checkFlakyTest(
        setups,
        [branchCounts('main', 200, 4)],
        fast,
        after(200),
        new Set(['build-189']),
        newest(185, 189, 193, 197)
      )
    ).toEqual({
      outcome: 'kept',
      breakageBuilds: 0,
      infraFailures: [{ branch: 'main', buildNumber: 189 }],
      flakiestBranch: {
        branch: 'main',
        builds: 200,
        failedBuilds: 3,
        buildFailRate: 3 / 200,
        recentBuilds: 15,
        recentFailedBuilds: 3,
      },
      recentBuilds: newest(185, 193, 197),
    });
  });

  it('keeps a test above the rate only with a breakage that is over, on its newest builds', () => {
    // 15 of 400 failed (3.75%): 12 in a row, then 3 that passed on a retry, 3 of 388 without them
    const setups = [
      setupBuilds(`${'.'.repeat(200)}${'x'.repeat(12)}${'.'.repeat(176)}r...r...r...`),
    ];
    const counts = [branchCounts('main', 400, 15)];

    expect(
      checkFlakyTest(setups, counts, fast, after(400), new Set(), newest(389, 393, 397))
    ).toEqual({
      outcome: 'kept',
      breakageBuilds: 12,
      infraFailures: [],
      flakiestBranch: {
        branch: 'main',
        builds: 388,
        failedBuilds: 3,
        buildFailRate: 3 / 388,
        recentBuilds: 15,
        recentFailedBuilds: 3,
      },
      recentBuilds: newest(389, 393, 397),
    });
    // without its newest builds it is below the thresholds, so the report reads them for it too
    expect(checkFlakyTest(setups, counts, fast, after(400))).toMatchObject({
      outcome: 'dropped',
      cause: 'breakages',
    });
  });

  it('keeps a test above the rate only with its infra failures, on its newest builds', () => {
    // 7 of 200 failed (3.5%): 4 on infrastructure, then 3 at builds 189, 193 and 197
    const setups = [
      setupBuilds(
        `${'.'.repeat(19)}x${`${'.'.repeat(39)}x`.repeat(3)}${'.'.repeat(48)}x...x...x...`
      ),
    ];
    const infraBuildIds = new Set(['build-20', 'build-60', 'build-100', 'build-140']);

    expect(
      checkFlakyTest(
        setups,
        [branchCounts('main', 200, 7)],
        fast,
        after(200),
        infraBuildIds,
        newest(189, 193, 197)
      )
    ).toEqual({
      outcome: 'kept',
      breakageBuilds: 0,
      infraFailures: [20, 60, 100, 140].map((buildNumber) => ({ branch: 'main', buildNumber })),
      flakiestBranch: {
        branch: 'main',
        builds: 200,
        failedBuilds: 3,
        buildFailRate: 3 / 200,
        recentBuilds: 15,
        recentFailedBuilds: 3,
      },
      recentBuilds: newest(189, 193, 197),
    });
  });
});

describe('branchStatsWithoutInfraFailures', () => {
  const stats = (failedBuilds: number, pipeline?: string) => ({
    branch: 'main',
    ...(pipeline ? { pipeline } : {}),
    builds: 10,
    failedBuilds,
    buildFailRate: failedBuilds / 10,
    lastFailedBuildUrl: 'https://buildkite.com/elastic/kibana-on-merge/builds/6',
  });

  it('takes them off the failed builds of their branch and pipeline, keeping the builds', () => {
    const cloud = 'appex-qa-serverless-kibana-scout-tests';
    expect(
      branchStatsWithoutInfraFailures(
        [stats(3), stats(4, cloud)],
        [
          { branch: 'main', buildNumber: 6 },
          { branch: 'main', pipeline: cloud, buildNumber: 7 },
          { branch: 'main', pipeline: cloud, buildNumber: 8 },
        ]
      )
    ).toEqual([
      { ...stats(3), failedBuilds: 2, buildFailRate: 0.2 },
      { ...stats(4, cloud), failedBuilds: 2, buildFailRate: 0.2 },
    ]);
  });

  it('leaves the stats as they are without them', () => {
    expect(branchStatsWithoutInfraFailures([stats(3)], [])).toEqual([stats(3)]);
  });
});

describe('classifyTest', () => {
  it('is flaky when the test also passed cleanly', () => {
    expect(classifyTest({ runs: 50, fails: 5, retryFlakes: 0 })).toBe('flaky');
  });

  it('is flaky when every execution failed but some recovered on an in-run retry', () => {
    expect(classifyTest({ runs: 20, fails: 20, retryFlakes: 18 })).toBe('flaky');
  });

  it('is consistently failing when it never passed', () => {
    expect(classifyTest({ runs: 20, fails: 20, retryFlakes: 0 })).toBe('consistently-failing');
  });
});

describe('rankTests', () => {
  it('orders by failed builds, then failure rate on the flakiest branch, then most recent failure', () => {
    const flakiest = (buildFailRate: number) => ({
      branch: 'main',
      builds: 100,
      failedBuilds: 2,
      buildFailRate,
    });
    const entries = [
      { id: 'a', failedBuilds: 2, buildFailRate: 0.5, lastFailedAt: new Date('2026-09-01') },
      { id: 'b', failedBuilds: 5, buildFailRate: 0.1, lastFailedAt: new Date('2026-09-01') },
      { id: 'c', failedBuilds: 2, buildFailRate: 0.5, lastFailedAt: new Date('2026-09-03') },
      { id: 'd', failedBuilds: 2, buildFailRate: 0.9, lastFailedAt: new Date('2026-09-01') },
      // the flakiest branch rate outranks the diluted total when present
      {
        id: 'e',
        failedBuilds: 2,
        buildFailRate: 0.01,
        flakiestBranch: flakiest(0.95),
        lastFailedAt: new Date('2026-09-01'),
      },
    ];

    expect(rankTests(entries).map((entry) => entry.id)).toEqual(['b', 'e', 'd', 'c', 'a']);
    expect(entries.map((entry) => entry.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});

describe('latestRunAcrossBranches', () => {
  const branch = (name: string, latestRun?: { status: string; timestamp: Date }) => ({
    branch: name,
    builds: 10,
    failedBuilds: 1,
    buildFailRate: 0.1,
    latestRun,
  });

  it('returns the newest per-branch run tagged with its branch', () => {
    expect(
      latestRunAcrossBranches([
        branch('main', { status: 'passed', timestamp: new Date('2026-09-06T00:00:00.000Z') }),
        branch('9.4'),
        branch('9.5', { status: 'failed', timestamp: new Date('2026-09-06T12:00:00.000Z') }),
      ])
    ).toEqual({
      status: 'failed',
      timestamp: new Date('2026-09-06T12:00:00.000Z'),
      branch: '9.5',
    });
  });

  it('is undefined without any run', () => {
    expect(latestRunAcrossBranches(undefined)).toBeUndefined();
    expect(latestRunAcrossBranches([branch('main')])).toBeUndefined();
  });
});

describe('ScoutFlakyTests.fromElasticsearch', () => {
  const log = new ToolingLog();
  const es = {} as any;
  const options = {
    ...DEFAULT_FLAKY_TEST_REPORT_OPTIONS,
    thresholds: { ...thresholds, maxTests: 1 },
    now: new Date('2026-09-07T00:00:00.000Z'),
  };

  const statsRow = (overrides: Partial<queries.TestStatsRow>): queries.TestStatsRow => ({
    testId: 't',
    framework: 'jest',
    runs: 100,
    fails: 10,
    retryFlakes: 0,
    builds: 100,
    failedBuilds: 10,
    failedBranches: 1,
    firstFailedAt: new Date('2026-09-01T00:00:00.000Z'),
    lastFailedAt: new Date('2026-09-06T00:00:00.000Z'),
    ...overrides,
  });

  const activeBranch = (overrides: Partial<FlakyTestBranchStats> = {}): FlakyTestBranchStats => ({
    branch: 'main',
    builds: 100,
    failedBuilds: 10,
    buildFailRate: 0.1,
    latestExecutionAt: new Date('2026-09-06T23:00:00.000Z'),
    latestRun: { status: 'passed', timestamp: new Date('2026-09-06T23:00:00.000Z') },
    ...overrides,
  });

  const activeBranchStats = (testIds: string[]) =>
    new Map(testIds.map((testId) => [testId, [activeBranch()]]));

  /** Counts on `main` that clear the thresholds. */
  const mainCounts = (
    overrides: Partial<queries.BranchCountsRow> = {}
  ): queries.BranchCountsRow => ({
    branch: 'main',
    builds: 100,
    failedBuilds: 10,
    ...overrides,
  });
  const qualifyingFlakiestBranch = {
    branch: 'main',
    builds: 100,
    failedBuilds: 10,
    buildFailRate: 0.1,
  };

  /** Branch counts where every test in `testIds` qualifies on `main`. */
  const activeCounts = (testIds: string[]) =>
    new Map(testIds.map((testId) => [testId, [mainCounts()]]));

  beforeEach(() => {
    jest.spyOn(queries, 'fetchSetupBuilds').mockResolvedValue({ byTest: new Map(), truncated: [] });
    jest.spyOn(queries, 'fetchInfraFailureBuilds').mockResolvedValue(new Map());
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    { success: true, prDays: 5, expectedDays: 5, start: '2026-09-02' },
    { success: true, prDays: 10, expectedDays: 7, start: '2026-08-31' },
    { success: false, prDays: 5, expectedDays: 5, start: '2026-09-02' },
  ])(
    'keeps the branch window with a $prDays-day PR lookback and PR discovery success=$success',
    async ({ success, prDays, expectedDays, start }) => {
      const row = statsRow({});
      const details = { testId: 't', filePath: 'a.test.ts', owners: [], areas: [] };
      jest
        .spyOn(queries, 'fetchFailingFiles')
        .mockResolvedValue([{ framework: 'jest', filePath: 'a.test.ts' }]);
      jest.spyOn(queries, 'fetchTestStats').mockResolvedValue([row]);
      jest.spyOn(queries, 'fetchBranchCounts').mockResolvedValue(activeCounts(['t']));
      jest.spyOn(queries, 'fetchTestMetadata').mockResolvedValue(new Map([['t', details]]));
      jest.spyOn(queries, 'fetchBranchStats').mockResolvedValue(activeBranchStats(['t']));
      jest.spyOn(queries, 'fetchTargetStats').mockResolvedValue(new Map());
      const errors = jest.spyOn(queries, 'fetchTestErrors').mockResolvedValue(new Map());
      jest.spyOn(queries, 'fetchSampleFailures').mockResolvedValue(new Map());
      jest.spyOn(queries, 'fetchFilePipelineStats').mockResolvedValue(new Map());
      const discovery = jest.spyOn(pullRequests, 'fetchPullRequestTests');
      const failures = {
        headRefs: [
          'owner:branch-1',
          'owner:branch-2',
          'owner:branch-3',
          'owner:branch-4',
          'owner:branch-5',
          'owner:branch-6',
          'owner:branch-7',
        ],
        freshHeadRefs: ['owner:branch-1', 'owner:branch-2'],
        targetBranches: ['main'],
        lastFailedAt: options.now,
        skipped: false,
      };
      if (success) {
        discovery.mockResolvedValue([
          { row: { ...row, failedBuilds: 7 }, metadata: details, failures },
        ]);
      } else {
        discovery.mockRejectedValue(new Error('PR query timed out'));
      }
      const { data } = await ScoutFlakyTests.fromElasticsearch(
        es,
        {
          ...options,
          thresholds: { ...options.thresholds, minFailedPRs: 7, prLookbackDays: prDays },
        },
        log
      );
      expect(data.thresholds.prLookbackDays).toBe(expectedDays);
      expect(discovery.mock.calls[0][1].from).toEqual(new Date(start));
      expect(errors.mock.calls[0][1].from).toEqual(new Date('2026-08-31T00:00:00Z'));
      expect(data.flaky).toMatchObject([
        { testId: 't', failedBuilds: 10, flakiestBranch: qualifyingFlakiestBranch },
      ]);
      expect(data.flaky[0].pullRequestFailures).toEqual(success ? failures : undefined);
    }
  );

  it('rejects a non-positive or fractional lookback', async () => {
    await expect(
      ScoutFlakyTests.fromElasticsearch(es, { ...options, lookbackDays: 0 }, log)
    ).rejects.toThrow('lookbackDays must be a positive integer, got 0');
    await expect(
      ScoutFlakyTests.fromElasticsearch(es, { ...options, lookbackDays: 1.5 }, log)
    ).rejects.toThrow('lookbackDays must be a positive integer, got 1.5');
  });

  it('rejects an empty classification list', async () => {
    await expect(
      ScoutFlakyTests.fromElasticsearch(es, { ...options, classifications: [] }, log)
    ).rejects.toThrow('classifications must include at least one of');
  });

  it('drops tests of an excluded classification before the per-test lookups', async () => {
    jest
      .spyOn(queries, 'fetchFailingFiles')
      .mockResolvedValue([{ framework: 'jest', filePath: 'a.test.ts' }]);
    jest
      .spyOn(queries, 'fetchTestStats')
      .mockResolvedValue([
        statsRow({ testId: 'jest-flaky', failedBuilds: 3 }),
        statsRow({ testId: 'jest-broken', runs: 20, fails: 20, builds: 20, failedBuilds: 20 }),
      ]);
    const fetchBranchCounts = jest
      .spyOn(queries, 'fetchBranchCounts')
      .mockResolvedValue(activeCounts(['jest-flaky']));
    jest.spyOn(queries, 'fetchTestMetadata').mockResolvedValue(new Map());
    const fetchBranchStats = jest
      .spyOn(queries, 'fetchBranchStats')
      .mockResolvedValue(activeBranchStats(['jest-flaky']));
    jest.spyOn(queries, 'fetchTargetStats').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchTestErrors').mockResolvedValue(new Map());
    const fetchSampleFailures = jest
      .spyOn(queries, 'fetchSampleFailures')
      .mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchFilePipelineStats').mockResolvedValue(new Map());

    const { data: report } = await ScoutFlakyTests.fromElasticsearch(
      es,
      { ...options, classifications: ['flaky'] },
      log
    );

    expect(report.scope.classifications).toEqual(['flaky']);
    expect(report.flaky.map((entry) => entry.testId)).toEqual(['jest-flaky']);
    expect(report.consistentlyFailing).toEqual([]);
    expect(report.summary).toEqual({
      totalFlaky: 1,
      totalConsistentlyFailing: 0,
      flakyByFramework: { jest: 1 },
      flakyByBranch: { main: 1 },
    });
    // the excluded classification never reaches the per-branch check either
    expect(fetchBranchCounts).toHaveBeenCalledWith(
      es,
      expect.anything(),
      [expect.objectContaining({ testId: 'jest-flaky' })],
      options.thresholds
    );
    expect(fetchBranchStats).toHaveBeenCalledWith(es, expect.anything(), [
      expect.objectContaining({ testId: 'jest-flaky' }),
    ]);
    expect(fetchSampleFailures).toHaveBeenCalledWith(
      es,
      expect.anything(),
      ['jest-flaky'],
      options.samplesPerTest
    );
  });

  it('aggregates per framework, classifies, ranks, caps and decorates the result', async () => {
    jest.spyOn(queries, 'fetchFailingFiles').mockResolvedValue([
      { framework: 'jest', filePath: 'a.test.ts' },
      { framework: 'jest', filePath: 'b.test.ts' },
      { framework: 'playwright', filePath: 'c.spec.ts' },
    ]);
    const fetchTestStats = jest
      .spyOn(queries, 'fetchTestStats')
      .mockImplementation(async (_es, _scope, framework) =>
        framework === 'jest'
          ? [
              statsRow({ testId: 'jest-flaky-low', failedBuilds: 3 }),
              statsRow({ testId: 'jest-flaky-high', failedBuilds: 30 }),
              statsRow({
                testId: 'jest-broken',
                runs: 20,
                fails: 20,
                builds: 20,
                failedBuilds: 20,
              }),
              statsRow({ testId: 'jest-rare', failedBuilds: 1, fails: 1 }),
            ]
          : [statsRow({ testId: 'pw-flaky', framework: 'playwright', failedBuilds: 5 })]
      );
    const fetchBranchCounts = jest.spyOn(queries, 'fetchBranchCounts').mockResolvedValue(
      new Map([
        ...activeCounts(['jest-flaky-low', 'jest-broken', 'pw-flaky']),
        [
          'jest-flaky-high',
          [
            mainCounts({ builds: 90, failedBuilds: 30 }),
            // 9.5 never failed it
            mainCounts({
              branch: '9.5',
              builds: 10,
              failedBuilds: 0,
            }),
          ],
        ],
      ])
    );
    jest.spyOn(queries, 'fetchTestMetadata').mockResolvedValue(
      new Map([
        [
          'jest-flaky-high',
          {
            testId: 'jest-flaky-high',
            title: 'flakes a lot',
            suiteTitle: 'flaky suite',
            filePath: 'a.test.ts',
            configPath: 'jest.config.js',
            configCategory: 'unit-test',
            owners: ['elastic/team'],
            areas: ['platform'],
          },
        ],
      ])
    );
    const fetchSampleFailures = jest
      .spyOn(queries, 'fetchSampleFailures')
      .mockResolvedValue(
        new Map([
          [
            'jest-flaky-high',
            [{ message: 'boom', buildUrl: 'https://b/1', timestamp: new Date('2026-09-06') }],
          ],
        ])
      );
    const targetStats = [
      {
        mode: 'unknown',
        type: 'local',
        builds: 100,
        failedBuilds: 30,
        buildFailRate: 0.3,
        lastFailedAt: new Date('2026-09-06T00:00:00.000Z'),
      },
    ];
    const fetchTargetStats = jest
      .spyOn(queries, 'fetchTargetStats')
      .mockResolvedValue(new Map([['jest-flaky-high', targetStats]]));
    const errors = [
      {
        key: 'boom',
        message: 'boom',
        buildsCount: 2,
        byPipeline: [{ pipeline: 'kibana-on-merge', buildsCount: 2, buildIds: ['b1', 'b2'] }],
        branches: ['main'],
        targets: ['unknown'],
        firstFailedAt: new Date('2026-09-01T00:00:00.000Z'),
        lastFailedAt: new Date('2026-09-06T00:00:00.000Z'),
        lastFailedBuildUrl: 'https://b/1',
        lastFailedJobId: 'job-1',
      },
    ];
    const fetchTestErrors = jest
      .spyOn(queries, 'fetchTestErrors')
      .mockResolvedValue(new Map([['jest-flaky-high', errors]]));
    const fetchBranchStats = jest.spyOn(queries, 'fetchBranchStats').mockResolvedValue(
      new Map([
        [
          'jest-flaky-high',
          [
            activeBranch({
              branch: 'main',
              builds: 90,
              failedBuilds: 30,
              buildFailRate: 30 / 90,
              latestExecutionAt: new Date('2026-09-06T06:00:00.000Z'),
              latestRun: { status: 'passed', timestamp: new Date('2026-09-06T06:00:00.000Z') },
            }),
            activeBranch({
              branch: '9.5',
              builds: 10,
              failedBuilds: 0,
              buildFailRate: 0,
              latestExecutionAt: undefined,
              latestRun: { status: 'skipped', timestamp: new Date('2026-09-06T12:00:00.000Z') },
            }),
          ],
        ],
        ['jest-broken', [activeBranch()]],
      ])
    );
    const pipelineStats = [
      {
        pipeline: 'kibana-on-merge',
        builds: 90,
        failedBuilds: 30,
        buildFailRate: 30 / 90,
        failedBranches: 1,
        lastFailedAt: new Date('2026-09-06T00:00:00.000Z'),
        lastFailedBuildUrl: 'https://buildkite.com/elastic/kibana-on-merge/builds/1',
      },
    ];
    const fetchFilePipelineStats = jest
      .spyOn(queries, 'fetchFilePipelineStats')
      .mockResolvedValue(new Map([[queries.fileStatsKey('jest', 'a.test.ts'), pipelineStats]]));

    const { data: report } = await ScoutFlakyTests.fromElasticsearch(es, options, log);

    expect(fetchTestStats).toHaveBeenCalledTimes(2);
    expect(fetchTestStats).toHaveBeenCalledWith(es, expect.anything(), 'jest', [
      'a.test.ts',
      'b.test.ts',
    ]);
    expect(fetchTestStats).toHaveBeenCalledWith(es, expect.anything(), 'playwright', ['c.spec.ts']);

    expect(report.window).toEqual({
      lookbackDays: 7,
      from: new Date('2026-08-31T00:00:00.000Z'),
      to: new Date('2026-09-07T00:00:00.000Z'),
    });
    expect(report.summary).toEqual({
      totalFlaky: 1,
      totalConsistentlyFailing: 1,
      flakyByFramework: { jest: 1 },
      flakyByBranch: { main: 1 },
    });

    // maxTests = 1 keeps only the highest ranked flaky test
    expect(report.flaky.map((entry) => entry.testId)).toEqual(['jest-flaky-high']);
    expect(report.flaky[0]).toMatchObject({
      framework: 'jest',
      title: 'flakes a lot',
      suiteTitle: 'flaky suite',
      filePath: 'a.test.ts',
      configPath: 'jest.config.js',
      configCategory: 'unit-test',
      owners: ['elastic/team'],
      passes: 90,
      buildFailRate: 0.3,
      // the branch it qualified on, at its own undiluted rate
      flakiestBranch: { branch: 'main', builds: 90, failedBuilds: 30, buildFailRate: 30 / 90 },
      // the newest run across branches
      latestRun: { status: 'skipped', branch: '9.5' },
      byBranch: [
        { branch: 'main', builds: 90, failedBuilds: 30, latestRun: { status: 'passed' } },
        { branch: '9.5', builds: 10, failedBuilds: 0, latestRun: { status: 'skipped' } },
      ],
      byTarget: targetStats,
      sampleFailures: [{ message: 'boom', buildUrl: 'https://b/1' }],
      errors,
    });

    expect(report.consistentlyFailing.map((entry) => entry.testId)).toEqual(['jest-broken']);
    expect(report.consistentlyFailing[0]).toMatchObject({
      title: '(unknown)',
      filePath: '(unknown)',
      owners: [],
      flakiestBranch: qualifyingFlakiestBranch,
      byTarget: [],
      sampleFailures: [],
      errors: [],
    });
    expect(report.consistentlyFailing[0].suiteTitle).toBeUndefined();

    // one file entry per (framework, path) over both lists, carrying the per-pipeline breakdown
    expect(report.files).toEqual([
      {
        filePath: 'a.test.ts',
        framework: 'jest',
        testIds: ['jest-flaky-high'],
        byPipeline: pipelineStats,
      },
      { filePath: '(unknown)', framework: 'jest', testIds: ['jest-broken'], byPipeline: [] },
    ]);

    // the per-branch check runs for every test whose totals may qualify, before the cap;
    // `jest-rare` failed in a single build and is out already
    expect(fetchBranchCounts).toHaveBeenCalledWith(
      es,
      expect.anything(),
      ['jest-flaky-low', 'jest-flaky-high', 'jest-broken', 'pw-flaky'].map((testId) =>
        expect.objectContaining({ testId })
      ),
      options.thresholds
    );

    // per-test lookups only run for admitted tests
    const admittedIds = ['jest-flaky-high', 'jest-broken'];
    const admitted = admittedIds.map((testId) =>
      expect.objectContaining({ testId, framework: 'jest' })
    );
    expect(fetchBranchStats).toHaveBeenCalledWith(es, expect.anything(), admitted);
    expect(fetchTargetStats).toHaveBeenCalledWith(es, expect.anything(), admitted);
    expect(fetchTestErrors).toHaveBeenCalledWith(es, expect.anything(), admitted);
    expect(fetchSampleFailures).toHaveBeenCalledWith(
      es,
      expect.anything(),
      admittedIds,
      options.samplesPerTest
    );
    expect(fetchFilePipelineStats).toHaveBeenCalledWith(es, expect.anything(), admitted);
  });

  it('checks thresholds per branch before ranking, so the cap is filled with tests that qualify', async () => {
    jest.spyOn(queries, 'fetchFailingFiles').mockResolvedValue([
      { framework: 'jest', filePath: 'a.test.ts' },
      { framework: 'jest', filePath: 'b.test.ts' },
    ]);
    jest.spyOn(queries, 'fetchTestStats').mockResolvedValue([
      // 12 of 1000 in total is 1.2%, above the 1% required, but spread thin over two branches
      statsRow({ testId: 'diluted', builds: 1000, failedBuilds: 12 }),
      // 6 of 600 in total is 1%; on 9.5 alone it is 5 of 100
      statsRow({ testId: 'flaky-on-9.5', builds: 600, failedBuilds: 6 }),
      statsRow({ testId: 'still-running', failedBuilds: 20 }),
    ]);
    // `diluted` outranks `flaky-on-9.5` and would have taken a slot had the check happened after the cap
    const fetchBranchCounts = jest
      .spyOn(queries, 'fetchBranchCounts')
      .mockResolvedValue(
        new Map([
          [
            'diluted',
            [
              mainCounts({ builds: 500, failedBuilds: 4 }),
              mainCounts({ branch: '9.5', builds: 500, failedBuilds: 8 }),
            ],
          ],
          [
            'flaky-on-9.5',
            [
              mainCounts({ builds: 500, failedBuilds: 1 }),
              mainCounts({ branch: '9.5', builds: 100, failedBuilds: 5 }),
            ],
          ],
          ...activeCounts(['still-running']),
        ])
      );
    const fetchTestMetadata = jest.spyOn(queries, 'fetchTestMetadata').mockResolvedValue(new Map());
    const fetchBranchStats = jest
      .spyOn(queries, 'fetchBranchStats')
      .mockResolvedValue(activeBranchStats(['flaky-on-9.5', 'still-running']));
    jest.spyOn(queries, 'fetchTargetStats').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchTestErrors').mockResolvedValue(new Map());
    const fetchSampleFailures = jest
      .spyOn(queries, 'fetchSampleFailures')
      .mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchFilePipelineStats').mockResolvedValue(new Map());

    const { data: report } = await ScoutFlakyTests.fromElasticsearch(
      es,
      { ...options, thresholds: { ...thresholds, minFailRate: 0.02, maxTests: 2 } },
      log
    );

    expect(fetchBranchCounts).toHaveBeenCalledWith(
      es,
      expect.anything(),
      ['diluted', 'flaky-on-9.5', 'still-running'].map((testId) =>
        expect.objectContaining({ testId })
      ),
      { ...thresholds, minFailRate: 0.02, maxTests: 2 }
    );
    // `still-running` failed in more builds; `flaky-on-9.5` qualifies on 9.5 despite its 1% total
    expect(report.flaky.map((entry) => entry.testId)).toEqual(['still-running', 'flaky-on-9.5']);
    expect(report.flaky[1]).toMatchObject({
      buildFailRate: 0.01,
      flakiestBranch: { branch: '9.5', builds: 100, failedBuilds: 5, buildFailRate: 0.05 },
    });
    expect(report.summary.totalFlaky).toBe(2);
    expect(report.files.map((file) => file.testIds)).toEqual([['still-running', 'flaky-on-9.5']]);
    // the dropped tests are gone before any further lookup
    expect(fetchTestMetadata).toHaveBeenCalledTimes(1);
    expect(fetchBranchStats).toHaveBeenCalledWith(es, expect.anything(), [
      expect.objectContaining({ testId: 'still-running' }),
      expect.objectContaining({ testId: 'flaky-on-9.5' }),
    ]);
    expect(fetchSampleFailures).toHaveBeenCalledWith(
      es,
      expect.anything(),
      ['still-running', 'flaky-on-9.5'],
      options.samplesPerTest
    );
  });

  it('leaves out flaky tests whose failures are breakages before ranking, so the cap is filled with flaky tests', async () => {
    jest
      .spyOn(queries, 'fetchFailingFiles')
      .mockResolvedValue([{ framework: 'jest', filePath: 'a.test.ts' }]);
    jest.spyOn(queries, 'fetchTestStats').mockResolvedValue([
      // outranks `flaky` and would take the only slot
      statsRow({ testId: 'broken', failedBuilds: 20 }),
      statsRow({ testId: 'flaky' }),
      statsRow({ testId: 'never-passed', runs: 20, fails: 20, builds: 20, failedBuilds: 20 }),
    ]);
    jest
      .spyOn(queries, 'fetchBranchCounts')
      .mockResolvedValue(activeCounts(['broken', 'flaky', 'never-passed']));
    jest
      .spyOn(queries, 'fetchTestMetadata')
      .mockResolvedValue(
        new Map([
          [
            'broken',
            { testId: 'broken', title: 'breaks', filePath: 'a.test.ts', owners: [], areas: [] },
          ],
        ])
      );
    const fetchSetupBuilds = jest.spyOn(queries, 'fetchSetupBuilds').mockResolvedValue({
      byTest: new Map([
        ['broken', [setupBuilds(`${'.'.repeat(80)}${'x'.repeat(20)}`)]],
        ['flaky', [setupBuilds(`${'.....x....'.repeat(10)}`)]],
      ]),
      truncated: [],
    });
    const fetchBranchStats = jest
      .spyOn(queries, 'fetchBranchStats')
      .mockResolvedValue(activeBranchStats(['flaky']));
    jest.spyOn(queries, 'fetchTargetStats').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchTestErrors').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchSampleFailures').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchFilePipelineStats').mockResolvedValue(new Map());
    const info = jest.spyOn(log, 'info');

    const { data: report } = await ScoutFlakyTests.fromElasticsearch(es, options, log);

    // only flaky tests are checked: one that never passed is no flaky issue either way
    expect(fetchSetupBuilds).toHaveBeenCalledWith(es, expect.anything(), [
      expect.objectContaining({ testId: 'broken' }),
      expect.objectContaining({ testId: 'flaky' }),
    ]);
    expect(report.flaky.map((entry) => entry.testId)).toEqual(['flaky']);
    expect(report.consistentlyFailing.map((entry) => entry.testId)).toEqual(['never-passed']);
    expect(fetchBranchStats).toHaveBeenCalledWith(es, expect.anything(), [
      expect.objectContaining({ testId: 'flaky' }),
      expect.objectContaining({ testId: 'never-passed' }),
    ]);
    expect(info).toHaveBeenCalledWith(
      'Dropped a.test.ts › breaks from the report: broken right now, 20 builds in a row failing ' +
        'every attempt on main (#81 to #100) in kibana-on-merge a.config.ts stateful-classic local'
    );
  });

  it('records the days no retry rescued on the branches of the tests checked for breakages', async () => {
    jest
      .spyOn(queries, 'fetchFailingFiles')
      .mockResolvedValue([{ framework: 'jest', filePath: 'a.test.ts' }]);
    jest
      .spyOn(queries, 'fetchTestStats')
      .mockResolvedValue([
        statsRow({ testId: 'flaky' }),
        statsRow({ testId: 'never-passed', runs: 20, fails: 20, builds: 20, failedBuilds: 20 }),
      ]);
    jest
      .spyOn(queries, 'fetchBranchCounts')
      .mockResolvedValue(activeCounts(['flaky', 'never-passed']));
    jest.spyOn(queries, 'fetchTestMetadata').mockResolvedValue(new Map());
    const build = (buildNumber: number, outcome: BuildOutcome, failedDaysAgo: number[]) => ({
      buildId: `build-${buildNumber}`,
      buildNumber,
      outcome,
      ranAt: new Date('2026-09-04T10:00:00.000Z'),
      failedAt: new Date('2026-09-04T10:00:00.000Z'),
      failedDaysAgo,
    });
    jest.spyOn(queries, 'fetchSetupBuilds').mockResolvedValue({
      byTest: new Map([
        [
          'flaky',
          [
            {
              branch: 'main',
              setup: 'kibana-on-merge a.config.ts stateful-classic local',
              builds: [build(1, 'failed', [0]), build(2, 'recovered', [2])],
            },
          ],
        ],
      ]),
      truncated: [],
    });
    jest.spyOn(queries, 'fetchBranchStats').mockResolvedValue(
      new Map([
        ['flaky', [activeBranch(), activeBranch({ branch: '9.5' })]],
        ['never-passed', [activeBranch()]],
      ])
    );
    jest.spyOn(queries, 'fetchTargetStats').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchTestErrors').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchSampleFailures').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchFilePipelineStats').mockResolvedValue(new Map());

    const { data: report } = await ScoutFlakyTests.fromElasticsearch(es, options, log);

    expect(
      report.flaky[0].byBranch.map(({ branch, unrecoveredDaysAgo }) => [branch, unrecoveredDaysAgo])
    ).toEqual([
      ['main', [0]],
      // no setup failed it there, so no failure went unrescued
      ['9.5', []],
    ]);
    // only flaky tests are checked for breakages; for the others it is unknown
    expect(report.consistentlyFailing[0].byBranch[0].unrecoveredDaysAgo).toBeUndefined();
  });

  it('counts and ranks a flaky test kept despite a past breakage without the builds of it', async () => {
    jest
      .spyOn(queries, 'fetchFailingFiles')
      .mockResolvedValue([{ framework: 'jest', filePath: 'a.test.ts' }]);
    jest.spyOn(queries, 'fetchTestStats').mockResolvedValue([
      // 20 failed builds, 12 of them in a row
      statsRow({ testId: 'past-breakage', failedBuilds: 20 }),
      statsRow({ testId: 'steady' }),
    ]);
    jest.spyOn(queries, 'fetchBranchCounts').mockResolvedValue(
      new Map([
        ['past-breakage', [mainCounts({ failedBuilds: 20 })]],
        ['steady', [mainCounts()]],
      ])
    );
    jest.spyOn(queries, 'fetchTestMetadata').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchSetupBuilds').mockResolvedValue({
      byTest: new Map([
        [
          'past-breakage',
          [
            setupBuilds(
              `${`${'.'.repeat(9)}x`.repeat(4)}.${'x'.repeat(12)}.` +
                `${`${'.'.repeat(10)}x`.repeat(4)}..`
            ),
          ],
        ],
        ['steady', [setupBuilds(`${'.'.repeat(9)}x`.repeat(10))]],
      ]),
      truncated: [],
    });
    jest
      .spyOn(queries, 'fetchBranchStats')
      .mockResolvedValue(activeBranchStats(['past-breakage', 'steady']));
    jest.spyOn(queries, 'fetchTargetStats').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchTestErrors').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchSampleFailures').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchFilePipelineStats').mockResolvedValue(new Map());
    const info = jest.spyOn(log, 'info');

    const { data: report } = await ScoutFlakyTests.fromElasticsearch(
      es,
      { ...options, thresholds: { ...thresholds, maxTests: 2 } },
      log
    );

    expect(report.flaky.map((entry) => entry.testId)).toEqual(['steady', 'past-breakage']);
    expect(report.flaky[1]).toMatchObject({
      builds: 88,
      failedBuilds: 8,
      buildFailRate: 8 / 88,
      flakiestBranch: { branch: 'main', builds: 88, failedBuilds: 8, buildFailRate: 8 / 88 },
    });
    expect(info).toHaveBeenCalledWith(
      'Kept past-breakage › (unknown), flaky even without its breakages and infra failures; ' +
        'took the 12 builds of its breakages off its counts'
    );
    expect(info).toHaveBeenCalledWith(
      expect.stringMatching(
        /^Checked 2 flaky tests for breakages \(builds in a row failing every attempt, too many to be chance\), infra failures \(builds where every failure matches an infra failure rule\) and fixes in .+: dropped 0 from the report \(0 broken right now, 0 flaky only because of their breakages, 0 flaky only because of their infra failures, 0 fixed: no failures in enough builds since their last one\); kept 1 that are flaky even without their breakages and infra failures, counted without them; 1 unchanged$/
      )
    );
  });

  it('leaves out flaky tests that failed on infrastructure only, and counts the others without those failures', async () => {
    jest
      .spyOn(queries, 'fetchFailingFiles')
      .mockResolvedValue([{ framework: 'playwright', filePath: 'a.spec.ts' }]);
    jest
      .spyOn(queries, 'fetchTestStats')
      .mockResolvedValue([
        statsRow({ testId: 'infra-only', framework: 'playwright', builds: 55, failedBuilds: 2 }),
        statsRow({ testId: 'infra-once', framework: 'playwright', builds: 55, failedBuilds: 3 }),
      ]);
    jest.spyOn(queries, 'fetchBranchCounts').mockResolvedValue(
      new Map([
        ['infra-only', [mainCounts({ builds: 55, failedBuilds: 2 })]],
        ['infra-once', [mainCounts({ builds: 55, failedBuilds: 3 })]],
      ])
    );
    jest.spyOn(queries, 'fetchTestMetadata').mockResolvedValue(
      new Map([
        [
          'infra-only',
          {
            testId: 'infra-only',
            title: 'logs in',
            filePath: 'a.spec.ts',
            owners: [],
            areas: [],
          },
        ],
      ])
    );
    jest.spyOn(queries, 'fetchSetupBuilds').mockResolvedValue({
      byTest: new Map([
        ['infra-only', [setupBuilds(`${'.'.repeat(45)}x....x....`)]],
        ['infra-once', [setupBuilds(`${'.'.repeat(40)}x....x....x....`)]],
      ]),
      truncated: [],
    });
    const fetchInfraFailureBuilds = jest
      .spyOn(queries, 'fetchInfraFailureBuilds')
      .mockResolvedValue(
        new Map([
          ['infra-only', new Set(['build-46', 'build-51'])],
          ['infra-once', new Set(['build-41'])],
        ])
      );
    const fetchBranchStats = jest
      .spyOn(queries, 'fetchBranchStats')
      .mockResolvedValue(activeBranchStats(['infra-once']));
    jest.spyOn(queries, 'fetchTargetStats').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchTestErrors').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchSampleFailures').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchFilePipelineStats').mockResolvedValue(new Map());
    const info = jest.spyOn(log, 'info');

    const { data: report } = await ScoutFlakyTests.fromElasticsearch(
      es,
      { ...options, thresholds: { ...thresholds, maxTests: 2 } },
      log
    );

    expect(fetchInfraFailureBuilds).toHaveBeenCalledWith(es, expect.anything(), [
      expect.objectContaining({ testId: 'infra-only' }),
      expect.objectContaining({ testId: 'infra-once' }),
    ]);
    expect(report.flaky.map((entry) => entry.testId)).toEqual(['infra-once']);
    expect(report.flaky[0]).toMatchObject({
      builds: 55,
      failedBuilds: 2,
      flakiestBranch: { branch: 'main', builds: 55, failedBuilds: 2, buildFailRate: 2 / 55 },
    });
    // its issue shows the same counts as it was judged on
    expect(report.flaky[0].byBranch).toEqual([
      expect.objectContaining({
        branch: 'main',
        builds: 100,
        failedBuilds: 9,
        buildFailRate: 0.09,
      }),
    ]);
    // the dropped test is gone before any further lookup
    expect(fetchBranchStats).toHaveBeenCalledWith(es, expect.anything(), [
      expect.objectContaining({ testId: 'infra-once' }),
    ]);
    expect(info).toHaveBeenCalledWith(
      'Dropped a.spec.ts › logs in from the report: below the thresholds without its 2 infra ' +
        'failures (builds #46, #51)'
    );
    expect(info).toHaveBeenCalledWith(
      'Kept infra-once › (unknown), flaky even without its breakages and infra failures; ' +
        'took 1 infra failure off its failed builds'
    );
    expect(info).toHaveBeenCalledWith(
      expect.stringContaining('1 flaky only because of their infra failures')
    );
  });

  it('reports a test below the rate on a branch that failed in enough of its newest builds', async () => {
    const fast = {
      ...thresholds,
      minFailRate: 0.03,
      recentBuilds: 15,
      minRecentFailedBuilds: 3,
      maxTests: 5,
    };
    const lowRate = { builds: 366, failedBuilds: 3 };
    const rows = [
      statsRow({ testId: 'sudden', ...lowRate }),
      statsRow({ testId: 'spread-out', ...lowRate }),
      statsRow({ testId: 'steady' }),
    ];
    jest
      .spyOn(queries, 'fetchFailingFiles')
      .mockResolvedValue([{ framework: 'jest', filePath: 'a.test.ts' }]);
    jest.spyOn(queries, 'fetchTestStats').mockResolvedValue(rows);
    jest.spyOn(queries, 'fetchBranchCounts').mockResolvedValue(
      new Map([
        ['sudden', [mainCounts(lowRate)]],
        ['spread-out', [mainCounts(lowRate)]],
        ['steady', [mainCounts()]],
      ])
    );
    // only `sudden` failed 3 times in its newest 15 builds
    const fetchRecentBuilds = jest
      .spyOn(queries, 'fetchRecentBuilds')
      .mockResolvedValue(
        new Map([['sudden', [{ branch: 'main', builds: 15, failedBuildIds: ['a', 'b', 'c'] }]]])
      );
    jest.spyOn(queries, 'fetchTestMetadata').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchBranchStats').mockResolvedValue(
      new Map([
        ['sudden', [activeBranch({ ...lowRate, buildFailRate: 3 / 366 })]],
        ['steady', [activeBranch()]],
      ])
    );
    jest.spyOn(queries, 'fetchTargetStats').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchTestErrors').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchSampleFailures').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchFilePipelineStats').mockResolvedValue(new Map());
    const info = jest.spyOn(log, 'info');

    const { data: report } = await ScoutFlakyTests.fromElasticsearch(
      es,
      { ...options, thresholds: fast },
      log
    );

    // `steady` clears the rate, but maybe only with its breakages: its newest builds are read too
    expect(fetchRecentBuilds).toHaveBeenCalledWith(es, expect.anything(), rows, {
      recentBuilds: 15,
      minRecentFailedBuilds: 3,
    });
    expect(report.thresholds).toMatchObject({ recentBuilds: 15, minRecentFailedBuilds: 3 });
    expect(report.flaky.map((entry) => entry.testId)).toEqual(['steady', 'sudden']);
    const recent = { recentBuilds: 15, recentFailedBuilds: 3 };
    expect(report.flaky[1].flakiestBranch).toEqual({
      branch: 'main',
      ...lowRate,
      buildFailRate: 3 / 366,
      ...recent,
    });
    expect(report.flaky[1].byBranch).toEqual([expect.objectContaining(recent)]);
    expect(report.flaky[0].byBranch[0]).not.toHaveProperty('recentBuilds');
    expect(info).toHaveBeenCalledWith(
      expect.stringMatching(
        /^Checked 3 tests branch by branch in .+: 2 qualify \(main: 2\), 1 of them only on its newest builds \(3 failed of the newest 15 on a branch\), 1 clear the thresholds on no single branch$/
      )
    );
  });

  it('reads the newest builds of a branch above the rate too, for a test above it only with a breakage', async () => {
    const fast = {
      ...thresholds,
      minFailRate: 0.03,
      recentBuilds: 15,
      minRecentFailedBuilds: 3,
      maxTests: 5,
    };
    // 15 of 400 failed (3.75%): 12 in a row, then 3 that passed on a retry, 3 of 388 without them
    const withBreakage = { builds: 400, failedBuilds: 15 };
    // 2 of 50 failed (4%): too few to have 3 failed newest builds
    const twoFailures = { builds: 50, failedBuilds: 2 };
    const rows = [
      statsRow({ testId: 'after-breakage', ...withBreakage }),
      statsRow({ testId: 'two-failures', ...twoFailures }),
    ];
    jest
      .spyOn(queries, 'fetchFailingFiles')
      .mockResolvedValue([{ framework: 'jest', filePath: 'a.test.ts' }]);
    jest.spyOn(queries, 'fetchTestStats').mockResolvedValue(rows);
    jest.spyOn(queries, 'fetchBranchCounts').mockResolvedValue(
      new Map([
        ['after-breakage', [mainCounts(withBreakage)]],
        ['two-failures', [mainCounts(twoFailures)]],
      ])
    );
    const fetchRecentBuilds = jest.spyOn(queries, 'fetchRecentBuilds').mockResolvedValue(
      new Map([
        [
          'after-breakage',
          [
            {
              branch: 'main',
              builds: 15,
              failedBuildIds: ['build-389', 'build-393', 'build-397'],
            },
          ],
        ],
      ])
    );
    jest.spyOn(queries, 'fetchTestMetadata').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchSetupBuilds').mockResolvedValue({
      byTest: new Map([
        [
          'after-breakage',
          [setupBuilds(`${'.'.repeat(200)}${'x'.repeat(12)}${'.'.repeat(176)}r...r...r...`)],
        ],
      ]),
      truncated: [],
    });
    jest.spyOn(queries, 'fetchBranchStats').mockResolvedValue(
      new Map([
        ['after-breakage', [activeBranch({ ...withBreakage, buildFailRate: 15 / 400 })]],
        ['two-failures', [activeBranch({ ...twoFailures, buildFailRate: 2 / 50 })]],
      ])
    );
    jest.spyOn(queries, 'fetchTargetStats').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchTestErrors').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchSampleFailures').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchFilePipelineStats').mockResolvedValue(new Map());
    const info = jest.spyOn(log, 'info');

    const { data: report } = await ScoutFlakyTests.fromElasticsearch(
      es,
      { ...options, thresholds: fast },
      log
    );

    // `after-breakage` clears the rate and is read all the same; `two-failures` has too few failures
    expect(fetchRecentBuilds).toHaveBeenCalledWith(es, expect.anything(), [rows[0]], {
      recentBuilds: 15,
      minRecentFailedBuilds: 3,
    });
    expect(report.flaky.map((entry) => entry.testId)).toEqual(['after-breakage', 'two-failures']);
    const recent = { recentBuilds: 15, recentFailedBuilds: 3 };
    expect(report.flaky[0]).toMatchObject({
      builds: 388,
      failedBuilds: 3,
      flakiestBranch: {
        branch: 'main',
        builds: 388,
        failedBuilds: 3,
        buildFailRate: 3 / 388,
        ...recent,
      },
    });
    expect(report.flaky[0].byBranch).toEqual([expect.objectContaining(recent)]);
    expect(report.flaky[1].byBranch[0]).not.toHaveProperty('recentBuilds');
    expect(info).toHaveBeenCalledWith(
      'Kept after-breakage › (unknown), flaky even without its breakages and infra failures; ' +
        'took the 12 builds of its breakages off its counts'
    );
  });

  it('reads the per-branch counts down to the failed builds the recent builds rule needs', async () => {
    jest
      .spyOn(queries, 'fetchFailingFiles')
      .mockResolvedValue([{ framework: 'jest', filePath: 'a.test.ts' }]);
    const rows = [statsRow({ testId: 'three-failures', builds: 366, failedBuilds: 3 })];
    jest.spyOn(queries, 'fetchTestStats').mockResolvedValue(rows);
    const fetchBranchCounts = jest.spyOn(queries, 'fetchBranchCounts').mockResolvedValue(new Map());
    jest.spyOn(queries, 'fetchRecentBuilds').mockResolvedValue(new Map());
    const strict = { ...thresholds, minFailedBuilds: 5, maxTests: 5 };

    await ScoutFlakyTests.fromElasticsearch(
      es,
      { ...options, thresholds: { ...strict, recentBuilds: 15, minRecentFailedBuilds: 3 } },
      log
    );

    expect(fetchBranchCounts).toHaveBeenCalledWith(
      es,
      expect.anything(),
      rows,
      expect.objectContaining({ minBuilds: 10, minFailedBuilds: 3 })
    );
  });

  it('skips the remaining lookups once no test qualifies on a branch of its own', async () => {
    jest
      .spyOn(queries, 'fetchFailingFiles')
      .mockResolvedValue([{ framework: 'jest', filePath: 'a.test.ts' }]);
    jest
      .spyOn(queries, 'fetchTestStats')
      .mockResolvedValue([statsRow({ testId: 'skipped-since', failedBuilds: 30 })]);
    jest.spyOn(queries, 'fetchBranchCounts').mockResolvedValue(new Map());
    const fetchTestMetadata = jest.spyOn(queries, 'fetchTestMetadata');
    const fetchBranchStats = jest.spyOn(queries, 'fetchBranchStats');
    const fetchTargetStats = jest.spyOn(queries, 'fetchTargetStats');

    const { data: report } = await ScoutFlakyTests.fromElasticsearch(es, options, log);

    expect(report.flaky).toEqual([]);
    expect(report.summary.totalFlaky).toBe(0);
    expect(fetchTestMetadata).not.toHaveBeenCalled();
    expect(fetchBranchStats).not.toHaveBeenCalled();
    expect(fetchTargetStats).not.toHaveBeenCalled();
  });

  it('skips metadata, branch stats and sample queries when nothing qualifies', async () => {
    jest.spyOn(queries, 'fetchFailingFiles').mockResolvedValue([]);
    const fetchTestStats = jest.spyOn(queries, 'fetchTestStats');
    const fetchBranchCounts = jest.spyOn(queries, 'fetchBranchCounts');
    const fetchTestMetadata = jest.spyOn(queries, 'fetchTestMetadata');
    const fetchBranchStats = jest.spyOn(queries, 'fetchBranchStats');
    const fetchTargetStats = jest.spyOn(queries, 'fetchTargetStats');
    const fetchTestErrors = jest.spyOn(queries, 'fetchTestErrors');
    const fetchSampleFailures = jest.spyOn(queries, 'fetchSampleFailures');
    const fetchFilePipelineStats = jest.spyOn(queries, 'fetchFilePipelineStats');

    const { data: report } = await ScoutFlakyTests.fromElasticsearch(es, options, log);

    expect(report.flaky).toEqual([]);
    expect(report.consistentlyFailing).toEqual([]);
    expect(report.files).toEqual([]);
    expect(fetchTestStats).not.toHaveBeenCalled();
    expect(fetchBranchCounts).not.toHaveBeenCalled();
    expect(fetchTestMetadata).not.toHaveBeenCalled();
    expect(fetchBranchStats).not.toHaveBeenCalled();
    expect(fetchTargetStats).not.toHaveBeenCalled();
    expect(fetchTestErrors).not.toHaveBeenCalled();
    expect(fetchSampleFailures).not.toHaveBeenCalled();
    expect(fetchFilePipelineStats).not.toHaveBeenCalled();
  });
});

describe('ScoutFlakyTests.writeToFile / fromFile', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scout-flaky-tests-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('fails clearly when the file does not exist', () => {
    const missingPath = path.join(tmpDir, 'missing.json');
    expect(() => ScoutFlakyTests.fromFile(missingPath)).toThrow(
      `path ${missingPath} does not exist`
    );
  });

  it('fails clearly on a report written with another schema version', () => {
    const oldPath = path.join(tmpDir, 'old.json');
    fs.writeFileSync(oldPath, JSON.stringify({ schemaVersion: 1 }));
    expect(() => ScoutFlakyTests.fromFile(oldPath)).toThrow(
      `Flaky tests file ${oldPath} has schema version 1, expected 2; regenerate it with \`node scripts/scout discover-flaky-tests\``
    );
  });

  it('round-trips a report through JSON, creating parent directories', () => {
    const report = FlakyTestReportSchema.parse({
      schemaVersion: 2,
      generatedAt: '2026-09-07T00:00:00.000Z',
      window: { lookbackDays: 7, from: '2026-08-31T00:00:00.000Z', to: '2026-09-07T00:00:00.000Z' },
      scope: { pipelines: ['kibana-on-merge'], branches: [], frameworks: ['jest'] },
      thresholds: { minBuilds: 10, minFailedBuilds: 2, maxTests: 200 },
      summary: { totalFlaky: 1, totalConsistentlyFailing: 0, flakyByFramework: { jest: 1 } },
      flaky: [
        {
          testId: 't1',
          framework: 'jest',
          title: 'a test',
          filePath: 'a.test.ts',
          owners: [],
          areas: [],
          runs: 10,
          fails: 2,
          passes: 8,
          retryFlakes: 0,
          builds: 10,
          failedBuilds: 2,
          buildFailRate: 0.2,
          failedBranches: 1,
          byBranch: [
            {
              branch: 'main',
              builds: 10,
              failedBuilds: 2,
              buildFailRate: 0.2,
              lastFailedAt: '2026-09-02T00:00:00.000Z',
            },
          ],
          firstFailedAt: '2026-09-01T00:00:00.000Z',
          lastFailedAt: '2026-09-02T00:00:00.000Z',
          latestRun: { status: 'passed', timestamp: '2026-09-03T00:00:00.000Z', branch: 'main' },
          sampleFailures: [{ message: 'boom', timestamp: '2026-09-02T00:00:00.000Z' }],
        },
      ],
      consistentlyFailing: [],
    });

    // reports written before `scope.classifications` existed default to both lists
    expect(report.scope.classifications).toEqual(['flaky', 'consistently-failing']);
    // likewise for the per-branch counts, the per-target breakdown and the per-file breakdown
    expect(report.summary.flakyByBranch).toEqual({});
    expect(report.flaky[0].byTarget).toEqual([]);
    expect(report.flaky[0].errors).toEqual([]);
    expect(report.files).toEqual([]);

    const outputPath = path.join(tmpDir, 'nested', 'report.json');
    new ScoutFlakyTests(report).writeToFile(outputPath);

    expect(ScoutFlakyTests.fromFile(outputPath).data).toEqual(report);
  });
});
