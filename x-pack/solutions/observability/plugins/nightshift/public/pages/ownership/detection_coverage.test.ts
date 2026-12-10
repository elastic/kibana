/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { NightshiftSource } from '@kbn/nightshift-shared';
import {
  detectionCoverage,
  hasAnyCoverage,
  indexPatternsOf,
  isCovered,
  sourceReadsDataset,
  suggestedSource,
} from './detection_coverage';

const source = (id: string, esql: string, enabled = true): NightshiftSource =>
  ({ id, title: `Source ${id}`, esql, enabled }) as NightshiftSource;

const seen = {
  last_seen: '2026-12-01T00:00:00.000Z',
  signals: [
    {
      type: 'logs',
      last_seen: '2026-12-01T00:00:00.000Z',
      datasets: [{ dataset: 'checkout', last_seen: '2026-12-01T00:00:00.000Z' }],
    },
    {
      type: 'traces',
      last_seen: '2026-12-01T00:00:00.000Z',
      datasets: [{ dataset: 'apm', last_seen: '2026-12-01T00:00:00.000Z' }],
    },
  ],
};

describe('detection coverage', () => {
  it('reads the index patterns after FROM', () => {
    expect(indexPatternsOf('FROM logs-*, traces-apm* | WHERE x')).toEqual([
      'logs-*',
      'traces-apm*',
    ]);
    expect(indexPatternsOf('ROW a = 1')).toEqual([]);
  });

  it('matches a data stream by its pattern, not by running the query', () => {
    expect(sourceReadsDataset(source('a', 'FROM logs-*'), 'logs', 'checkout')).toBe(true);
    expect(sourceReadsDataset(source('a', 'FROM logs-nginx*'), 'logs', 'checkout')).toBe(false);
    expect(sourceReadsDataset(source('a', 'FROM logs-checkout-default'), 'logs', 'checkout')).toBe(
      true
    );
  });

  it('lists the enabled sources per signal and leaves a signal with none uncovered', () => {
    const coverage = detectionCoverage(seen, [
      source('one', 'FROM logs-*'),
      source('off', 'FROM traces-*', false),
    ]);
    expect(coverage.map(({ type, sources }) => [type, sources.map(({ id }) => id)])).toEqual([
      ['logs', ['one']],
      ['traces', []],
    ]);
    expect(hasAnyCoverage(coverage)).toBe(true);
    expect(isCovered(coverage)).toBe(false);
  });

  it('is covered when every signal has a source, and has nothing without telemetry', () => {
    expect(isCovered(detectionCoverage(seen, [source('all', 'FROM logs-*, traces-*')]))).toBe(true);
    expect(detectionCoverage(undefined, [source('all', 'FROM logs-*')])).toEqual([]);
    expect(isCovered([])).toBe(false);
  });
});

describe('suggestedSource', () => {
  const services = [{ name: 'checkout', seen }, { name: 'cart "v2"', seen }, { name: 'quiet' }];

  it('is one logs query over every service of the scope that has logs', () => {
    expect(suggestedSource('Payments', services, [])).toEqual(
      expect.objectContaining({
        title: 'Payments logs',
        esql: 'FROM logs-* | WHERE service.name IN ("checkout", "cart \\"v2\\"")',
      })
    );
  });

  it('is nothing once a source reads the logs, or when no logs were seen', () => {
    expect(suggestedSource('Payments', services, [source('a', 'FROM logs-*')])).toBeUndefined();
    expect(suggestedSource('Payments', [{ name: 'quiet' }], [])).toBeUndefined();
  });
});
