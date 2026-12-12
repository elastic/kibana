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

import type { Reporter, TestModule } from 'vitest/node';
import { REPO_ROOT } from '@kbn/repo-info';

export interface SlowTestReporterOptions {
  warnOnSlowerThan?: number;
  color?: boolean;
  showAllSlowTests?: boolean;
}

export interface SlowTestRecord {
  duration: number;
  fullName: string;
  filePath: string;
}

const DEFAULT_WARN_THRESHOLD_MS = 300;
const MAX_TESTS_SHOWN = 5;

const COLORS = {
  YELLOW: '\x1b[33m',
  RED_BG: '\x1b[41m',
  BOLD_WHITE: '\x1b[1;37m',
  GREY: '\x1b[90m',
  BOLD_GREY: '\x1b[1;90m',
  ITALIC: '\x1b[3m',
  RESET: '\x1b[0m',
} as const;

/**
 * Vitest reporter that warns about tests exceeding the configured threshold (default 300 ms)
 * and optionally writes the slow-test list to `SLOW_TESTS_OUTPUT_PATH`.
 */
export class SlowTestVitestReporter implements Reporter {
  private readonly warnOnSlowerThan: number;
  private readonly color: boolean;
  private readonly showAllSlowTests: boolean;
  private readonly slowTests: SlowTestRecord[] = [];

  constructor(options: SlowTestReporterOptions = {}) {
    this.warnOnSlowerThan = options.warnOnSlowerThan ?? DEFAULT_WARN_THRESHOLD_MS;
    this.color = options.color ?? true;
    this.showAllSlowTests = options.showAllSlowTests ?? process.env.SHOW_ALL_SLOW_TESTS === 'true';
  }

  public onTestModuleEnd(testModule: TestModule): void {
    for (const testCase of testModule.children.allTests()) {
      const duration = testCase.diagnostic()?.duration ?? 0;
      if (duration > this.warnOnSlowerThan) {
        this.slowTests.push({
          duration: Math.round(duration),
          fullName: testCase.fullName,
          filePath: testModule.moduleId,
        });
      }
    }
  }

  public onTestRunEnd(): void {
    if (process.env.SLOW_TESTS_OUTPUT_PATH && this.slowTests.length > 0) {
      try {
        const outputPath = process.env.SLOW_TESTS_OUTPUT_PATH;
        Fs.mkdirSync(Path.dirname(outputPath), { recursive: true });
        Fs.writeFileSync(outputPath, JSON.stringify(this.slowTests, null, 2));
      } catch {
        // Never fail the test run if writing the auxiliary slow-test JSON fails.
      }
    }

    if (this.slowTests.length === 0) {
      return;
    }

    const sorted = [...this.slowTests].sort((left, right) => right.duration - left.duration);
    const displayed = this.showAllSlowTests ? sorted : sorted.slice(0, MAX_TESTS_SHOWN);
    const byFile = new Map<string, SlowTestRecord[]>();

    for (const entry of displayed) {
      const rel = Path.relative(REPO_ROOT, entry.filePath);
      const list = byFile.get(rel) ?? [];
      list.push(entry);
      byFile.set(rel, list);
    }

    const lines: string[] = [''];
    const plural = this.slowTests.length === 1 ? '' : 's';
    lines.push(
      this.colorize(
        `⚠️  Found ${this.slowTests.length} slow test${plural} (>${this.warnOnSlowerThan}ms):`,
        `${COLORS.YELLOW}\x1b[1m`
      )
    );

    for (const [relFile, tests] of byFile.entries()) {
      lines.push(` ${this.formatFilePath(relFile)}`);
      for (const test of tests) {
        const name = this.colorize(test.fullName, COLORS.GREY);
        const duration = this.formatDuration(test.duration);
        const badge = this.color
          ? `(${COLORS.RED_BG}${COLORS.BOLD_WHITE}${duration}${COLORS.RESET})`
          : `(${duration})`;
        lines.push(`   • ${name} ${badge}`);
      }
    }

    if (!this.showAllSlowTests && this.slowTests.length > MAX_TESTS_SHOWN) {
      const remaining = this.slowTests.length - MAX_TESTS_SHOWN;
      lines.push(
        this.colorize(
          ` ... and ${remaining} others (SHOW_ALL_SLOW_TESTS=true to see all slow tests)`,
          COLORS.GREY
        )
      );
    }

    lines.push('');
    lines.push(
      this.colorize(
        'Timing varies between machines - use as approximate guidance',
        ` ℹ️  ${COLORS.GREY}${COLORS.ITALIC}`
      )
    );
    lines.push('');

    process.stdout.write(`${lines.join('\n')}\n`);
  }

  public getSlowTests(): readonly SlowTestRecord[] {
    return this.slowTests;
  }

  private colorize(text: string, code: string): string {
    return this.color ? `${code}${text}${COLORS.RESET}` : text;
  }

  private formatFilePath(filePath: string): string {
    if (!this.color) {
      return filePath;
    }
    const lastSlash = filePath.lastIndexOf('/');
    if (lastSlash === -1) {
      return `${COLORS.BOLD_WHITE}${filePath}${COLORS.RESET}`;
    }
    return `${COLORS.GREY}${filePath.slice(0, lastSlash + 1)}${COLORS.RESET}${COLORS.BOLD_WHITE}${filePath.slice(lastSlash + 1)}${COLORS.RESET}`;
  }

  private formatDuration(ms: number): string {
    return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`;
  }
}
