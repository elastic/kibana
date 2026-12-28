/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  andList,
  branchesByFailedBuilds,
  daysOf,
  dayStrip,
  formatBuildLink,
  formatDayRange,
  formatFailedBranches,
  formatFullFailureMessage,
  formatScope,
  pipelineBuildLink,
  scopeEnvironment,
  targetEnvironment,
  targetKinds,
  targetLabel,
  formatFailureMessage,
  formatPercent,
} from './markdown';
import { flakyTest } from './test_fixtures';

describe('formatPercent', () => {
  it('rounds to whole percents and never rounds a failure down to nothing', () => {
    expect(formatPercent(0.194)).toBe('19%');
    expect(formatPercent(0.004)).toBe('<1%');
    expect(formatPercent(0)).toBe('0%');
    expect(formatPercent(1)).toBe('100%');
  });
});

describe('formatDayRange', () => {
  it('names the month once for days of the same month, else for each day', () => {
    expect(formatDayRange(new Date('2026-09-02T09:04:41Z'), new Date('2026-09-09T09:04:41Z'))).toBe(
      '2–9 Sep'
    );
    expect(formatDayRange(new Date('2026-12-28T08:00:00Z'), new Date('2027-01-04T08:00:00Z'))).toBe(
      '28 Dec – 4 Jan'
    );
  });
});

describe('branchesByFailedBuilds', () => {
  it('orders branches by failed builds, adding them up over several tests', () => {
    const test = flakyTest({
      byBranch: [
        { branch: 'main', builds: 400, failedBuilds: 10, buildFailRate: 0.025 },
        { branch: '9.2', builds: 100, failedBuilds: 30, buildFailRate: 0.3 },
      ],
    });
    expect(
      branchesByFailedBuilds([test, test]).map(({ branch, failedBuilds }) => [branch, failedBuilds])
    ).toEqual([
      ['9.2', 60],
      ['main', 20],
    ]);
  });
});

describe('andList', () => {
  it('joins the last two items with "and"', () => {
    expect(andList([])).toBe('');
    expect(andList(['a'])).toBe('a');
    expect(andList(['a', 'b'])).toBe('a and b');
    expect(andList(['a', 'b', 'c'])).toBe('a, b and c');
  });
});

describe('daysOf', () => {
  const row = (failed?: number[], ran?: number[], unrecovered?: number[]) => ({
    ...(failed ? { failedDaysAgo: failed } : {}),
    ...(ran ? { ranDaysAgo: ran } : {}),
    ...(unrecovered ? { unrecoveredDaysAgo: unrecovered } : {}),
  });

  it('merges the days of the rows, those no retry rescued only when every row knows them', () => {
    expect(daysOf([row([0, 2], [0, 1, 2], [2]), row([5], [4, 5], [])], 7)).toEqual({
      failed: new Set([0, 2, 5]),
      ran: new Set([0, 1, 2, 4, 5]),
      unrecovered: new Set([2]),
    });
    expect(daysOf([row([0], [0], [0]), row([5], [5])], 7)).toEqual({
      failed: new Set([0, 5]),
      ran: new Set([0, 5]),
    });
  });

  it('counts a run at the very start of the window as its first day', () => {
    expect(daysOf([row([7], [7])], 7)).toEqual({ failed: new Set([6]), ran: new Set([6]) });
  });

  it('knows no days for reports written before they were recorded', () => {
    expect(daysOf([row()], 7)).toBe(undefined);
    expect(daysOf([], 7)).toBe(undefined);
  });
});
describe('dayStrip', () => {
  it('shows one square per day, oldest first, joined so that it never wraps', () => {
    const strip = dayStrip({ failed: new Set([0, 4]), ran: new Set([0, 1, 2, 3, 4]) }, 7);
    expect(strip.split('\u2060')).toEqual(['⬜', '⬜', '🟥', '🟩', '🟩', '🟩', '🟥']);
  });

  it('tells the days a retry rescued every failure of apart, when it knows them', () => {
    const strip = dayStrip(
      { failed: new Set([0, 4]), ran: new Set([0, 1, 2, 3, 4]), unrecovered: new Set([4]) },
      7
    );
    expect(strip.split('\u2060')).toEqual(['⬜', '⬜', '🟥', '🟩', '🟩', '🟩', '🟨']);
  });
});

describe('pipelineBuildLink', () => {
  it('names the build by its pipeline and opens its job', () => {
    expect(
      pipelineBuildLink('https://buildkite.com/elastic/kibana-pull-request/builds/540077', 'job-1')
    ).toBe(
      '[kibana-pull-request #540077](https://buildkite.com/elastic/kibana-pull-request/builds/540077#job-1)'
    );
    expect(pipelineBuildLink('https://example.com/x')).toBe('[build](https://example.com/x)');
  });
});

