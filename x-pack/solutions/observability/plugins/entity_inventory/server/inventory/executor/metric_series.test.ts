/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { OutputColumn, QueryPlan } from '../generator';
import type { InventoryRow } from '../../../common';
import { mergeMetricSeries } from './metric_series';
import type { PlanResult } from './types';

const columns: OutputColumn[] = [
  { name: 'entity.id', kind: 'id' },
  { name: 'host.name', kind: 'identity' },
  { name: 'cpu', kind: 'metric', fieldByPlan: { 0: 'system.cpu.pct', 1: 'host.cpu.pct' } },
  { name: 'memory', kind: 'metric', fieldByPlan: { 0: 'system.mem.pct', 1: 'host.mem.pct' } },
];

const plan = (index: number): QueryPlan => ({
  index,
  sourceIndex: index,
  indexPattern: `pattern-${index}`,
  engine: 'TS',
  attributes: [],
  metrics: [],
});

const result = (index: number, rows: InventoryRow[]): PlanResult => ({
  plan: plan(index),
  columns: [],
  rows,
});

const T0 = '2026-12-03T08:00:00.000Z';
const T1 = '2026-12-03T08:01:00.000Z';
const T2 = '2026-12-03T08:02:00.000Z';

describe('mergeMetricSeries', () => {
  it('returns the series of an entity present in one plan, points ascending by bucket', () => {
    const { metrics, droppedRows } = mergeMetricSeries(
      [
        result(0, [
          { 'entity.id': 'a', 'host.name': 'h', cpu: 0.2, memory: 0.5, bucket: T1 },
          { 'entity.id': 'a', 'host.name': 'h', cpu: 0.1, memory: 0.4, bucket: T0 },
        ]),
      ],
      columns
    );
    expect(metrics).toEqual([
      {
        entityId: 'a',
        metric: 'cpu',
        series: [
          { x: T0, y: 0.1 },
          { x: T1, y: 0.2 },
        ],
      },
      {
        entityId: 'a',
        metric: 'memory',
        series: [
          { x: T0, y: 0.4 },
          { x: T1, y: 0.5 },
        ],
      },
    ]);
    expect(droppedRows).toBe(0);
  });

  it('takes the whole series from the first plan, even where a later plan has other buckets', () => {
    const { metrics } = mergeMetricSeries(
      [
        result(0, [{ 'entity.id': 'a', cpu: 1, bucket: T1 }]),
        result(1, [
          { 'entity.id': 'a', cpu: 10, bucket: T0 },
          { 'entity.id': 'a', cpu: 11, bucket: T1 },
          { 'entity.id': 'a', cpu: 12, bucket: T2 },
        ]),
      ],
      columns
    );
    expect(metrics).toEqual([{ entityId: 'a', metric: 'cpu', series: [{ x: T1, y: 1 }] }]);
  });

  it('takes the series from the second plan when the first has only nulls for the metric', () => {
    const { metrics } = mergeMetricSeries(
      [
        result(0, [
          { 'entity.id': 'a', cpu: null, bucket: T0 },
          { 'entity.id': 'a', cpu: null, bucket: T1 },
        ]),
        result(1, [
          { 'entity.id': 'a', cpu: 5, bucket: T0 },
          { 'entity.id': 'a', cpu: 6, bucket: T1 },
        ]),
      ],
      columns
    );
    expect(metrics).toEqual([
      {
        entityId: 'a',
        metric: 'cpu',
        series: [
          { x: T0, y: 5 },
          { x: T1, y: 6 },
        ],
      },
    ]);
  });

  it('takes two metrics of one entity from different plans', () => {
    const { metrics } = mergeMetricSeries(
      [
        result(0, [{ 'entity.id': 'a', cpu: 1, memory: null, bucket: T0 }]),
        result(1, [{ 'entity.id': 'a', cpu: 2, memory: 3, bucket: T0 }]),
      ],
      columns
    );
    expect(metrics).toEqual([
      { entityId: 'a', metric: 'cpu', series: [{ x: T0, y: 1 }] },
      { entityId: 'a', metric: 'memory', series: [{ x: T0, y: 3 }] },
    ]);
  });

  it('gives no point for a null bucket value and no entry for an entity without values', () => {
    const { metrics } = mergeMetricSeries(
      [
        result(0, [
          { 'entity.id': 'a', cpu: 1, bucket: T0 },
          { 'entity.id': 'a', cpu: null, bucket: T1 },
          { 'entity.id': 'a', cpu: 2, bucket: T2 },
          { 'entity.id': 'b', cpu: null, memory: null, bucket: T0 },
        ]),
      ],
      columns
    );
    expect(metrics).toEqual([
      {
        entityId: 'a',
        metric: 'cpu',
        series: [
          { x: T0, y: 1 },
          { x: T2, y: 2 },
        ],
      },
    ]);
  });

  it('drops and counts rows without a string entity.id or bucket', () => {
    const { metrics, droppedRows } = mergeMetricSeries(
      [
        result(0, [
          { 'entity.id': null, cpu: 1, bucket: T0 },
          { cpu: 1, bucket: T0 },
          { 'entity.id': 'a', cpu: 1 },
          { 'entity.id': 'a', cpu: 2, bucket: T1 },
        ]),
      ],
      columns
    );
    expect(metrics).toEqual([{ entityId: 'a', metric: 'cpu', series: [{ x: T1, y: 2 }] }]);
    expect(droppedRows).toBe(3);
  });

  it('merges in plan order when the results arrive out of order', () => {
    const { metrics } = mergeMetricSeries(
      [
        result(1, [
          { 'entity.id': 'b', cpu: 20, bucket: T0 },
          { 'entity.id': 'a', cpu: 10, bucket: T0 },
        ]),
        result(0, [{ 'entity.id': 'a', cpu: 1, bucket: T0 }]),
      ],
      columns
    );
    expect(metrics).toEqual([
      { entityId: 'a', metric: 'cpu', series: [{ x: T0, y: 1 }] },
      { entityId: 'b', metric: 'cpu', series: [{ x: T0, y: 20 }] },
    ]);
  });

  it('merges metric columns named like Object.prototype members as plain values', () => {
    const prototypeColumns: OutputColumn[] = [
      { name: 'entity.id', kind: 'id' },
      { name: 'constructor', kind: 'metric', fieldByPlan: { 0: 'c' } },
      { name: '__proto__', kind: 'metric', fieldByPlan: { 0: 'p' } },
    ];
    const { metrics } = mergeMetricSeries(
      [
        result(0, [
          Object.fromEntries([
            ['entity.id', 'a'],
            ['constructor', 1],
            ['__proto__', 2],
            ['bucket', T0],
          ]),
        ]),
      ],
      prototypeColumns
    );
    expect(metrics).toEqual([
      { entityId: 'a', metric: 'constructor', series: [{ x: T0, y: 1 }] },
      { entityId: 'a', metric: '__proto__', series: [{ x: T0, y: 2 }] },
    ]);
  });
});
