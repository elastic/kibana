/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ToolingLog } from '@kbn/tooling-log';

import { processJUnitReports } from './process_junit_reports';
import type { ProcessReportsParams } from './process_reports_types';
import type { TestFailure } from './get_failures';
import type { ExistingFailedTestIssue, FlakySuiteIssue } from './existing_failed_test_issues';

jest.mock('./test_report', () => ({ readTestReport: jest.fn(), getRootMetadata: jest.fn() }));
jest.mock('./get_failures', () => ({ getFailures: jest.fn() }));
jest.mock('./report_metadata', () => ({ getReportMessageIter: jest.fn() }));
jest.mock('./report_failure', () => ({
  createFailureIssue: jest.fn(),
  updateFailureIssue: jest.fn(),
  updateSuiteIssue: jest.fn(),
}));
jest.mock('./report_failures_to_es', () => ({ reportFailuresToEs: jest.fn() }));
jest.mock('./report_failures_to_file', () => ({ reportFailuresToFile: jest.fn() }));
jest.mock('./add_messages_to_report', () => ({ addMessagesToReport: jest.fn() }));

const { readTestReport, getRootMetadata } = jest.requireMock('./test_report');
const { getFailures } = jest.requireMock('./get_failures');
const { getReportMessageIter } = jest.requireMock('./report_metadata');
const { createFailureIssue, updateFailureIssue, updateSuiteIssue } =
  jest.requireMock('./report_failure');
const { reportFailuresToEs } = jest.requireMock('./report_failures_to_es');
const { reportFailuresToFile } = jest.requireMock('./report_failures_to_file');
const { addMessagesToReport } = jest.requireMock('./add_messages_to_report');

const makeFailure = (i: number, overrides: Partial<TestFailure> = {}): TestFailure => ({
  classname: `suite ${i}`,
  name: `test ${i}`,
  failure: `failure ${i}`,
  time: '1.0',
  likelyIrrelevant: false,
  ...overrides,
});

const makeFtrFailure = (i: number, overrides: Partial<TestFailure> = {}): TestFailure =>
  makeFailure(i, { testType: 'ftr', ...overrides });

const createExistingIssue = (failure: TestFailure): ExistingFailedTestIssue => ({
  classname: failure.classname,
  name: failure.name,
  github: {
    nodeId: `node-${failure.classname}-${failure.name}`,
    number: 1,
    htmlUrl: 'https://github.com/issues/1',
    body: 'body',
  },
});

const createSuiteIssue = (failure: TestFailure): FlakySuiteIssue => ({
  kind: 'suite',
  suite: { filePath: 'x-pack/test/a.ts', testIds: [failure.name] },
  github: {
    nodeId: 'suite-node',
    number: 7,
    htmlUrl: 'https://github.com/issues/7',
    state: 'open',
    body: 'suite body',
  },
});

const createParams = (
  initialExistingIssues: ExistingFailedTestIssue[] = [],
  suiteIssues: Array<[TestFailure, FlakySuiteIssue]> = []
) => {
  const trackedIssues = [...initialExistingIssues];
  const existingIssues = {
    loadForFailures: jest.fn(),
    getSuiteIssueForFailure: jest.fn(
      (failure: TestFailure) => suiteIssues.find(([tracked]) => tracked === failure)?.[1]
    ),
    getForFailure: jest.fn((failure: TestFailure) =>
      trackedIssues.find(
        (issue) => issue.classname === failure.classname && issue.name === failure.name
      )
    ),
    addNewlyCreated: jest.fn((failure: TestFailure) => {
      trackedIssues.push(createExistingIssue(failure));
    }),
  };

  const params = {
    log: new ToolingLog(),
    existingIssues,
    buildUrl: 'https://build-url',
    githubApi: {},
    branch: 'main',
    pipeline: 'kibana-on-merge',
    prependTitle: '',
    updateGithub: true,
    perTestIssues: true,
    suiteIssueComments: false,
    indexInEs: true,
    reportUpdate: true,
    bkMeta: {},
  } as unknown as ProcessReportsParams;

  return { params, existingIssues };
};

beforeEach(() => {
  jest.clearAllMocks();
  readTestReport.mockResolvedValue({});
  getRootMetadata.mockReturnValue({});
  getReportMessageIter.mockReturnValue([]);
  createFailureIssue.mockResolvedValue({ html_url: 'https://github.com/issues/1' });
  updateFailureIssue.mockResolvedValue({ newBody: 'body', newCount: 2 });
  updateSuiteIssue.mockResolvedValue({ newBody: 'suite body, counted', newCount: 5 });
});

