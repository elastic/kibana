/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import path from 'node:path';
import type { TestCase, TestModule } from 'vitest/node';
import { REPO_ROOT } from '@kbn/repo-info';
import { ScoutTestRunConfigCategory } from '@kbn/scout-info';

import { ScoutVitestReporter } from './reporter';

describe('ScoutVitestReporter', () => {
  it('computes reportRootPath under outputPath with scout-vitest prefix', () => {
    const reporter = new ScoutVitestReporter({
      name: 'Vitest tests (unit)',
      runId: 'test-run-123',
      outputPath: '/tmp/scout-out',
      configCategory: ScoutTestRunConfigCategory.UNIT_TEST,
    });

    expect(reporter.reportRootPath).toBe('/tmp/scout-out/scout-vitest-test-run-123');
  });

  it('logs test events and saves report without throwing', async () => {
    const reporter = new ScoutVitestReporter({
      name: 'Vitest tests (unit)',
      runId: 'test-run-456',
      outputPath: '/tmp/scout-vitest-test-out',
      configCategory: ScoutTestRunConfigCategory.UNIT_TEST,
    });

    const saveSpy = jest.spyOn(reporter['report'], 'save').mockImplementation(() => {});
    const concludeSpy = jest.spyOn(reporter['report'], 'conclude').mockImplementation(() => {});
    const logEventSpy = jest.spyOn(reporter['report'], 'logEvent');

    const mockModule = {
      type: 'module',
      moduleId: path.join(REPO_ROOT, 'src/platform/packages/shared/kbn-vitest/src/example.test.ts'),
      errors: () => [],
      children: {
        *allTests() {
          yield {
            type: 'test',
            name: 'passes cleanly',
            tags: [],
            parent: {
              type: 'suite',
              name: 'example suite',
              parent: { type: 'module' },
            },
            result: () => ({ state: 'passed', errors: undefined }),
            diagnostic: () => ({ duration: 12, flaky: false, retryCount: 0 }),
          } as unknown as TestCase;
        },
      },
    } as unknown as TestModule;

    reporter.onTestRunStart();
    await reporter.onTestRunEnd([mockModule], []);

    expect(logEventSpy).toHaveBeenCalledTimes(3);
    expect(logEventSpy.mock.calls[0][0].reporter).toEqual({
      name: 'Vitest tests (unit)',
      type: 'vitest',
    });
    expect(logEventSpy.mock.calls[1][0].test?.status).toBe('passed');
    expect(logEventSpy.mock.calls[2][0].test_run.tests).toEqual({
      failures: 0,
      passes: 1,
      pending: 0,
      total: 1,
    });
    expect(saveSpy).toHaveBeenCalledWith('/tmp/scout-vitest-test-out/scout-vitest-test-run-456');
    expect(concludeSpy).toHaveBeenCalled();
  });
});
