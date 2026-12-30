/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  CLASSIFICATION_SHIPPED_AT,
  computeRuntimeWindows,
  parseRuntimeRows,
  RUNTIME_QUERY,
  runtimeQueryParams,
} from './runtime_query';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('computeRuntimeWindows', () => {
  it('starts the baseline when the classes started while the baseline is shorter than asked', () => {
    // two days after the classes shipped
    const now = new Date(CLASSIFICATION_SHIPPED_AT.getTime() + 9 * DAY_MS);
    const { baselineStart, recentStart, windows } = computeRuntimeWindows({ now });

    expect(recentStart).toEqual(new Date(now.getTime() - 7 * DAY_MS));
    expect(baselineStart).toEqual(CLASSIFICATION_SHIPPED_AT);
    expect(windows).toEqual({ recentDays: 7, baselineDays: 2, baselineUsable: false });
  });

  it('has an empty baseline in the week the classes shipped', () => {
    const now = new Date(CLASSIFICATION_SHIPPED_AT.getTime() + 3 * DAY_MS);
    const { baselineStart, recentStart, windows } = computeRuntimeWindows({ now });

    expect(baselineStart).toEqual(recentStart);
    expect(windows).toMatchObject({ baselineDays: 0, baselineUsable: false });
  });

  it('makes the baseline usable from a week of classes, and caps it at the days asked for', () => {
    const week = computeRuntimeWindows({
      now: new Date(CLASSIFICATION_SHIPPED_AT.getTime() + 14 * DAY_MS),
    });
    expect(week.windows).toEqual({ recentDays: 7, baselineDays: 7, baselineUsable: true });

    const later = computeRuntimeWindows({
      now: new Date(CLASSIFICATION_SHIPPED_AT.getTime() + 90 * DAY_MS),
    });
    expect(later.windows.baselineDays).toBe(28);
  });
});

describe('the runtime query', () => {
  it('reads the metrics of spec connectors, casts the counter and leaves rate limits out', () => {
    expect(RUNTIME_QUERY).toContain('FROM serverless-metrics-*:metrics-*.otel-*');
    expect(RUNTIME_QUERY).toContain('scope.name == "kibana.actions"');
    expect(RUNTIME_QUERY).toContain('attributes.connector.spec_based == true');
    expect(RUNTIME_QUERY).toContain('TO_LONG(metrics.kibana.actions.connector.execute.count)');
    expect(RUNTIME_QUERY).toContain('status != "429"');
  });

  it('takes every parameter it uses, and nothing else', () => {
    const used = new Set([...RUNTIME_QUERY.matchAll(/\?(\w+)/g)].map(([, name]) => name));
    const params = runtimeQueryParams({
      recentStart: new Date('2027-01-10T00:00:00Z'),
      baselineStart: new Date('2026-12-17T09:00:00Z'),
    });
    expect([...used].sort()).toEqual(params.flatMap(Object.keys).sort());
    expect(params).toEqual([
      { recent_start: '2027-01-10T00:00:00.000Z' },
      { baseline_start: '2026-12-17T09:00:00.000Z' },
    ]);
  });

  it('counts a handler failure only when the handler crashed, not when it threw on purpose', () => {
    const handlerLines = RUNTIME_QUERY.split('\n').filter((line) => line.includes('handler_'));

    expect(handlerLines).toHaveLength(2);
    for (const line of handlerLines) {
      expect(line).toContain('error_name IN ("TypeError", "SyntaxError", "ReferenceError")');
    }
  });

  it('never reaches for a deployment identifier in its output', () => {
    expect(RUNTIME_QUERY).toContain('COUNT_DISTINCT(deployment)');
    expect(RUNTIME_QUERY).not.toMatch(/BY[^|]*deployment/);
  });
});

describe('parseRuntimeRows', () => {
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

  it('reads rows by column name, with null aggregates as zero', () => {
    const rows = parseRuntimeRows({
      columns,
      values: [[1200, null, 4, 2, null, 0, null, '.example', 'search']],
    });
    expect(rows).toEqual([
      {
        connector: '.example',
        subAction: 'search',
        executions: 1200,
        baselineExecutions: 0,
        handler: { failures: 4, deployments: 2 },
        vendor4xx: { failures: 0, deployments: 0, baselineFailures: 0 },
      },
    ]);
  });

  it('skips a row that names no connector', () => {
    expect(parseRuntimeRows({ columns, values: [[10, 0, 0, 0, 0, 0, 0, null, 'search']] })).toEqual(
      []
    );
  });
});