describe('processJUnitReports FTR one-new-issue cap', () => {
  it('reports the single FTR failure to GitHub as a new issue', async () => {
    getFailures.mockReturnValue([makeFtrFailure(0)]);
    const { params } = createParams();

    await processJUnitReports(['report.xml'], params);

    expect(createFailureIssue).toHaveBeenCalledTimes(1);
    expect(updateFailureIssue).not.toHaveBeenCalled();
  });

  it('reports only the first new FTR failure and skips the rest in the same report', async () => {
    const failures = [makeFtrFailure(0), makeFtrFailure(1)];
    getFailures.mockReturnValue(failures);
    const { params } = createParams();

    await processJUnitReports(['report.xml'], params);

    expect(createFailureIssue).toHaveBeenCalledTimes(1);
    expect(createFailureIssue.mock.calls[0][1]).toBe(failures[0]);
    // ES indexing and file reporting still run over every failure — that's real signal we keep.
    expect(reportFailuresToEs).toHaveBeenCalledTimes(1);
    expect(reportFailuresToEs.mock.calls[0][1]).toHaveLength(2);
    expect(reportFailuresToFile).toHaveBeenCalledTimes(1);
    expect(reportFailuresToFile.mock.calls[0][1]).toHaveLength(2);
  });

  it('updates a tracked FTR failure and still creates an issue for the first new failure', async () => {
    const failures = [makeFtrFailure(0), makeFtrFailure(1)];
    getFailures.mockReturnValue(failures);

    const { params } = createParams([createExistingIssue(failures[0])]);

    await processJUnitReports(['report.xml'], params);

    expect(updateFailureIssue).toHaveBeenCalledTimes(1);
    expect(createFailureIssue).toHaveBeenCalledTimes(1);
  });

  it('updates a tracked FTR failure even when a new issue was already created in the same report', async () => {
    const failures = [makeFtrFailure(0), makeFtrFailure(1)];
    getFailures.mockReturnValue(failures);

    const { params } = createParams([createExistingIssue(failures[1])]);

    await processJUnitReports(['report.xml'], params);

    expect(createFailureIssue).toHaveBeenCalledTimes(1);
    expect(updateFailureIssue).toHaveBeenCalledTimes(1);
  });

  it('does not count duplicate FTR classname+name entries toward the new-issue cap', async () => {
    const failures = [
      makeFtrFailure(0),
      makeFtrFailure(0, { failure: 'another failure entry for the same test' }),
    ];
    getFailures.mockReturnValue(failures);
    const { params } = createParams();

    await processJUnitReports(['report.xml'], params);

    expect(createFailureIssue).toHaveBeenCalledTimes(1);
    expect(updateFailureIssue).not.toHaveBeenCalled();
  });

  it('does not consume the FTR report slot on likely-irrelevant failures', async () => {
    const failures = [makeFtrFailure(0, { likelyIrrelevant: true }), makeFtrFailure(1)];
    getFailures.mockReturnValue(failures);
    const { params } = createParams();

    await processJUnitReports(['report.xml'], params);

    expect(createFailureIssue).toHaveBeenCalledTimes(1);
    expect(createFailureIssue.mock.calls[0][1]).toBe(failures[1]);
  });

  it('resets the FTR one-failure budget for each report path', async () => {
    getFailures.mockReturnValueOnce([makeFtrFailure(0)]).mockReturnValueOnce([makeFtrFailure(1)]);
    const { params } = createParams();

    await processJUnitReports(['report-1.xml', 'report-2.xml'], params);

    expect(createFailureIssue).toHaveBeenCalledTimes(2);
  });
});

