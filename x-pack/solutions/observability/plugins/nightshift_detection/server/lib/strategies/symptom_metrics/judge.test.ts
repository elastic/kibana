/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MetricDefinition } from '@kbn/significant-events-schema';
import type { Point } from './judge';
import { findSourceSilence, judgeSeries } from './judge';
import { binomialUpperTail, poissonLowerTail } from './stats';

const MINUTE = 60_000;
const T0 = Date.parse('2026-04-20T12:00:00Z');
const WINDOW = { from: T0 + 60 * MINUTE, to: T0 + 65 * MINUTE };

const base = {
  schema_version: 1,
  origin: 'catalog',
  catalog_version: '2026.12.0',
  entity: { type: 'service', name_field: 'service.name' },
  native_entity: null,
  details_fields: [],
  data_stream: null,
  mapping_type: 'double',
  counter_kind: 'cumulative',
  counter_kind_basis: 'mapping',
  temporality: null,
  unit_source: 'catalog',
  scale: 1,
  bounded: false,
  series_split: [],
  series_key: [],
  ratio_denominator_field: null,
  filters: null,
  agent: null,
  checks: {},
  preview_record: null,
  produced_by: { code_version: 'test', at: '2026-12-03T00:00:00Z' },
} as const;

const def = (overrides: Partial<MetricDefinition>): MetricDefinition =>
  ({
    ...base,
    catalog_signal: 'x',
    signal: 'x',
    symptom_class: 'saturation',
    direction: 'higher_is_worse',
    field: 'metrics.x',
    metric_type: 'gauge',
    unit: 'other',
    unit_class: 'other',
    read: { query_mode: 'TS', recipe: 'gauge', gauge_agg: 'avg' },
    combine_series: 'max',
    zero_fill: false,
    ratio_of: null,
    ...overrides,
  }) as MetricDefinition;

/** 65 minutes from T0: the normal hour, then the 5-minute window, values per minute by function. */
const series = (valueAt: (i: number) => number | null): Point[] =>
  Array.from({ length: 65 }, (_, i) => ({ minute: T0 + i * MINUTE, value: valueAt(i) }));

const statuses = (judgements: Array<{ status: string }>) => judgements.map(({ status }) => status);

const errorsDef = def({
  symptom_class: 'errors',
  unit: 'count_per_s',
  unit_class: 'count',
  read: { query_mode: 'TS', recipe: 'rate' },
  combine_series: 'sum',
  zero_fill: true,
  ratio_of: 'requests',
  filters: { field: 'status', eq: 'ERROR' },
});
const perSecond = (perMinute: number) => perMinute / 60;

describe('stats', () => {
  it('computes binomial and Poisson tails', () => {
    expect(binomialUpperTail(0, 10, 0.1)).toBe(1);
    expect(binomialUpperTail(10, 10, 0.5)).toBeCloseTo(1 / 1024, 6);
    expect(poissonLowerTail(0, 2)).toBeCloseTo(Math.exp(-2), 6);
  });
});

describe('error ratio (mirrors #2099)', () => {
  const requests = series(() => perSecond(1000));

  it('stays recovered for steady errors', () => {
    const out = judgeSeries({
      definition: errorsDef,
      points: series(() => perSecond(10)),
      pair: requests,
      window: WINDOW,
    });
    expect(statuses(out)).toEqual(Array(5).fill('recovered'));
  });

  it('breaches a burst held in 2 of 3 minutes, and holds back a single-minute blip', () => {
    const burst = judgeSeries({
      definition: errorsDef,
      points: series((i) => perSecond(i >= 61 ? 200 : 10)),
      pair: requests,
      window: WINDOW,
    });
    expect(statuses(burst)).toEqual(['recovered', 'recovered', 'breached', 'breached', 'breached']);
    expect(burst[2].details).toMatchObject({ errors: 200, requests: 1000, fired_window: '1m' });
    // Passes the one-minute test (4 % against 1 %) but not the pool (80 of 5,000 is only 0.6 points up).
    const blip = judgeSeries({
      definition: errorsDef,
      points: series((i) => perSecond(i === 62 ? 40 : 10)),
      pair: requests,
      window: WINDOW,
    });
    expect(statuses(blip)).not.toContain('breached');
  });

  it('catches a low-traffic fault only through the five-minute pool', () => {
    const quiet = series(() => perSecond(20));
    const out = judgeSeries({
      definition: errorsDef,
      points: series((i) => perSecond(i >= 60 ? 2 : 0)),
      pair: quiet,
      window: WINDOW,
    });
    expect(
      out.some(({ status, details }) => status === 'breached' && details.fired_window === '5m')
    ).toBe(true);
  });

  it('uses the floor for a service that never errors and reads a missing error row as zero', () => {
    const out = judgeSeries({
      definition: errorsDef,
      points: series(() => null),
      pair: requests,
      window: WINDOW,
    });
    expect(out[0]).toMatchObject({
      status: 'recovered',
      value: 0,
      details: { normal_rate: 0.001 },
    });
  });

  it('writes no_data without a value when the request row is missing', () => {
    const out = judgeSeries({
      definition: errorsDef,
      points: series(() => 0),
      pair: series((i) => (i >= 60 ? null : 10)),
      window: WINDOW,
    });
    expect(out[0]).toEqual(expect.objectContaining({ status: 'no_data' }));
    expect(out[0].value).toBeUndefined();
  });
});

