/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Fs from 'node:fs';
import Os from 'node:os';
import Path from 'node:path';

import execa from 'execa';
import {
  getAffectedMoonVitestTargets,
  getMoonExecutablePath,
  type MoonDownstreamMode,
} from '@kbn/moon';
import { REPO_ROOT } from '@kbn/repo-info';

import { findVitestConfig } from './configs';

export interface VitestFailedTest {
  file: string;
  name: string;
  message: string;
}

export interface MoonVitestTaskResult {
  project: string;
  passed: boolean;
  cached: boolean;
  testCount: number;
  failedTests: VitestFailedTest[];
  configPath?: string;
}

export interface MoonVitestResult {
  taskCount: number;
  cachedCount: number;
  totalTests: number;
  failed: MoonVitestTaskResult[];
  exitCode: number;
  warnings?: string[];
  logPath?: string;
  failureExcerpt?: string[];
  verboseDetail?: string;
}

export interface MoonVitestProgress {
  completedCount: number;
}

interface VitestJsonReport {
  numTotalTests?: number;
  success?: boolean;
  testResults?: Array<{
    name?: string;
    status?: string;
    message?: string;
    assertionResults?: Array<{
      fullName?: string;
      title?: string;
      status?: string;
      failureMessages?: string[];
    }>;
  }>;
}