describe('processJUnitReports Jest and Cypress', () => {
  it.each(['jest', 'cypress'] as const)(
    'opens a GitHub issue for every distinct new %s failure in the same report',
    async (testType) => {
      const failures = [makeFailure(0, { testType }), makeFailure(1, { testType })];
      getFailures.mockReturnValue(failures);
      const { params } = createParams();

      await processJUnitReports(['report.xml'], params);

      expect(createFailureIssue).toHaveBeenCalledTimes(2);
      expect(createFailureIssue.mock.calls[0][1]).toBe(failures[0]);
      expect(createFailureIssue.mock.calls[1][1]).toBe(failures[1]);
    }
  );

  it('still deduplicates retry artifacts for Jest', async () => {
    const failures = [
      makeFailure(0, { testType: 'jest' }),
      makeFailure(0, { testType: 'jest', failure: 'retry of the same test' }),
    ];
    getFailures.mockReturnValue(failures);
    const { params } = createParams();

    await processJUnitReports(['report.xml'], params);

    expect(createFailureIssue).toHaveBeenCalledTimes(1);
  });
});

describe('processJUnitReports with per-test issues off', () => {
  it('neither updates per-test issues, left for suite issues to replace, nor opens new ones', async () => {
    const failures = [makeFailure(0), makeFailure(1)];
    getFailures.mockReturnValue(failures);
    const { params } = createParams([createExistingIssue(failures[0])]);
    params.perTestIssues = false;

    await processJUnitReports(['report.xml'], params);

    expect(updateFailureIssue).not.toHaveBeenCalled();
    expect(createFailureIssue).not.toHaveBeenCalled();
    expect(failures.map(({ githubIssue, failureCount }) => [githubIssue, failureCount])).toEqual([
      [undefined, 0],
      [undefined, 0],
    ]);
  });

  it('still records failures on suite issues', async () => {
    const failures = [makeFailure(0)];
    getFailures.mockReturnValue(failures);
    const suiteIssue = createSuiteIssue(failures[0]);
    const { params } = createParams(
      [createExistingIssue(failures[0])],
      [[failures[0], suiteIssue]]
    );
    params.perTestIssues = false;

    await processJUnitReports(['report.xml'], params);

    expect(updateSuiteIssue).toHaveBeenCalledTimes(1);
    expect(updateFailureIssue).not.toHaveBeenCalled();
    expect(failures[0].githubIssue).toBe(suiteIssue.github.htmlUrl);
  });

  it('still indexes every failure and hands them to the file reporter', async () => {
    const failures = [makeFailure(0), makeFailure(1)];
    getFailures.mockReturnValue(failures);
    const { params } = createParams();
    params.perTestIssues = false;

    await processJUnitReports(['report.xml'], params);

    expect(reportFailuresToEs.mock.calls[0][1]).toHaveLength(2);
    expect(reportFailuresToFile.mock.calls[0][1]).toHaveLength(2);
  });
});

describe('processJUnitReports flaky suite issues', () => {
  it('records a failure on its suite issue instead of on a per-test issue', async () => {
    const failures = [makeFailure(0), makeFailure(1)];
    getFailures.mockReturnValue(failures);
    const suiteIssue = createSuiteIssue(failures[0]);
    // failure-0 is tracked by a suite issue, which also has a per-test issue the job must not touch
    const { params } = createParams(
      [createExistingIssue(failures[0])],
      [[failures[0], suiteIssue]]
    );

    await processJUnitReports(['report.xml'], params);

    expect(updateSuiteIssue).toHaveBeenCalledTimes(1);
    expect(updateSuiteIssue.mock.calls[0][0]).toBe(suiteIssue);
    // the consistent failure check of the job posts breaks on it
    expect(updateSuiteIssue.mock.calls[0][2]).toBeUndefined();
    expect(updateFailureIssue).not.toHaveBeenCalled();
    expect(failures[0].githubIssue).toBe('https://github.com/issues/7');
    expect(failures[0].failureCount).toBe(5);
    // the next failure of the suite in this run counts from the updated body
    expect(suiteIssue.github.body).toBe('suite body, counted');
    // the suite-tracked failure does not use up the one new issue per report
    expect(createFailureIssue).toHaveBeenCalledTimes(1);
    expect(createFailureIssue.mock.calls[0][1]).toBe(failures[1]);
  });

  it('comments on the suite issue about the failure in a job without the consistent failure check', async () => {
    const failures = [makeFailure(0)];
    getFailures.mockReturnValue(failures);
    const suiteIssue = createSuiteIssue(failures[0]);
    const { params } = createParams([], [[failures[0], suiteIssue]]);

    await processJUnitReports(['report.xml'], { ...params, suiteIssueComments: true });

    expect(updateSuiteIssue.mock.calls[0][2]).toEqual({
      buildUrl: 'https://build-url',
      branch: 'main',
      pipeline: 'kibana-on-merge',
      failure: failures[0],
    });
  });

  it('shows the count the suite issue had without bumping it when GitHub updates are off', async () => {
    const failures = [makeFailure(0), makeFailure(1)];
    getFailures.mockReturnValue(failures);
    const suiteIssue = createSuiteIssue(failures[0]);
    const { params } = createParams(
      [],
      [
        [failures[0], suiteIssue],
        [failures[1], suiteIssue],
      ]
    );

    await processJUnitReports(['report.xml'], { ...params, updateGithub: false });

    expect(failures[0].failureCount).toBe(4);
    // nothing was written, so the second failure of the suite counts from the same body
    expect(suiteIssue.github.body).toBe('suite body');
    expect(updateSuiteIssue.mock.calls[1][0].github.body).toBe('suite body');
  });
});