describe('formatFailureMessage', () => {
  it('redacts, trims, neutralises fences and cuts long messages', () => {
    expect(formatFailureMessage('  Error at https://abc.found.no/x by me@elastic.co ```  ')).toBe(
      'Error at <redacted>.found.no by <redacted>@elastic.co ` ` `'
    );
    const long = Array.from({ length: 20 }, (_, index) => `line ${index}`).join('\n');
    const cut = formatFailureMessage(long);
    expect(cut.split('\n')).toHaveLength(13);
    expect(cut.endsWith('line 11\n…')).toBe(true);
  });
});

describe('targetEnvironment', () => {
  it('names where the target ran from its location and architecture', () => {
    expect(targetEnvironment({ mode: 'stateful-classic', type: 'local' })).toBe('Local deployment');
    expect(targetEnvironment({ mode: 'serverless-search', type: 'local' })).toBe(
      'Local serverless simulation'
    );
    expect(targetEnvironment({ mode: 'stateful-classic', type: 'cloud' })).toBe('ECH');
    expect(targetEnvironment({ mode: 'serverless-security_complete', type: 'cloud' })).toBe('MKI');
    // falls back to the location when either part is unknown
    expect(targetEnvironment({ mode: 'stateful-classic', type: 'unknown' })).toBe('unknown');
    expect(targetEnvironment({ mode: 'unknown', type: 'local' })).toBe('local');
  });
});

describe('targetLabel', () => {
  it('says what the target ran against and where, in words', () => {
    expect(targetLabel({ mode: 'stateful-classic', type: 'local' })).toBe('Stateful, local');
    expect(targetLabel({ mode: 'serverless-security_complete', type: 'local' })).toBe(
      'Serverless Security (complete), local'
    );
    expect(targetLabel({ mode: 'stateful-classic', type: 'cloud' })).toBe(
      'Stateful, on Elastic Cloud (ECH)'
    );
    expect(targetLabel({ mode: 'serverless-search', type: 'cloud' })).toBe(
      'Serverless Search, on Elastic Cloud (MKI)'
    );
  });

  it('says how a local target of a pipeline judged on its own differs, and nothing for a Cloud one', () => {
    const fips = { pipeline: 'kibana-fips', scope: 'fips-daily' };
    expect(targetLabel({ mode: 'stateful-classic', type: 'local', ...fips })).toBe(
      'Stateful, local with FIPS'
    );
    expect(
      targetLabel({
        mode: 'stateful-classic',
        type: 'local',
        pipeline: 'kibana-es-forward-compatibility-testing-9-dot-x',
      })
    ).toBe('Stateful, local with Elasticsearch 9.x');
    expect(targetLabel({ mode: 'stateful-classic', type: 'local', pipeline: 'other' })).toBe(
      'Stateful, local (`other`)'
    );
    expect(
      targetLabel({ mode: 'stateful-classic', type: 'cloud', pipeline: 'appex-qa-stateful' })
    ).toBe('Stateful, on Elastic Cloud (ECH)');
  });

  it('shows a mode or location it does not know as recorded', () => {
    expect(targetLabel({ mode: 'custom', type: 'local' })).toBe('`custom`, local');
    expect(targetLabel({ mode: 'stateful-classic', type: 'elsewhere' })).toBe(
      'Stateful, elsewhere'
    );
  });
});

describe('formatScope', () => {
  it('names a branch, and what sets a pipeline judged on its own apart', () => {
    expect(formatScope({ branch: 'main' })).toBe('`main`');
    expect(formatScope({ branch: '8.19', pipeline: 'kibana-fips' })).toBe('`8.19` with FIPS');
    expect(formatScope({ branch: 'main', pipeline: 'appex-qa-stateful-kibana-scout-tests' })).toBe(
      '`main` on Elastic Cloud (ECH)'
    );
    expect(formatScope({ branch: 'main', pipeline: 'appex-qa-serverless-kibana-ftr-tests' })).toBe(
      '`main` on Elastic Cloud (MKI)'
    );
  });

  it('names a pipeline it has no words for', () => {
    expect(formatScope({ branch: 'main', pipeline: 'some-pipeline' })).toBe(
      '`main` in `some-pipeline`'
    );
  });
});

