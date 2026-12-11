/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InventoryField } from './field_inventory';
import { buildSpecPipeline, usesMaxMinOnCounter } from './proposal_query';

const field = (name: string, metricType?: string): InventoryField => ({
  name,
  mapping_types: ['double'],
  metric_type: metricType,
  dimension: false,
  numeric: true,
});

describe('buildSpecPipeline', () => {
  it('reads a cumulative counter per series as time series', () => {
    const { pipeline, timeSeries } = buildSpecPipeline({
      numerator: { field: field('requests', 'counter'), temporality: 'cumulative' },
      intent: 'rate',
      direction: 'higher_is_worse',
      entityFields: ['service'],
      windowMinutes: 5,
    });
    expect(timeSeries).toBe(true);
    expect(pipeline).toContain('STATS v = SUM(RATE(`requests`)) BY `service`');
  });

  it('sums a delta counter and divides by the window for a rate', () => {
    const { pipeline, timeSeries } = buildSpecPipeline({
      numerator: { field: field('requests', 'counter'), temporality: 'delta' },
      intent: 'rate',
      direction: 'higher_is_worse',
      entityFields: ['service'],
      across: ['instance'],
      windowMinutes: 5,
    });
    expect(timeSeries).toBe(false);
    expect(pipeline).toContain('STATS v = SUM(TO_DOUBLE(`requests`)) BY `service`, `instance`');
    expect(pipeline).toContain('STATS v = SUM(v) BY `service`');
    expect(pipeline).toContain('EVAL value = v / 300');
  });

  it('refuses a counter whose temporality is unknown and a rate of a gauge', () => {
    const build = (numerator: Parameters<typeof buildSpecPipeline>[0]['numerator']) =>
      buildSpecPipeline({
        numerator,
        intent: 'rate',
        direction: 'higher_is_worse',
        entityFields: [],
        windowMinutes: 5,
      });
    expect(() => build({ field: field('requests', 'counter'), temporality: 'unknown' })).toThrow(
      /temporality could not be detected/
    );
    expect(() => build({ field: field('memory', 'gauge') })).toThrow(/has no rate/);
  });
});

describe('usesMaxMinOnCounter', () => {
  it('flags MAX minus MIN over a counter, converted or not', () => {
    expect(
      usesMaxMinOnCounter('EVAL v = TO_DOUBLE(requests) | STATS value = MAX(v) - MIN(v) BY host', [
        'requests',
      ])
    ).toBe('requests');
    expect(
      usesMaxMinOnCounter(
        'STATS hi = MAX(TO_DOUBLE(`requests`)), lo = MIN(TO_DOUBLE(`requests`))',
        ['requests']
      )
    ).toBe('requests');
    expect(usesMaxMinOnCounter('STATS value = MAX(memory) BY host', ['requests'])).toBeUndefined();
  });
});