describe('processJUnitReports cascading failures', () => {
  const makeCascade = () => {
    const rootCause = makeFtrFailure(0);
    const cascading = [
      makeFtrFailure(1, { cascading: true }),
      makeFtrFailure(2, { cascading: true }),
    ];
    return { rootCause, cascading, failures: [rootCause, ...cascading] };
  };

  it('reports only the failure that aborted the run to GitHub', async () => {
    const { rootCause, failures } = makeCascade();
    getFailures.mockReturnValue(failures);
    const { params } = createParams();

    await processJUnitReports(['report.xml'], params);

    expect(createFailureIssue).toHaveBeenCalledTimes(1);
    expect(createFailureIssue.mock.calls[0][1]).toBe(rootCause);
  });

  it('does not update tracked issues for cascading failures', async () => {
    const { cascading, failures } = makeCascade();
    getFailures.mockReturnValue(failures);
    // every cascading failure is already tracked, so without the guard each would be bumped
    const { params } = createParams(cascading.map(createExistingIssue));

    await processJUnitReports(['report.xml'], params);

    expect(updateFailureIssue).not.toHaveBeenCalled();
  });

  it('does not consume the FTR new-issue slot', async () => {
    const { cascading } = makeCascade();
    const firstNew = makeFtrFailure(3);
    const secondNew = makeFtrFailure(4);
    getFailures.mockReturnValue([...cascading, firstNew, secondNew]);
    const { params } = createParams();

    await processJUnitReports(['report.xml'], params);

    expect(createFailureIssue).toHaveBeenCalledTimes(1);
    expect(createFailureIssue.mock.calls[0][1]).toBe(firstNew);
  });

  it('still skips cascading Jest entries without capping other Jest failures', async () => {
    const failures = [
      makeFailure(0, { testType: 'jest', cascading: true }),
      makeFailure(1, { testType: 'jest' }),
      makeFailure(2, { testType: 'jest' }),
    ];
    getFailures.mockReturnValue(failures);
    const { params } = createParams();

    await processJUnitReports(['report.xml'], params);

    expect(createFailureIssue).toHaveBeenCalledTimes(2);
    expect(createFailureIssue.mock.calls[0][1]).toBe(failures[1]);
    expect(createFailureIssue.mock.calls[1][1]).toBe(failures[2]);
  });

  it('still indexes them and hands them to the file reporter', async () => {
    const { failures } = makeCascade();
    getFailures.mockReturnValue(failures);
    const { params } = createParams();

    await processJUnitReports(['report.xml'], params);

    expect(reportFailuresToEs.mock.calls[0][1]).toHaveLength(3);
    expect(reportFailuresToFile.mock.calls[0][1]).toHaveLength(3);
  });
});

