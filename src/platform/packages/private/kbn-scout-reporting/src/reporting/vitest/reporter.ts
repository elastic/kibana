/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import path from 'node:path';

import stripAnsi from 'strip-ansi';
import type { Reporter, SerializedError, TestCase, TestModule, TestSuite } from 'vitest/node';
import {
  type CodeOwnerArea,
  type CodeOwnersEntry,
  findAreaForCodeOwner,
  getCodeOwnersEntries,
  getOwningTeamsForPath,
} from '@kbn/code-owners';
import { REPO_ROOT } from '@kbn/repo-info';
import { SCOUT_REPORT_OUTPUT_ROOT, SCOUT_TEST_RUN_SCOPE } from '@kbn/scout-info';
import { ToolingLog } from '@kbn/tooling-log';

import {
  buildScoutTargetInfo,
  computeTestID,
  datasources,
  generateTestRunId,
  ScoutEventsReport,
  type ScoutFileInfo,
  ScoutReportEventAction,
  type ScoutTestRunInfo,
} from '../../..';
import { sanitizeTestTitle, stripStackFrames } from '../jest/formatting';
import type { ScoutVitestReporterOptions } from './options';

const getAncestorTitles = (testCase: TestCase): string[] => {
  const titles: string[] = [];
  let parent: TestSuite | TestModule = testCase.parent;
  while (parent.type === 'suite') {
    titles.unshift(parent.name);
    parent = parent.parent;
  }
  return titles;
};

/**
 * Scout Vitest flaky-test and events reporter emitting `ScoutEventsReport` NDJSON files
 * compatible with Scout's `upload_report_events.sh` pipeline step.
 */
export class ScoutVitestReporter implements Reporter {
  public readonly name: string;
  public readonly scoutLog: ToolingLog;
  public readonly runId: string;
  private readonly report: ScoutEventsReport;
  private baseTestRunInfo: ScoutTestRunInfo;
  private readonly codeOwnersEntries: CodeOwnersEntry[];
  private startTime = Date.now();

  constructor(private readonly reporterOptions: ScoutVitestReporterOptions = {}) {
    this.scoutLog = new ToolingLog({
      level: 'info',
      writeTo: process.stdout,
    });

    this.name = this.reporterOptions.name || 'Vitest tests (unit)';
    this.runId = this.reporterOptions.runId || generateTestRunId();
    this.scoutLog.info(`Scout test run ID: ${this.runId}`);

    this.report = new ScoutEventsReport(this.scoutLog);
    this.baseTestRunInfo = {
      id: this.runId,
      target: buildScoutTargetInfo(),
      scope: SCOUT_TEST_RUN_SCOPE,
      config: {
        category: reporterOptions.configCategory,
      },
    };

    this.codeOwnersEntries = getCodeOwnersEntries();
  }

  private getFileOwners(filePath: string): string[] {
    return getOwningTeamsForPath(path.resolve(REPO_ROOT, filePath), this.codeOwnersEntries);
  }

  private getOwnerAreas(owners: string[]): CodeOwnerArea[] {
    return owners
      .map((owner) => findAreaForCodeOwner(owner))
      .filter((area): area is CodeOwnerArea => area !== undefined);
  }

  private getScoutFileInfoForPath(filePath: string): ScoutFileInfo {
    const fileOwners = this.getFileOwners(filePath);
    const areas = this.getOwnerAreas(fileOwners);
    return {
      path: filePath,
      owner: fileOwners.length > 0 ? fileOwners : 'unknown',
      area: areas.length > 0 ? areas : 'unknown',
    };
  }

  public get reportRootPath(): string {
    const outputPath = this.reporterOptions.outputPath || SCOUT_REPORT_OUTPUT_ROOT;
    return path.join(outputPath, `scout-vitest-${this.runId}`);
  }

  public parseFailureError(error: SerializedError): { message: string; stack_trace?: string } {
    const rawMessage = stripAnsi(error.message ?? String(error));
    const rawStack = error.stack ? stripAnsi(error.stack) : undefined;
    if (rawStack) {
      return { message: rawMessage, stack_trace: rawStack };
    }

    const match = rawMessage.match(/(?<message>^.+?)(\r\n|\r|\n)(?=.+?at)\s(?<stack_trace>.+$)/s);
    if (match?.groups) {
      return {
        message: match.groups.message,
        stack_trace: match.groups.stack_trace,
      };
    }

    return { message: rawMessage };
  }

