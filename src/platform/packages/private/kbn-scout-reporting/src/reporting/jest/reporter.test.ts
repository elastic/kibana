/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import path from 'node:path';
import type { Config } from '@jest/reporters';
import type { TestResult } from '@jest/types';
import { REPO_ROOT } from '@kbn/repo-info';
import { ScoutJestReporter } from './reporter';
import { MAX_TEST_TITLE_LENGTH } from './formatting';
import { ScoutEventsReport, type ScoutReportEvent } from '../report';
import { computeTestID } from '../../helpers';

jest.mock('@kbn/code-owners', () => ({
  getCodeOwnersEntries: jest.fn(() => []),
  getOwningTeamsForPath: jest.fn(() => []),
  findAreaForCodeOwner: jest.fn(() => undefined),
}));

const TEST_FILE = 'path/to/file.test.ts';

const createAssertionResult = ({
  title,
  ancestorTitles = ['My Suite'],
}: {
  title: string;
  ancestorTitles?: string[];
}): TestResult.AssertionResult => ({
  ancestorTitles,
  fullName: [...ancestorTitles, title].join(' '),
  title,
  status: 'passed',
  duration: 10,
  failureDetails: [],
  failureMessages: [],
  numPassingAsserts: 1,
});

const withStackTrace = (message: string, agent: string): string =>
  [
    message,
    `    at /opt/buildkite-agent/builds/${agent}/elastic/kibana-on-merge/kibana/${TEST_FILE}:12:5`,
    `    at Object.<anonymous> (/opt/buildkite-agent/builds/${agent}/elastic/kibana-on-merge/kibana/node_modules/jest-circus/build/index.js:1:1)`,
  ].join('\n');

describe('ScoutJestReporter', () => {
  let reporter: ScoutJestReporter;
  let logEventSpy: jest.SpyInstance<void, [ScoutReportEvent]>;

  const logTestResult = (result: TestResult.AssertionResult): ScoutReportEvent => {
    logEventSpy.mockClear();
    reporter.logTestResult({ result, filePath: path.join(REPO_ROOT, TEST_FILE) });
    const [[event]] = logEventSpy.mock.calls;
    return event;
  };

  beforeEach(() => {
    logEventSpy = jest.spyOn(ScoutEventsReport.prototype, 'logEvent').mockImplementation(() => {});
    reporter = new ScoutJestReporter({} as Config.GlobalConfig, { runId: 'test-run-id' });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('logTestResult', () => {
    it('reports titles and the test ID unchanged for ordinary tests', () => {
      const { suite, test } = logTestResult(createAssertionResult({ title: 'should work' }));

      expect(suite?.title).toBe('My Suite');
      expect(test?.title).toBe('should work');
      expect(test?.id).toBe(computeTestID(TEST_FILE, 'My Suite should work'));
    });

    it('drops stack frames from titles so the test ID is the same on every CI agent', () => {
      const first = logTestResult(
        createAssertionResult({
          title: withStackTrace('maps NotFoundError: missing', 'bk-agent-1'),
        })
      );
      const second = logTestResult(
        createAssertionResult({
          title: withStackTrace('maps NotFoundError: missing', 'bk-agent-2'),
        })
      );

      expect(first.test?.title).toBe('maps NotFoundError: missing');
      expect(first.test?.id).toBe(computeTestID(TEST_FILE, 'My Suite maps NotFoundError: missing'));
      expect(second.test?.id).toBe(first.test?.id);
    });

    it('drops stack frames from suite titles without dropping nested titles', () => {
      const { suite, test } = logTestResult(
        createAssertionResult({
          title: 'should work',
          ancestorTitles: [withStackTrace('Error: boom', 'bk-agent-1'), 'nested'],
        })
      );

      expect(suite?.title).toBe('Error: boom nested');
      expect(test?.id).toBe(computeTestID(TEST_FILE, 'Error: boom nested should work'));
    });

    it('keeps distinct test IDs for tests under a suite whose title has stack frames', () => {
      const ancestorTitles = [withStackTrace('Error: boom', 'bk-agent-1')];
      const first = logTestResult(createAssertionResult({ title: 'first', ancestorTitles }));
      const second = logTestResult(createAssertionResult({ title: 'second', ancestorTitles }));

      expect(first.test?.id).toBe(computeTestID(TEST_FILE, 'Error: boom first'));
      expect(second.test?.id).toBe(computeTestID(TEST_FILE, 'Error: boom second'));
    });

    it('caps long titles while keeping distinct test IDs', () => {
      const prefix = 'rejects '.padEnd(MAX_TEST_TITLE_LENGTH, 'x');
      const first = logTestResult(createAssertionResult({ title: `${prefix}a` }));
      const second = logTestResult(createAssertionResult({ title: `${prefix}b` }));

      expect(first.test?.title).toBe(prefix);
      expect(second.test?.title).toBe(prefix);
      expect(first.test?.id).not.toBe(second.test?.id);
    });

    it('caps long suite titles', () => {
      const { suite } = logTestResult(
        createAssertionResult({
          title: 'should work',
          ancestorTitles: ['x'.repeat(MAX_TEST_TITLE_LENGTH + 10)],
        })
      );

      expect(suite?.title).toHaveLength(MAX_TEST_TITLE_LENGTH);
    });
  });
});