const stripAnsi = (value: string): string => value.replace(/\x1B\[[0-9;]*[A-Za-z]/g, '');

const MOON_VITEST_PROJECT_ID_RE = '([^\\s:]+)';

const parseMoonVitestProgressProject = (line: string): string | undefined => {
  const stripped = stripAnsi(line).trim();
  const cachedMatch = stripped.match(
    new RegExp(`^pass RunTask\\(${MOON_VITEST_PROJECT_ID_RE}:vitest\\) \\(.*cached`)
  );
  if (cachedMatch) {
    return cachedMatch[1];
  }
  const summaryMatch = stripped.match(
    new RegExp(`^(?:pass|fail) RunTask\\(${MOON_VITEST_PROJECT_ID_RE}:vitest\\) \\(`)
  );
  if (summaryMatch) {
    return summaryMatch[1];
  }
  return undefined;
};

/** Parses Moon output lines produced by `moon run <project>:vitest -- --reporter=json`. */
export const parseMoonVitestOutput = (
  output: string
): { tasks: MoonVitestTaskResult[]; parseFailures: number } => {
  const tasksByProject = new Map<string, MoonVitestTaskResult>();
  let parseFailures = 0;

  for (const rawLine of output.split('\n')) {
    const line = stripAnsi(rawLine).trim();
    if (!line) {
      continue;
    }

    const summaryMatch = line.match(
      new RegExp(`^(pass|fail) RunTask\\(${MOON_VITEST_PROJECT_ID_RE}:vitest\\) \\(([^)]*)\\)`)
    );
    if (summaryMatch) {
      const [, status, project, detail] = summaryMatch;
      const existing = tasksByProject.get(project) ?? {
        project,
        passed: status === 'pass',
        cached: detail.includes('cached'),
        testCount: 0,
        failedTests: [],
      };
      existing.passed = status === 'pass' && existing.failedTests.length === 0;
      existing.cached = detail.includes('cached');
      tasksByProject.set(project, existing);
      continue;
    }

    const jsonLineMatch = line.match(
      new RegExp(`^${MOON_VITEST_PROJECT_ID_RE}:vitest \\| (\\{.*)$`)
    );
    if (jsonLineMatch) {
      const [, project, payload] = jsonLineMatch;
      try {
        const parsed = JSON.parse(payload) as VitestJsonReport;
        const existing = tasksByProject.get(project) ?? {
          project,
          passed: parsed.success !== false,
          cached: false,
          testCount: 0,
          failedTests: [],
        };
        existing.testCount += parsed.numTotalTests ?? 0;
        if (parsed.success === false) {
          existing.passed = false;
        }
        for (const suite of parsed.testResults ?? []) {
          const suiteFile = suite.name ? Path.relative(REPO_ROOT, suite.name) : '';
          if (!existing.configPath && suite.name) {
            const cfg = findVitestConfig(suite.name);
            if (cfg) {
              existing.configPath = Path.relative(REPO_ROOT, cfg);
            }
          }
          if (
            suite.status === 'failed' &&
            (!suite.assertionResults || suite.assertionResults.length === 0)
          ) {
            existing.failedTests.push({
              file: suiteFile,
              name: suiteFile || project,
              message: suite.message ?? 'Suite failed to execute',
            });
          }
          for (const assertion of suite.assertionResults ?? []) {
            if (assertion.status === 'failed') {
              existing.failedTests.push({
                file: suiteFile,
                name: assertion.fullName || assertion.title || 'unnamed test',
                message: (assertion.failureMessages ?? []).join('\n\n'),
              });
            }
          }
        }
        tasksByProject.set(project, existing);
      } catch {
        parseFailures += 1;
      }
    }
  }

  return {
    tasks: [...tasksByProject.values()],
    parseFailures,
  };
};

const writeMoonVitestLog = (output: string): string | undefined => {
  try {
    const logDir = Path.join(Os.tmpdir(), 'kbn-vitest-moon-logs');
    Fs.mkdirSync(logDir, { recursive: true });
    const logPath = Path.join(logDir, `vitest-moon-${Date.now()}-${process.pid}.log`);
    Fs.writeFileSync(logPath, output, 'utf8');
    return logPath;
  } catch {
    return undefined;
  }
};

/** Runs affected Vitest unit test targets via Moon and parses structured test results. */
export const runVitestViaMoon = async ({
  changedFiles,
  verbose = false,
  downstream = 'none',
  onProgress,
}: {
  changedFiles: string[];
  verbose?: boolean;
  downstream?: MoonDownstreamMode;
  onProgress?: (progress: MoonVitestProgress) => void;
}): Promise<MoonVitestResult> => {
  const changedFilesJson = JSON.stringify({ files: changedFiles });
  const targets = await getAffectedMoonVitestTargets({ changedFilesJson, downstream });
  if (targets.length === 0) {
    return { taskCount: 0, cachedCount: 0, totalTests: 0, failed: [], exitCode: 0 };
  }

  const moonExec = await getMoonExecutablePath();
  const cpus = Os.cpus().length;
  const concurrency = Math.max(1, Math.min(targets.length, Math.floor(cpus / 2) || 1));
  const completedProjects = new Set<string>();

  const subprocess = execa(
    moonExec,
    [
      'run',
      ...targets,
      '--concurrency',
      String(concurrency),
      '--summary',
      'detailed',
      '--',
      '--reporter=json',
    ],
    {
      cwd: REPO_ROOT,
      reject: false,
      env: {
        ...process.env,
        CI_STATS_DISABLED: 'true',
        FORCE_COLOR: '1',
      },
    }
  );

  let capturedStdout = '';
  let capturedStderr = '';

  const attachLines = (
    stream: NodeJS.ReadableStream | null | undefined,
    onChunk: (chunk: string) => void
  ) => {
    if (!stream) {
      return;
    }
    let pending = '';
    stream.on('data', (chunk: Buffer | string) => {
      const text = chunk.toString();
      onChunk(text);
      pending += text;
      while (true) {
        const newline = pending.indexOf('\n');
        if (newline === -1) {
          break;
        }
        const project = parseMoonVitestProgressProject(pending.slice(0, newline));
        if (project && !completedProjects.has(project)) {
          completedProjects.add(project);
          onProgress?.({ completedCount: completedProjects.size });
        }
        pending = pending.slice(newline + 1);
      }
    });
  };

  attachLines('stdout' in subprocess ? subprocess.stdout : undefined, (chunk) => {
    capturedStdout += chunk;
  });
  attachLines('stderr' in subprocess ? subprocess.stderr : undefined, (chunk) => {
    capturedStderr += chunk;
  });

  const result = await subprocess;
  const output = `${capturedStdout || result.stdout || ''}\n${capturedStderr || result.stderr || ''}`;
  const { tasks, parseFailures } = parseMoonVitestOutput(output);
  const failed = tasks.filter((task) => !task.passed && !task.cached);
  const cachedCount = tasks.filter((task) => task.cached).length;
  const exitCode = result.exitCode ?? 0;

  const warnings: string[] = [];
  if (parseFailures > 0) {
    warnings.push(`Failed to parse ${parseFailures} Vitest JSON output line(s).`);
  }

  const hasFailure = exitCode !== 0 || failed.length > 0;
  const logPath = hasFailure ? writeMoonVitestLog(output) : undefined;
  const failureExcerpt =
    tasks.length === 0 && exitCode !== 0
      ? stripAnsi(output)
          .split('\n')
          .map((line) => line.trimEnd())
          .filter(Boolean)
          .slice(-20)
      : undefined;

  return {
    taskCount: tasks.length,
    cachedCount,
    totalTests: tasks.reduce((sum, task) => sum + task.testCount, 0),
    failed,
    exitCode,
    warnings: warnings.length > 0 ? warnings : undefined,
    logPath,
    failureExcerpt,
    verboseDetail: verbose
      ? `${targets.length} target(s), ${tasks.length - cachedCount} ran, ${cachedCount} cached, ${cpus} cpus → concurrency=${concurrency}`
      : undefined,
  };
};