describe('processJUnitReports same-error failures', () => {
  const makeSameErrorFailure = (i: number, overrides: Partial<TestFailure> = {}): TestFailure => ({
    ...makeFailure(i),
    failure: `Error: expected 200 "OK", got 500 "Internal Server Error"\n    at Test._assertStatus (a.ts:${i}:1)`,
    testType: 'ftr',
    ...overrides,
  });

  it('opens one new issue for the first failure when none of the group is tracked', async () => {
    const failures = [0, 1, 2].map((i) => makeSameErrorFailure(i));
    getFailures.mockReturnValue(failures);
    const { params } = createParams();

    await processJUnitReports(['report.xml'], params);

    expect(createFailureIssue).toHaveBeenCalledTimes(1);
    expect(createFailureIssue.mock.calls[0][1]).toBe(failures[0]);
  });

  it('still updates the tracked issues of every failure in the group', async () => {
    const failures = [0, 1, 2].map((i) => makeSameErrorFailure(i));
    getFailures.mockReturnValue(failures);
    const { params } = createParams(failures.map(createExistingIssue));

    await processJUnitReports(['report.xml'], params);

    expect(updateFailureIssue).toHaveBeenCalledTimes(3);
    expect(createFailureIssue).not.toHaveBeenCalled();
  });

  it('opens no new issue when another test in the group is tracked', async () => {
    const failures = [0, 1, 2].map((i) => makeSameErrorFailure(i));
    getFailures.mockReturnValue(failures);
    const { params } = createParams([createExistingIssue(failures[2])]);

    await processJUnitReports(['report.xml'], params);

    expect(updateFailureIssue).toHaveBeenCalledTimes(1);
    expect(updateFailureIssue.mock.calls[0][5]).toBe(failures[2]);
    expect(createFailureIssue).not.toHaveBeenCalled();
  });

  it('opens no new issue when another test in the group is tracked by a flaky suite issue', async () => {
    const failures = [0, 1, 2].map((i) => makeSameErrorFailure(i));
    getFailures.mockReturnValue(failures);
    const { params } = createParams([], [[failures[2], createSuiteIssue(failures[2])]]);

    await processJUnitReports(['report.xml'], params);

    expect(createFailureIssue).not.toHaveBeenCalled();
  });

  it('does not take the new-issue slot from a failure with a different error', async () => {
    const failures = [...[0, 1, 2].map((i) => makeSameErrorFailure(i)), makeFailure(3)];
    getFailures.mockReturnValue(failures);
    const { params } = createParams([createExistingIssue(failures[1])]);

    await processJUnitReports(['report.xml'], params);

    expect(createFailureIssue).toHaveBeenCalledTimes(1);
    expect(createFailureIssue.mock.calls[0][1]).toBe(failures[3]);
  });

  it('leaves failures alone when only two share an error', async () => {
    const failures = [0, 1].map((i) => makeSameErrorFailure(i));
    getFailures.mockReturnValue(failures);
    const { params } = createParams();

    await processJUnitReports(['report.xml'], params);

    expect(failures.some(({ sameErrorAs }) => sameErrorAs)).toBe(false);
  });

  it('does not count duplicate classname+name entries toward the threshold', async () => {
    const failures = [makeSameErrorFailure(0), makeSameErrorFailure(0), makeSameErrorFailure(1)];
    getFailures.mockReturnValue(failures);
    const { params } = createParams();

    await processJUnitReports(['report.xml'], params);

    expect(failures.some(({ sameErrorAs }) => sameErrorAs)).toBe(false);
  });

  it('only applies to FTR failures', async () => {
    const failures = [0, 1, 2].map((i) => makeSameErrorFailure(i, { testType: 'jest' }));
    getFailures.mockReturnValue(failures);
    const { params } = createParams();

    await processJUnitReports(['report.xml'], params);

    expect(failures.some(({ sameErrorAs }) => sameErrorAs)).toBe(false);
  });
});

describe('processJUnitReports infrastructure failures', () => {
  const makeInfraFailure = (i: number): TestFailure => ({
    ...makeFailure(i),
    likelyIrrelevant: true,
    infraReason: { category: 'es_timeout', message: 'Elasticsearch timed out.' },
  });

  it('neither creates nor updates issues for them', async () => {
    const failures = [makeInfraFailure(0), makeInfraFailure(1)];
    getFailures.mockReturnValue(failures);
    const { params } = createParams([createExistingIssue(failures[1])]);

    await processJUnitReports(['report.xml'], params);

    expect(createFailureIssue).not.toHaveBeenCalled();
    expect(updateFailureIssue).not.toHaveBeenCalled();
  });

  it('explains the infrastructure reason in the report message', async () => {
    getFailures.mockReturnValue([makeInfraFailure(0)]);
    const { params } = createParams();

    await processJUnitReports(['report.xml'], params);

    expect(addMessagesToReport.mock.calls[0][0].messages).toContainEqual({
      classname: 'suite 0',
      name: 'test 0',
      message:
        'Failure is likely an infrastructure issue (es_timeout), so an issue was not created ' +
        'or updated. Elasticsearch timed out.',
    });
  });
});
