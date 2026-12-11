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
  it('says what got the issue its label', () => {
    expect(highImpactNote(flakyReport([]))).toBe(
      'Labelled `impact:high`: in the past 7 days, a test failed 40 or more builds of one branch, ' +
        'or 20% or more of at least 50, or the suite failed in 100 or more pull requests.'
    );
  });
});