describe('latency (mirrors #2100)', () => {
  const latency = def({
    symptom_class: 'latency',
    unit: 'ms',
    unit_class: 'latency',
    metric_type: 'histogram',
    read: { query_mode: 'TS', recipe: 'percentile', percentile: 95 },
  });

  it('breaches above twice the hourly median at high traffic, held 2 of 3', () => {
    const out = judgeSeries({
      definition: latency,
      points: series((i) => (i >= 60 ? 300 : 100)),
      pair: series(() => perSecond(600)),
      window: WINDOW,
    });
    expect(statuses(out)).toEqual(['recovered', 'breached', 'breached', 'breached', 'breached']);
  });

  it('does not judge with fewer than 100 samples', () => {
    const out = judgeSeries({
      definition: latency,
      points: series(() => 300),
      pair: series(() => perSecond(50)),
      window: WINDOW,
    });
    expect(statuses(out)).toEqual(Array(5).fill('no_data'));
  });
});

describe('silence (mirrors #2101)', () => {
  const traffic = def({
    symptom_class: 'traffic',
    direction: 'both',
    unit: 'count_per_s',
    unit_class: 'count',
    metric_type: 'counter',
    read: { query_mode: 'TS', recipe: 'rate' },
    combine_series: 'sum',
  });

  it('breaches a steady service going quiet and recovers when it comes back', () => {
    const out = judgeSeries({
      definition: traffic,
      points: series((i) => (i >= 60 && i < 63 ? 0 : perSecond(600))),
      window: WINDOW,
    });
    expect(statuses(out)).toEqual(['breached', 'breached', 'breached', 'recovered', 'recovered']);
  });

  it('reads one missing minute as no data, and three in a row as silence', () => {
    const steady = (i: number) => perSecond(600);
    const oneGap = judgeSeries({
      definition: traffic,
      points: series((i) => (i === 61 ? null : steady(i))),
      window: WINDOW,
    });
    expect(statuses(oneGap)).toEqual([
      'recovered',
      'no_data',
      'recovered',
      'recovered',
      'recovered',
    ]);
    const stopped = judgeSeries({
      definition: traffic,
      points: series((i) => (i >= 60 ? null : steady(i))),
      window: WINDOW,
    });
    expect(statuses(stopped).slice(2)).toEqual(['breached', 'breached', 'breached']);
  });

  it('does not judge a service without a steady history', () => {
    const out = judgeSeries({
      definition: traffic,
      points: series((i) => (i % 3 === 0 ? perSecond(600) : null)),
      window: WINDOW,
    });
    expect(statuses(out)).not.toContain('breached');
  });

  it('finds source silence when half or more services go quiet', () => {
    const quiet = judgeSeries({
      definition: traffic,
      points: series((i) => (i >= 60 ? 0 : perSecond(600))),
      window: WINDOW,
    });
    const busy = judgeSeries({
      definition: traffic,
      points: series(() => perSecond(600)),
      window: WINDOW,
    });
    const minutes = findSourceSilence([
      { entity: 'a', judgements: quiet },
      { entity: 'b', judgements: quiet },
      { entity: 'c', judgements: busy },
    ]);
    expect(minutes.has(WINDOW.from)).toBe(true);
  });
});

describe('band (strategy own check)', () => {
  const noisy = (i: number) => 0.5 + (i % 5) * 0.01;

  it('breaches a held rise on a ratio and ignores a rise under the floor', () => {
    const cpu = def({ unit: 'ratio', unit_class: 'ratio', bounded: true });
    const rise = judgeSeries({
      definition: cpu,
      points: series((i) => (i >= 61 ? 0.95 : noisy(i))),
      window: WINDOW,
    });
    expect(statuses(rise)).toContain('breached');
    const small = judgeSeries({
      definition: cpu,
      points: series((i) => (i >= 61 ? 0.555 : noisy(i))),
      window: WINDOW,
    });
    expect(statuses(small)).not.toContain('breached');
  });

  it('honours lower_is_worse and both', () => {
    const space = def({ direction: 'lower_is_worse', unit: 'ratio', unit_class: 'ratio' });
    expect(
      statuses(
        judgeSeries({
          definition: space,
          points: series((i) => (i >= 61 ? 0.05 : noisy(i))),
          window: WINDOW,
        })
      )
    ).toContain('breached');
    expect(
      statuses(
        judgeSeries({
          definition: space,
          points: series((i) => (i >= 61 ? 0.95 : noisy(i))),
          window: WINDOW,
        })
      )
    ).not.toContain('breached');
  });

  it('writes no_data for a missing row and recovered without enough history', () => {
    const gauge = def({});
    const missing = judgeSeries({
      definition: gauge,
      points: series((i) => (i >= 60 ? null : 1)),
      window: WINDOW,
    });
    expect(missing[0].status).toBe('no_data');
    const young = judgeSeries({
      definition: gauge,
      points: series((i) => (i >= 50 ? 10 : null)),
      window: WINDOW,
    });
    expect(young[0]).toMatchObject({
      status: 'recovered',
      details: { reason: 'not enough history' },
    });
  });
});
