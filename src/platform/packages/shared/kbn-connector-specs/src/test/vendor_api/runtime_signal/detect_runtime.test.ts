/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RunEsql } from './overview_cluster';
import { detectRuntime } from './detect_runtime';
import { runtimeOutcomeOf } from './runtime_report';

const NOW = new Date('2027-02-01T12:00:00Z');
const log = { info: jest.fn(), warning: jest.fn() };

const columns = [
  'executions',
  'baseline_executions',
  'handler_failures',
  'handler_deployments',
  'vendor_4xx_failures',
  'vendor_4xx_deployments',
  'vendor_4xx_baseline_failures',
  'connector',
  'sub_action',
].map((name) => ({ name }));

describe('detectRuntime', () => {
  beforeEach(() => jest.clearAllMocks());

  it('judges every connector the metrics have executions for', async () => {
    const runEsql: RunEsql = jest.fn(async () => ({
      columns,
      values: [
        [1000, 4000, 40, 5, 0, 0, 0, '.broken', 'search'],
        [1000, 4000, 0, 0, 0, 0, 0, '.fine', 'search'],
      ],
    }));
    const report = await detectRuntime({ runEsql, now: () => NOW, log });

    expect(report.status).toBe('ok');
    expect(report.generatedAt).toBe('2027-02-01T12:00:00.000Z');
    expect(runtimeOutcomeOf(report, '.broken')).toBe('finding');
    expect(runtimeOutcomeOf(report, '.fine')).toBe('healthy');
    expect(runtimeOutcomeOf(report, '.not_in_the_metrics')).toBe('unknown');
    expect(runEsql).toHaveBeenCalledWith(
      expect.stringContaining('FROM serverless-metrics-*'),
      expect.arrayContaining([{ recent_start: '2027-01-25T12:00:00.000Z' }])
    );
  });

  it('is unavailable, saying nothing about any connector, when the query fails', async () => {
    const runEsql: RunEsql = jest.fn(async () => {
      throw new Error('The metrics query failed with 503');
    });
    const report = await detectRuntime({ runEsql, now: () => NOW, log });

    expect(report).toMatchObject({
      status: 'unavailable',
      error: 'The metrics query failed with 503',
      connectors: [],
    });
    expect(runtimeOutcomeOf(report, '.broken')).toBe('unknown');
    expect(log.warning).toHaveBeenCalledWith(expect.stringContaining('503'));
  });

  it('is unavailable when the query returns no executions', async () => {
    const runEsql: RunEsql = jest.fn(async () => ({ columns, values: [] }));
    const report = await detectRuntime({ runEsql, now: () => NOW, log });

    expect(report.status).toBe('unavailable');
    expect(report.error).toContain('no connector executions');
  });
});
