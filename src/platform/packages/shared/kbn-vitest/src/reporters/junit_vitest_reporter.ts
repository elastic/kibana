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

import type { Reporter, SerializedError, TestModule } from 'vitest/node';
import { REPO_ROOT } from '@kbn/repo-info';

import { getUniqueJunitReportPath } from './report_path';
import { formatSerializedError, getAncestorTitles, prettifyCommandLine } from './test_case_utils';
import { escapeCdata, XmlElement } from './xml';

export interface JUnitVitestReporterOptions {
  reportName?: string;
  rootDirectory?: string;
}

const msToIso = (ms: number | undefined): string | undefined =>
  typeof ms === 'number' ? new Date(ms).toISOString().slice(0, -5) : undefined;

const msToSec = (ms: number | undefined): string | undefined =>
  typeof ms === 'number' ? (ms / 1000).toFixed(3) : undefined;

/**
 * Vitest reporter producing Kibana-compatible JUnit XML reports under `target/junit` on CI.
 */
export class JUnitVitestReporter implements Reporter {
  private readonly reportName: string;
  private readonly rootDirectory: string;
  private startTime = Date.now();

  constructor(options: JUnitVitestReporterOptions = {}) {
    this.reportName = options.reportName ?? 'Vitest Tests';
    this.rootDirectory = options.rootDirectory ? Path.resolve(options.rootDirectory) : REPO_ROOT;
  }

  public onTestRunStart(): void {
    this.startTime = Date.now();
  }

  public onTestRunEnd(
    testModules: ReadonlyArray<TestModule>,
    unhandledErrors: ReadonlyArray<SerializedError>
  ): void {
    if (!process.env.CI || process.env.DISABLE_JUNIT_REPORTER || testModules.length === 0) {
      return;
    }

    const commandLine = prettifyCommandLine(process.argv);
    const root = new XmlElement('testsuites');

    let totalTests = 0;
    let totalFailures = 0;
    let totalSkipped = 0;

    for (const testModule of testModules) {
      const moduleErrors = testModule.errors();
      const testCases = [...testModule.children.allTests()];
      const relFilePath = Path.relative(this.rootDirectory, testModule.moduleId);
      const moduleDuration = testModule.diagnostic().duration;

      let suiteFailures = moduleErrors.length;
      let suiteSkipped = 0;

      for (const testCase of testCases) {
        const state = testCase.result().state;
        if (state === 'failed') {
          suiteFailures += 1;
        } else if (state === 'skipped') {
          suiteSkipped += 1;
        }
      }

      const suiteTestCount = Math.max(testCases.length, moduleErrors.length);
      totalTests += suiteTestCount;
      totalFailures += suiteFailures;
      totalSkipped += suiteSkipped;

      const suiteEl = root.ele('testsuite', {
        name: relFilePath,
        timestamp: msToIso(this.startTime),
        time: msToSec(moduleDuration),
        tests: suiteTestCount,
        failures: suiteFailures,
        skipped: suiteSkipped,
        file: testModule.moduleId,
        'command-line': commandLine,
      });

      const relDir = Path.dirname(relFilePath);
      const classname = `${this.reportName}.${relDir.replace(/\./g, '·')}`;

      if (moduleErrors.length > 0 && testCases.length === 0) {
        const testEl = suiteEl.ele('testcase', {
          classname,
          name: `${relFilePath} (collection error)`,
          time: msToSec(moduleDuration),
        });
        for (const err of moduleErrors) {
          testEl.ele('failure').dat(escapeCdata(formatSerializedError(err)));
        }
      }

      for (const testCase of testCases) {
        const result = testCase.result();
        const ancestors = getAncestorTitles(testCase);
        const testEl = suiteEl.ele('testcase', {
          classname,
          name: [...ancestors, testCase.name].join(' '),
          time: msToSec(testCase.diagnostic()?.duration),
        });

        if (result.state === 'failed') {
          for (const err of result.errors) {
            testEl.ele('failure').dat(escapeCdata(formatSerializedError(err)));
          }
        } else if (result.state === 'skipped') {
          testEl.ele('skipped');
        }
      }
    }

    if (unhandledErrors.length > 0) {
      totalFailures += unhandledErrors.length;
      const unhandledSuite = root.ele('testsuite', {
        name: 'unhandled-errors',
        timestamp: msToIso(this.startTime),
        time: msToSec(Date.now() - this.startTime),
        tests: unhandledErrors.length,
        failures: unhandledErrors.length,
        skipped: 0,
        'command-line': commandLine,
      });
      for (const err of unhandledErrors) {
        const tc = unhandledSuite.ele('testcase', {
          classname: this.reportName,
          name: err.name ?? 'Unhandled Error',
        });
        tc.ele('failure').dat(escapeCdata(formatSerializedError(err)));
      }
    }

    root.att({
      name: 'vitest',
      timestamp: msToIso(this.startTime),
      time: msToSec(Date.now() - this.startTime),
      tests: totalTests,
      failures: totalFailures,
      skipped: totalSkipped,
      'command-line': commandLine,
    });

    const reportPath = getUniqueJunitReportPath(this.rootDirectory, this.reportName);
    Fs.mkdirSync(Path.dirname(reportPath), { recursive: true });
    Fs.writeFileSync(reportPath, root.end(), 'utf8');
  }
}
