/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { SharedFailureErrorRow, SharedFailureRow } from './queries';
import {
  describeSharedFailure,
  groupSharedFailures,
  sharedBuildIdsByFile,
} from './shared_failures';

const PIPELINE = 'appex-qa-stateful-kibana-scout-tests';
const METRICS = 'elastic/obs-signals-metrics-team';
const DEFEND = 'elastic/security-defend-workflows';

const row = (
  buildNumber: number,
  owner: string,
  filePaths: string[],
  overrides: Partial<SharedFailureRow> = {}
): SharedFailureRow => ({
  pipeline: PIPELINE,
  branch: 'main',
  buildId: `build-${buildNumber}`,
  buildNumber,
  buildUrl: `https://buildkite.com/elastic/${PIPELINE}/builds/${buildNumber}`,
  owner,
  filePaths,
  failedAt: new Date(Date.UTC(2026, 11, buildNumber - 685)),
  ...overrides,
});

const error = (
  buildNumber: number,
  owner: string,
  key: string,
  files: number
): SharedFailureErrorRow => ({
  buildId: `build-${buildNumber}`,
  owner,
  key,
  message: `${key}\n    at somewhere`,
  files,
});

describe('groupSharedFailures', () => {
  it('groups the builds of one team on one pipeline and branch, most files first', () => {
    const failures = groupSharedFailures([
      row(692, DEFEND, ['d/a.spec.ts', 'd/b.spec.ts']),
      row(690, METRICS, ['m/a.spec.ts', 'm/b.spec.ts', 'm/c.spec.ts']),
      row(689, METRICS, ['m/b.spec.ts', 'm/a.spec.ts']),
      row(689, DEFEND, ['d/a.spec.ts']),
    ]);

    expect(failures.map(describeSharedFailure)).toEqual([
      `${PIPELINE} #689, #690 on main: 3 files of ${METRICS}`,
      `${PIPELINE} #689, #692 on main: 2 files of ${DEFEND}`,
    ]);
    expect(failures[0]).toMatchObject({
      pipeline: PIPELINE,
      branch: 'main',
      owner: METRICS,
      filePaths: ['m/a.spec.ts', 'm/b.spec.ts', 'm/c.spec.ts'],
      builds: [
        { buildId: 'build-689', buildNumber: 689, buildUrl: expect.stringContaining('/689') },
        { buildId: 'build-690', buildNumber: 690 },
      ],
      errors: [],
    });
  });

  it('keeps the same team apart on another branch or pipeline', () => {
    const failures = groupSharedFailures([
      row(689, METRICS, ['m/a.spec.ts']),
      row(12, METRICS, ['m/a.spec.ts'], { branch: '9.5' }),
      row(2939, METRICS, ['m/a.spec.ts'], { pipeline: 'appex-qa-serverless-kibana-scout-tests' }),
    ]);

    expect(failures).toHaveLength(3);
  });

  it('merges the errors of the team in its builds, most files first', () => {
    const transforms = 'Error: Metadata transforms for endpoint package version not found';
    const [failure] = groupSharedFailures(
      [row(689, DEFEND, ['d/a.spec.ts']), row(692, DEFEND, ['d/a.spec.ts'])],
      [
        error(692, DEFEND, 'Error: isolation timed out', 1),
        error(689, DEFEND, transforms, 13),
        error(692, DEFEND, transforms, 11),
        // another team, and a build outside the shared failure
        error(689, METRICS, 'Error: expect(locator).toBeVisible() failed', 18),
        error(681, DEFEND, transforms, 11),
      ]
    );

    expect(failure.errors).toEqual([
      {
        key: transforms,
        message: `${transforms}\n    at somewhere`,
        files: 13,
        buildIds: ['build-689', 'build-692'],
      },
      {
        key: 'Error: isolation timed out',
        message: 'Error: isolation timed out\n    at somewhere',
        files: 1,
        buildIds: ['build-692'],
      },
    ]);
  });

  it('finds none without rows', () => {
    expect(groupSharedFailures([])).toEqual([]);
  });
});

describe('sharedBuildIdsByFile', () => {
  it('maps each file to the builds where it failed in a shared failure, not the others', () => {
    const byFile = sharedBuildIdsByFile(
      groupSharedFailures([
        row(689, METRICS, ['m/a.spec.ts', 'm/b.spec.ts']),
        row(690, METRICS, ['m/a.spec.ts']),
        row(690, DEFEND, ['d/a.spec.ts']),
      ])
    );

    expect(byFile).toEqual(
      new Map([
        ['m/a.spec.ts', new Set(['build-689', 'build-690'])],
        ['m/b.spec.ts', new Set(['build-689'])],
        ['d/a.spec.ts', new Set(['build-690'])],
      ])
    );
  });
});
