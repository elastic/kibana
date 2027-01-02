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
    const { timeseries, droppedRows } = mergeMetricSeries(
      [
        result(0, [
          { 'entity.id': 'a', 'host.name': 'h', cpu: 0.2, memory: 0.5, tbucket: T1 },
          { 'entity.id': 'a', 'host.name': 'h', cpu: 0.1, memory: 0.4, tbucket: T0 },
        ]),
      ],
      columns
    );
    expect(timeseries).toEqual({
      a: {
        cpu: [
          { x: T0, y: 0.1 },
          { x: T1, y: 0.2 },
        ],
        memory: [
          { x: T0, y: 0.4 },
          { x: T1, y: 0.5 },
        ],
      },
    });
    expect(droppedRows).toBe(0);
  });

  it('takes the whole series from the first plan, even where a later plan has other buckets', () => {
    const { timeseries } = mergeMetricSeries(
      [
        result(0, [{ 'entity.id': 'a', cpu: 1, tbucket: T1 }]),
        result(1, [
          { 'entity.id': 'a', cpu: 10, tbucket: T0 },
          { 'entity.id': 'a', cpu: 11, tbucket: T1 },
          { 'entity.id': 'a', cpu: 12, tbucket: T2 },
        ]),
      ],
      columns
    );
    expect(timeseries).toEqual({ a: { cpu: [{ x: T1, y: 1 }] } });
  });

  it('takes the series from the second plan when the first has only nulls for the metric', () => {
    const { timeseries } = mergeMetricSeries(
      [
        result(0, [
          { 'entity.id': 'a', cpu: null, tbucket: T0 },
          { 'entity.id': 'a', cpu: null, tbucket: T1 },
        ]),
        result(1, [
          { 'entity.id': 'a', cpu: 5, tbucket: T0 },
          { 'entity.id': 'a', cpu: 6, tbucket: T1 },
        ]),
      ],
      columns
    );
    expect(timeseries).toEqual({
      a: {
        cpu: [
          { x: T0, y: 5 },
          { x: T1, y: 6 },
        ],
      },
    });
  });

  it('takes two metrics of one entity from different plans', () => {
    const { timeseries } = mergeMetricSeries(
      [
        result(0, [{ 'entity.id': 'a', cpu: 1, memory: null, tbucket: T0 }]),
        result(1, [{ 'entity.id': 'a', cpu: 2, memory: 3, tbucket: T0 }]),
      ],
      columns
    );
    expect(timeseries).toEqual({ a: { cpu: [{ x: T0, y: 1 }], memory: [{ x: T0, y: 3 }] } });
  });

  it('gives no point for a null bucket value and no key for an entity without values', () => {
    const { timeseries } = mergeMetricSeries(
      [
        result(0, [
          { 'entity.id': 'a', cpu: 1, tbucket: T0 },
          { 'entity.id': 'a', cpu: null, tbucket: T1 },
          { 'entity.id': 'a', cpu: 2, tbucket: T2 },
          { 'entity.id': 'b', cpu: null, memory: null, tbucket: T0 },
        ]),
      ],
      columns
    );
    expect(timeseries).toEqual({
      a: {
        cpu: [
          { x: T0, y: 1 },
          { x: T2, y: 2 },
        ],
      },
    });
    expect(Object.keys(timeseries)).toEqual(['a']);
    expect(Object.keys(timeseries.a)).toEqual(['cpu']);
  });

  it('returns the series of a metric named bucket next to the bucket start', () => {
    const bucketColumns: OutputColumn[] = [
      { name: 'entity.id', kind: 'id' },
      { name: 'bucket', kind: 'metric', fieldByPlan: { 0: 'queue.bucket' } },
    ];
    const { timeseries, droppedRows } = mergeMetricSeries(
      [result(0, [{ 'entity.id': 'a', bucket: 7, tbucket: T0 }])],
      bucketColumns
    );
    expect(timeseries).toEqual({ a: { bucket: [{ x: T0, y: 7 }] } });
    expect(droppedRows).toBe(0);
  });

  it('drops and counts rows without a string entity.id or bucket', () => {
    const { timeseries, droppedRows } = mergeMetricSeries(
      [
        result(0, [
          { 'entity.id': null, cpu: 1, tbucket: T0 },
          { cpu: 1, tbucket: T0 },
          { 'entity.id': 'a', cpu: 1 },
          { 'entity.id': 'a', cpu: 2, tbucket: T1 },
        ]),
      ],
      columns
    );
    expect(timeseries).toEqual({ a: { cpu: [{ x: T1, y: 2 }] } });
    expect(droppedRows).toBe(3);
  });

  it('merges in plan order when the results arrive out of order, entities in first-appearance order', () => {
    const { timeseries } = mergeMetricSeries(
      [
        result(1, [
          { 'entity.id': 'b', cpu: 20, tbucket: T0 },
          { 'entity.id': 'a', cpu: 10, tbucket: T0 },
        ]),
        result(0, [{ 'entity.id': 'a', cpu: 1, tbucket: T0 }]),
      ],
      columns
    );
    expect(timeseries).toEqual({ a: { cpu: [{ x: T0, y: 1 }] }, b: { cpu: [{ x: T0, y: 20 }] } });
    expect(Object.keys(timeseries)).toEqual(['a', 'b']);
  });

  it('keeps metric columns named like Object.prototype members as own keys', () => {
    const prototypeColumns: OutputColumn[] = [
      { name: 'entity.id', kind: 'id' },
      { name: 'constructor', kind: 'metric', fieldByPlan: { 0: 'c' } },
      { name: '__proto__', kind: 'metric', fieldByPlan: { 0: 'p' } },
    ];
    const { timeseries } = mergeMetricSeries(
      [
        result(0, [
          Object.fromEntries([
            ['entity.id', 'a'],
            ['constructor', 1],
            ['__proto__', 2],
            ['tbucket', T0],
          ]),
        ]),
      ],
      prototypeColumns
    );
    const seriesByMetric = timeseries.a;
    expect(Object.keys(seriesByMetric)).toEqual(['constructor', '__proto__']);
    expect(Object.hasOwn(seriesByMetric, 'constructor')).toBe(true);
    expect(Object.hasOwn(seriesByMetric, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(seriesByMetric)).toBe(Object.prototype);
    expect(Object.getOwnPropertyDescriptor(seriesByMetric, 'constructor')?.value).toEqual([
      { x: T0, y: 1 },
    ]);
    expect(Object.getOwnPropertyDescriptor(seriesByMetric, '__proto__')?.value).toEqual([
      { x: T0, y: 2 },
    ]);
  });

  it('keeps an entity id named __proto__ as an own key', () => {
    const { timeseries } = mergeMetricSeries(
      [result(0, [{ 'entity.id': '__proto__', cpu: 1, tbucket: T0 }])],
      columns
    );
    expect(Object.keys(timeseries)).toEqual(['__proto__']);
    expect(Object.hasOwn(timeseries, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(timeseries)).toBe(Object.prototype);
    expect(Object.getOwnPropertyDescriptor(timeseries, '__proto__')?.value).toEqual({
      cpu: [{ x: T0, y: 1 }],
    });
  });
});
