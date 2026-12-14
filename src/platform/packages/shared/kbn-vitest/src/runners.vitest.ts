/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describe, expect, it } from 'vitest';

import { getCheckpointKey } from './buildkite_checkpoint';
import { createImportReport, findImportChains } from './import_report/import_report';
import { escapeCdata, XmlElement } from './reporters';
import { BoundedOutputTracker, createVitestBatches, evaluateBatchOutcome } from './run_all';
import { parseMoonVitestOutput } from './run_vitest_via_moon';
import {
  annotateConfigWithShard,
  expandShardedConfigs,
  parseShardAnnotation,
} from './shard_config';

describe('@kbn/vitest runners and helpers', () => {
  it('builds deterministic vitest_ckpt_* checkpoint keys', () => {
    const key = getCheckpointKey('src/platform/packages/shared/kbn-vitest/vitest.config.ts');
    expect(key).toMatch(/^vitest_ckpt_.*_[a-f0-9]{12}$/);
  });

  it('parses, annotates, and expands shard config annotations', () => {
    const annotated = annotateConfigWithShard('a/vitest.config.ts', '1/3');
    expect(annotated).toBe('a/vitest.config.ts||shard=1/3');
    expect(parseShardAnnotation(annotated)).toEqual({
      config: 'a/vitest.config.ts',
      shard: '1/3',
    });
    expect(
      expandShardedConfigs(['a/vitest.config.ts', 'b/vitest.config.ts'], {
        'a/vitest.config.ts': 2,
      })
    ).toEqual([
      'a/vitest.config.ts||shard=1/2',
      'a/vitest.config.ts||shard=2/2',
      'b/vitest.config.ts',
    ]);
  });

  it('bounds retained tail output and flags overflow past maxTotalBytes', () => {
    const tracker = new BoundedOutputTracker(100, 20);
    expect(tracker.append(Buffer.from('a'.repeat(60)))).toBe(false);
    expect(tracker.getTailText()).toHaveLength(20);
    expect(tracker.append(Buffer.from('b'.repeat(50)))).toBe(true);
    expect(tracker.hasOverflowed()).toBe(true);
    expect(tracker.getTotalBytes()).toBe(110);
    expect(tracker.getTailText()).toBe('b'.repeat(20));
  });

  it('strictly fails batch evaluation on overflow, teardown hang, missing sentinel, and failures', () => {
    expect(
      evaluateBatchOutcome({
        childExitCode: 0,
        outputOverflowed: true,
        totalOutputBytes: 600,
        maxOutputBytes: 512,
        timedOut: false,
        teardownHung: false,
        passWithNoTests: false,
        summary: undefined,
      }).passed
    ).toBe(false);

    expect(
      evaluateBatchOutcome({
        childExitCode: 0,
        outputOverflowed: false,
        totalOutputBytes: 100,
        maxOutputBytes: 512,
        timedOut: false,
        teardownHung: false,
        passWithNoTests: false,
        summary: undefined,
      })
    ).toEqual({
      passed: false,
      failureReason: expect.stringMatching(/worker completion check failed/),
    });

    expect(
      evaluateBatchOutcome({
        childExitCode: 0,
        outputOverflowed: false,
        totalOutputBytes: 100,
        maxOutputBytes: 512,
        timedOut: false,
        teardownHung: true,
        passWithNoTests: false,
        summary: undefined,
      })
    ).toEqual({
      passed: false,
      failureReason: expect.stringMatching(/teardown hang watchdog/),
    });

    expect(
      evaluateBatchOutcome({
        childExitCode: 0,
        outputOverflowed: false,
        totalOutputBytes: 100,
        maxOutputBytes: 512,
        timedOut: false,
        teardownHung: false,
        passWithNoTests: false,
        summary: {
          completed: true,
          reason: 'passed',
          expectedModules: 2,
          completedModules: 2,
          passedTests: 5,
          failedTests: 0,
          skippedTests: 0,
          moduleErrors: 0,
          unhandledErrors: 0,
          failedTestDetails: [],
          projectResults: {},
        },
      })
    ).toEqual({ passed: true });
  });

  it('batches unsharded configs while keeping sharded configs solo', () => {
    const batches = createVitestBatches(
      [
        { configAbsPath: '/a', relConfig: 'a', checkpointKey: 'a||shard=1/2', shard: '1/2' },
        { configAbsPath: '/b', relConfig: 'b', checkpointKey: 'b' },
        { configAbsPath: '/c', relConfig: 'c', checkpointKey: 'c' },
        { configAbsPath: '/d', relConfig: 'd', checkpointKey: 'd' },
      ],
      2
    );
    expect(batches).toHaveLength(3);
    expect(batches[0]).toHaveLength(1);
    expect(batches[1]).toHaveLength(2);
    expect(batches[2]).toHaveLength(1);
  });

  it('parses Moon Vitest JSON output lines', () => {
    const sample = [
      `@kbn/vitest:vitest | ${JSON.stringify({
        numTotalTests: 3,
        success: true,
        testResults: [],
      })}`,
      'pass RunTask(@kbn/vitest:vitest) (1.2s)',
    ].join('\n');

    const { tasks, parseFailures } = parseMoonVitestOutput(sample);
    expect(parseFailures).toBe(0);
    expect(tasks).toEqual([
      {
        project: '@kbn/vitest',
        passed: true,
        cached: false,
        testCount: 3,
        failedTests: [],
      },
    ]);
  });

  it('serializes JUnit XML safely and builds import reports', () => {
    const root = new XmlElement('testsuites', { name: 'vitest' });
    root.ele('failure').dat(escapeCdata('\x1b[31mboom\x1b[0m]]>end'));
    expect(root.end()).toContain('boom]]]]><![CDATA[>end');

    const records = [
      {
        testPath: '/repo/a.test.ts',
        modules: [
          ['/repo/src/x.ts', '/repo/a.test.ts'] as [string, string | null],
          ['/repo/node_modules/lodash/index.js', '/repo/src/x.ts'] as [string, string | null],
        ],
      },
    ];
    const getPkg = (file: string) => (file.includes('lodash') ? 'lodash' : 'app');
    const report = createImportReport(records, '/repo', getPkg);
    expect(report.modules).toBe(2);
    const chains = findImportChains(records, 'lodash', '/repo', getPkg);
    expect(chains[0].chain).toEqual(['src/x.ts', 'node_modules/lodash/index.js']);
  });
});
