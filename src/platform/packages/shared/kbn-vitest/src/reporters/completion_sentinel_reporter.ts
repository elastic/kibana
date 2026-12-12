/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Fs from 'node:fs';
import Path from 'node:path';

import type {
  Reporter,
  SerializedError,
  TestModule,
  TestRunEndReason,
  TestSpecification,
} from 'vitest/node';

import { formatSerializedError } from './test_case_utils';

export interface VitestCompletionSummary {
  completed: boolean;
  reason: TestRunEndReason;
  expectedModules: number;
  completedModules: number;
  passedTests: number;
  failedTests: number;
  skippedTests: number;
  moduleErrors: number;
  unhandledErrors: number;
  failedTestDetails: Array<{
    filePath: string;
    fullName: string;
    failureMessage: string;
  }>;
  projectResults: Record<
    string,
    {
      expectedModules: number;
      completedModules: number;
      passedTests: number;
      failedTests: number;
      moduleErrors: number;
    }
  >;
}

/**
 * Vitest reporter used by `scripts/vitest_all` (when `KBN_VITEST_COMPLETION_FILE` is set)
 * to write an atomic completion record once Vitest finishes all scheduled test modules.
 *
 * If a worker or test prematurely calls `process.exit(0)`, either the sentinel file is never
 * written or `completedModules < expectedModules`, allowing `vitest_all` to strictly fail the run.
 */
export class CompletionSentinelReporter implements Reporter {
  private readonly outputPath: string | undefined;
  private expectedModules = 0;
  private readonly expectedByProject = new Map<string, number>();

  constructor(outputPath: string | undefined = process.env.KBN_VITEST_COMPLETION_FILE) {
    this.outputPath = outputPath;
  }

  public onTestRunStart(specifications: ReadonlyArray<TestSpecification>): void {
    this.expectedModules = specifications.length;
    this.expectedByProject.clear();
    for (const spec of specifications) {
      const name = spec.project.name || 'default';
      this.expectedByProject.set(name, (this.expectedByProject.get(name) ?? 0) + 1);
    }
  }

  public onTestRunEnd(
    testModules: ReadonlyArray<TestModule>,
    unhandledErrors: ReadonlyArray<SerializedError>,
    reason: TestRunEndReason
  ): void {
    if (!this.outputPath) {
      return;
    }

    let completedModules = 0;
    let passedTests = 0;
    let failedTests = 0;
    let skippedTests = 0;
    let moduleErrors = 0;
    const failedTestDetails: VitestCompletionSummary['failedTestDetails'] = [];
    const projectResults: VitestCompletionSummary['projectResults'] = {};

    for (const [projectName, expectedCount] of this.expectedByProject.entries()) {
      projectResults[projectName] = {
        expectedModules: expectedCount,
        completedModules: 0,
        passedTests: 0,
        failedTests: 0,
        moduleErrors: 0,
      };
    }

    for (const testModule of testModules) {
      const projectName = testModule.project.name || 'default';
      const proj =
        projectResults[projectName] ??
        (projectResults[projectName] = {
          expectedModules: 0,
          completedModules: 0,
          passedTests: 0,
          failedTests: 0,
          moduleErrors: 0,
        });

      const state = testModule.state();
      if (state === 'passed' || state === 'failed' || state === 'skipped') {
        completedModules += 1;
        proj.completedModules += 1;
      }

      const errors = testModule.errors();
      if (errors.length > 0) {
        moduleErrors += errors.length;
        proj.moduleErrors += errors.length;
        for (const err of errors) {
          failedTestDetails.push({
            filePath: testModule.moduleId,
            fullName: Path.basename(testModule.moduleId),
            failureMessage: formatSerializedError(err),
          });
        }
      }

      for (const testCase of testModule.children.allTests()) {
        const result = testCase.result();
        if (result.state === 'passed') {
          passedTests += 1;
          proj.passedTests += 1;
        } else if (result.state === 'failed') {
          failedTests += 1;
          proj.failedTests += 1;
          failedTestDetails.push({
            filePath: testModule.moduleId,
            fullName: testCase.fullName,
            failureMessage: result.errors.map(formatSerializedError).join('\n\n'),
          });
        } else if (result.state === 'skipped') {
          skippedTests += 1;
        }
      }
    }

    const summary: VitestCompletionSummary = {
      completed: reason !== 'interrupted' && completedModules >= this.expectedModules,
      reason,
      expectedModules: this.expectedModules,
      completedModules,
      passedTests,
      failedTests,
      skippedTests,
      moduleErrors,
      unhandledErrors: unhandledErrors.length,
      failedTestDetails,
      projectResults,
    };

    try {
      Fs.mkdirSync(Path.dirname(this.outputPath), { recursive: true });
      const tmpPath = `${this.outputPath}.tmp-${process.pid}`;
      Fs.writeFileSync(tmpPath, JSON.stringify(summary), 'utf8');
      Fs.renameSync(tmpPath, this.outputPath);
    } catch {
      // Best-effort sentinel write; if absent, vitest_all treats the run as incomplete.
    }
  }
}