describe('targetKinds', () => {
  it('names the tiers of a solution together and the other modes one by one', () => {
    expect(
      targetKinds([
        'serverless-observability_complete',
        'serverless-observability_logs_essentials',
        'serverless-search',
        'stateful-classic',
      ])
    ).toBe('Serverless Observability (complete, logs essentials), Serverless Search, Stateful');
    expect(targetKinds(['serverless-security_complete'])).toBe('Serverless Security (complete)');
    expect(targetKinds(['custom-a_x', 'custom-a_y'])).toBe('`custom-a_x`, `custom-a_y`');
  });
});

describe('scopeEnvironment', () => {
  it('names the Elasticsearch minor of an ES forward compatibility run scope, and no other scope', () => {
    expect(scopeEnvironment('es-forward-compatibility-9.7')).toBe('Elasticsearch 9.7');
    expect(scopeEnvironment('es-forward-compatibility')).toBeUndefined();
    expect(scopeEnvironment('on-merge')).toBeUndefined();
    expect(scopeEnvironment(undefined)).toBeUndefined();
  });
});

describe('formatFullFailureMessage', () => {
  it('keeps a long message whole, within the body limits', () => {
    const long = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n');
    expect(formatFullFailureMessage(long)).toBe(long);
    const tooLong = Array.from({ length: 400 }, (_, i) => `line ${i}`).join('\n');
    expect(formatFullFailureMessage(tooLong).split('\n')).toHaveLength(301);
    expect(formatFullFailureMessage(tooLong).endsWith('\n…')).toBe(true);
  });
});

describe('formatFailedBranches', () => {
  it('names release branches with main first and collapses pull request heads', () => {
    expect(
      formatFailedBranches({ failedBranches: 3, failedBranchNames: ['9.5', 'main', '8.19'] })
    ).toBe('`main`, `8.19`, `9.5`');
    expect(formatFailedBranches({ failedBranches: 2, failedBranchNames: ['a:one', 'b:two'] })).toBe(
      '2 PRs'
    );
    expect(formatFailedBranches({ failedBranches: 2, failedBranchNames: ['a:one', 'main'] })).toBe(
      '`main`, 1 PR'
    );
  });

  it('treats merge refs of pull requests as pull requests too', () => {
    expect(
      formatFailedBranches({ failedBranches: 2, failedBranchNames: ['pull/286809/head', 'main'] })
    ).toBe('`main`, 1 PR');
  });

  it('names at most four branches', () => {
    expect(
      formatFailedBranches({
        failedBranches: 6,
        failedBranchNames: ['9.5', '9.4', '9.3', 'main', '8.19', '8.18'],
      })
    ).toBe('`main`, `8.18`, `8.19`, `9.3`, +2 more');
  });

  it('falls back to the count without names', () => {
    // the pull requests of a suite, of those of its file
    expect(
      formatFailedBranches({ failedBranches: 3, failedBranchNames: ['a:one', 'b:two', 'main'] }, 1)
    ).toBe('`main`, 1 PR');
    expect(formatFailedBranches({ failedBranches: 7 })).toBe('7');
    expect(formatFailedBranches({ failedBranches: 1, failedBranchNames: [] })).toBe('1');
    expect(formatFailedBranches({ failedBranches: 0, failedBranchNames: [] })).toBe('-');
  });
});

describe('formatBuildLink', () => {
  const buildUrl = 'https://buildkite.com/elastic/kibana-on-merge/builds/12345';

  it('links the build number and appends the time', () => {
    expect(formatBuildLink({ buildUrl }, new Date('2026-09-09T06:12:00Z'))).toBe(
      `[#12345](${buildUrl}) · 2026-09-09 06:12 UTC`
    );
    expect(formatBuildLink({}, new Date('2026-09-09T06:12:00Z'))).toBe('2026-09-09 06:12 UTC');
    expect(formatBuildLink({ buildUrl: 'https://example.com/no-number' }, undefined)).toBe(
      '[build](https://example.com/no-number)'
    );
    expect(formatBuildLink({}, undefined)).toBe('-');
  });

  it('points the link at the job and names its step when known', () => {
    expect(
      formatBuildLink(
        { buildUrl, jobId: '0199-abcd', stepLabel: 'FTR Configs #3' },
        new Date('2026-09-09T06:12:00Z')
      )
    ).toBe(`[#12345](${buildUrl}#0199-abcd) · FTR Configs #3 · 2026-09-09 06:12 UTC`);
    // a URL that already points at a job is left alone
    expect(formatBuildLink({ buildUrl: `${buildUrl}#0199`, jobId: 'other' }, undefined)).toBe(
      `[#12345](${buildUrl}#0199)`
    );
  });
});