  public logTestCase(testCase: TestCase, filePath: string): void {
    const ancestorTitles = getAncestorTitles(testCase).map(stripStackFrames);
    const title = stripStackFrames(testCase.name);
    const testFullName = [...ancestorTitles, title].join(' ');
    const result = testCase.result();
    const diagnostic = testCase.diagnostic();

    const parsedErrorMessages: string[] = [];
    const parsedStackTraces: string[] = [];

    const errors =
      result.state === 'failed' || result.state === 'passed' ? (result.errors ?? []) : [];
    for (const err of errors) {
      const parsed = this.parseFailureError(err);
      if (parsed.message) {
        parsedErrorMessages.push(parsed.message);
      }
      if (parsed.stack_trace) {
        parsedStackTraces.push(parsed.stack_trace);
      }
    }

    const relFilePath = path.relative(REPO_ROOT, filePath);
    const status =
      result.state === 'pending'
        ? 'skipped'
        : result.state === 'passed' && diagnostic?.flaky
          ? 'flaky'
          : result.state;

    this.report.logEvent({
      ...datasources.environmentMetadata,
      reporter: {
        name: this.name,
        type: 'vitest',
      },
      test_run: this.baseTestRunInfo,
      suite: {
        title: sanitizeTestTitle(ancestorTitles.join(' ')) || 'unknown',
        type: ancestorTitles.length <= 1 ? 'root' : 'suite',
      },
      test: {
        id: computeTestID(relFilePath, testFullName),
        title: sanitizeTestTitle(title),
        tags: [...testCase.tags],
        file: this.getScoutFileInfoForPath(relFilePath),
        status,
        duration: Math.round(diagnostic?.duration ?? 0),
      },
      event: {
        action: ScoutReportEventAction.TEST_END,
        error: {
          message:
            parsedErrorMessages.length > 0
              ? parsedErrorMessages.join('\n--- NEXT ERROR ---\n')
              : undefined,
          stack_trace:
            parsedStackTraces.length > 0
              ? parsedStackTraces.join('\n--- NEXT STACK TRACE ---\n')
              : undefined,
        },
      },
    });
  }

  public onTestRunStart(): void {
    this.startTime = Date.now();
    this.baseTestRunInfo = {
      ...this.baseTestRunInfo,
      config: {
        ...this.baseTestRunInfo.config,
        file:
          process.env.VITEST_CONFIG_PATH !== undefined
            ? this.getScoutFileInfoForPath(path.relative(REPO_ROOT, process.env.VITEST_CONFIG_PATH))
            : undefined,
      },
    };

    this.report.logEvent({
      ...datasources.environmentMetadata,
      '@timestamp': new Date(this.startTime),
      reporter: {
        name: this.name,
        type: 'vitest',
      },
      test_run: this.baseTestRunInfo,
      event: {
        action: ScoutReportEventAction.RUN_BEGIN,
      },
    });
  }

  public async onTestRunEnd(
    testModules: ReadonlyArray<TestModule>,
    unhandledErrors: ReadonlyArray<SerializedError>
  ): Promise<void> {
    let passes = 0;
    let failures = unhandledErrors.length;
    let pending = 0;
    let total = 0;

    for (const testModule of testModules) {
      for (const testCase of testModule.children.allTests()) {
        total += 1;
        const state = testCase.result().state;
        if (state === 'passed') {
          passes += 1;
        } else if (state === 'failed') {
          failures += 1;
        } else {
          pending += 1;
        }
        this.logTestCase(testCase, testModule.moduleId);
      }
      if (testModule.errors().length > 0) {
        failures += testModule.errors().length;
      }
    }

    this.report.logEvent({
      ...datasources.environmentMetadata,
      reporter: {
        name: this.name,
        type: 'vitest',
      },
      test_run: {
        ...this.baseTestRunInfo,
        status: failures === 0 ? 'passed' : 'failed',
        duration: Math.max(0, Date.now() - this.startTime),
        tests: {
          failures,
          passes,
          pending,
          total,
        },
      },
      event: {
        action: ScoutReportEventAction.RUN_END,
      },
      process: {
        uptime: Math.floor(process.uptime() * 1000),
      },
    });

    try {
      this.report.save(this.reportRootPath);
    } catch (error) {
      this.scoutLog.error(error);
    } finally {
      this.report.conclude();
    }
  }
}
