/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FlakyTestBranchStats } from '@kbn/scout-reporting';
import { highImpactNote, isHighImpact } from './impact';
import { flakyReport, flakyTest } from './test_fixtures';

const branch = (failedBuilds: number, builds: number, name = 'main'): FlakyTestBranchStats => ({
  branch: name,
  builds,
  failedBuilds,
  buildFailRate: failedBuilds / builds,
});

const suiteWith = (...byBranch: FlakyTestBranchStats[]) => ({ tests: [flakyTest({ byBranch })] });

describe('isHighImpact', () => {
  it('is high impact once a test failed 40 builds of a branch, however low the rate', () => {
    expect(isHighImpact(suiteWith(branch(39, 454)))).toBe(false);
    expect(isHighImpact(suiteWith(branch(40, 454)))).toBe(true);
  });

  it('is high impact once a test failed 20% of the builds of a branch with 50 or more', () => {
    expect(isHighImpact(suiteWith(branch(9, 50)))).toBe(false);
    expect(isHighImpact(suiteWith(branch(10, 50)))).toBe(true);
  });

  it('does not judge the rate of a branch with fewer builds, such as `main` in `kibana-fips`', () => {
    expect(isHighImpact(suiteWith(branch(7, 14)))).toBe(false);
  });

  it('takes a single branch of a single test', () => {
    const tests = [
      flakyTest({ byBranch: [branch(2, 400)] }),
      flakyTest({ byBranch: [branch(3, 120, '9.6'), branch(12, 60, '9.5')] }),
    ];

    expect(isHighImpact({ tests })).toBe(true);
  });

  it('leaves the builds of a pull request out', () => {
    expect(isHighImpact(suiteWith(branch(45, 60, 'someone:fix-it')))).toBe(false);
  });

  it('is high impact once its tests failed in 100 pull requests, whatever its branches say', () => {
    const [error] = flakyTest().errors;
    const failingIn = (from: number, to: number) =>
      flakyTest({
        byBranch: [branch(2, 400)],
        errors: [
          {
            ...error,
            branches: [
              'main',
              ...Array.from({ length: to - from }, (_, i) => `dev:pr-${from + i}`),
            ],
          },
        ],
      });

    expect(isHighImpact({ tests: [failingIn(0, 99)] })).toBe(false);
    expect(isHighImpact({ tests: [failingIn(0, 100)] })).toBe(true);
    // a pull request two tests of the suite failed in counts once
    expect(isHighImpact({ tests: [failingIn(0, 60), failingIn(30, 99)] })).toBe(false);
    expect(isHighImpact({ tests: [failingIn(0, 60), failingIn(30, 100)] })).toBe(true);
  });
});

describe('highImpactNote', () => {
  const report = flakyReport([]);
  const inPullRequests = (count: number) => [
    { ...flakyTest().errors[0], branches: Array.from({ length: count }, (_, i) => `dev:pr-${i}`) },
  ];

  it('gives the failed builds of the branch with the most, once they reach 40', () => {
    const suite = suiteWith(branch(42, 454), branch(41, 60, '9.6'));

    expect(highImpactNote(suite, report)).toBe(
      'Adding the `impact:high` label because, in the past 7 days, a test failed 42 builds on ' +
        '`main` (threshold: 40).'
    );
  });

  it('gives the rate of a branch that only qualifies by it, with the pipeline it is judged in', () => {
    const suite = suiteWith({ ...branch(19, 89, '9.5'), pipeline: 'kibana-fips' }, branch(30, 454));

    expect(highImpactNote(suite, report)).toBe(
      'Adding the `impact:high` label because, in the past 7 days, a test failed 21% of builds ' +
        '(19 / 89) on `9.5` in `kibana-fips` (threshold: 20%).'
    );
  });

  it('gives the pull requests the suite failed in, next to its builds when both qualify', () => {
    const calm = flakyTest({ byBranch: [branch(2, 400)], errors: inPullRequests(107) });
    const busy = flakyTest({ byBranch: [branch(42, 454)], errors: inPullRequests(107) });

    expect(highImpactNote({ tests: [calm] }, report)).toBe(
      'Adding the `impact:high` label because, in the past 7 days, the suite failed in 107 pull ' +
        'requests (threshold: 100).'
    );
    expect(highImpactNote({ tests: [busy] }, report)).toBe(
      'Adding the `impact:high` label because, in the past 7 days, a test failed 42 builds on ' +
        '`main` (threshold: 40) and the suite failed in 107 pull requests (threshold: 100).'
    );
  });

  it('has nothing to say of a suite that is not high impact', () => {
    expect(highImpactNote(suiteWith(branch(12, 454)), report)).toBeUndefined();
  });
});
