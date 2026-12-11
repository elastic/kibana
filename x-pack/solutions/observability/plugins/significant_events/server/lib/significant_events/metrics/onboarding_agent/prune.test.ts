/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { collapseRatePairs, inactiveReason, mergeStreamsBySchema, toDataStreamName } from './prune';

describe('inactiveReason', () => {
  it.each([
    [{ count: 0, min: null, max: null }, 'no_data'],
    [{ count: 10, min: 0, max: 0 }, 'always_zero'],
    [{ count: 10, min: 3, max: 3 }, 'constant'],
    [{ count: 10, min: 1, max: 4 }, undefined],
    // Pre-aggregated fields can report a count without min and max: keep them.
    [{ count: 10, min: null, max: null }, undefined],
  ])('classifies %j as %s', (activity, expected) => {
    expect(inactiveReason(activity)).toBe(expected);
  });
});

describe('collapseRatePairs', () => {
  it('keeps the base metric and records its rate twin', () => {
    expect(collapseRatePairs(['net.in.bytes', 'net.in.bytes.rate', 'cpu.pct'])).toEqual({
      kept: ['net.in.bytes', 'cpu.pct'],
      collapsed: [{ field: 'net.in.bytes', rate_field: 'net.in.bytes.rate' }],
    });
  });
});

describe('mergeStreamsBySchema', () => {
  it('merges streams with the same metric fields and lists what differs', () => {
    const fields = new Set(['latency', 'requests']);
    const { families, single } = mergeStreamsBySchema(
      new Map([
        ['r:metrics-app.allocator-default', fields],
        ['r:metrics-app.agent-default', fields],
        ['r:metrics-app.billing-default', new Set(['latency', 'requests'])],
        ['r:metrics-host-default', new Set(['cpu'])],
      ])
    );
    expect(families).toEqual([
      {
        pattern: 'r:metrics-app.*-default',
        streams: 3,
        metric_fields: 2,
        metric_families: [
          { family: 'latency', metrics: 1 },
          { family: 'requests', metrics: 1 },
        ],
        entity_values: ['agent', 'allocator', 'billing'],
      },
    ]);
    expect(single).toEqual(['r:metrics-host-default']);
  });
});

describe('toDataStreamName', () => {
  it('strips the backing index prefix and suffix and keeps the cluster', () => {
    expect(toDataStreamName('remote:.ds-metrics-a.b-default-2026.11.30-000123')).toBe(
      'remote:metrics-a.b-default'
    );
  });
});
