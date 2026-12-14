/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  rollupDocumentId,
  toDurationHistogram,
  toMobileRequestRollups,
} from './mobile_request_rollup_documents';
import type { EsqlRow } from './summary_documents';

const WINDOW = '2026-11-10T10:00:00.000Z';
const TRACE_A = 'a'.repeat(32);
const TRACE_B = 'b'.repeat(32);

const row = (overrides: EsqlRow = {}): EsqlRow => ({
  window_start: WINDOW,
  service: 'shop-ios',
  environment: 'production',
  environment_name: null,
  os_name: 'iOS',
  release: '2.1.0',
  method: 'GET',
  host: 'api.shop.test',
  endpoint: '/orders/{id}',
  connection_type: 'wifi',
  carrier: null,
  ms: 100,
  count: 1,
  with_outcome: 1,
  successes: 1,
  redirects: 0,
  client_errors: 0,
  server_errors: 0,
  network_failures: 0,
  sum_ms: 100,
  timed: 1,
  slowest_ms: null,
  slowest_sample: null,
  slowest_failed_ms: null,
  slowest_failed_sample: null,
  raw_spans: 1,
  ...overrides,
});

describe('rollupDocumentId', () => {
  it('is the same for the same key and window, whatever the counts', () => {
    expect(rollupDocumentId(row())).toBe(rollupDocumentId(row({ ms: 300, count: 9 })));
  });

  it('differs per key column and window', () => {
    const id = rollupDocumentId(row());

    expect(rollupDocumentId(row({ endpoint: '/cart' }))).not.toBe(id);
    expect(rollupDocumentId(row({ carrier: 'Movistar' }))).not.toBe(id);
    expect(rollupDocumentId(row({ window_start: '2026-11-10T10:01:00.000Z' }))).not.toBe(id);
  });

  it('stays short and URL-safe for a long endpoint', () => {
    expect(rollupDocumentId(row({ endpoint: `/${'x'.repeat(2000)}` }))).toMatch(
      /^[A-Za-z0-9_-]{43}$/
    );
  });
});

describe('toMobileRequestRollups', () => {
  it('makes one rollup of a key’s rows, one per millisecond, summing their counters', () => {
    const rollups = toMobileRequestRollups([
      row({
        ms: 300,
        count: 2,
        successes: 1,
        server_errors: 1,
        sum_ms: 600,
        timed: 2,
        raw_spans: 3,
      }),
      row({ ms: 100, count: 3, successes: 3, sum_ms: 300, timed: 3, raw_spans: 3 }),
    ]);

    expect(rollups).toHaveLength(1);
    const [{ document }] = rollups;
    expect(document).toEqual(
      expect.objectContaining({
        '@timestamp': WINDOW,
        service: { name: 'shop-ios' },
        environment: 'production',
        environment_name: null,
        os: { name: 'iOS' },
        release: '2.1.0',
        http: { method: 'GET' },
        host: 'api.shop.test',
        endpoint: '/orders/{id}',
        network: { connection_type: 'wifi', carrier: null },
        count: 5,
        successes: 4,
        server_errors: 1,
        raw_spans: 6,
      })
    );
    expect(document.duration.sum_ms).toBe(900);
    expect(document.duration.count).toBe(5);
  });

  it('stamps every rollup with the generation of the rebuild writing it', () => {
    const rollups = toMobileRequestRollups([row(), row({ endpoint: '/cart' })], {
      generation: 1_700_000_000_000,
    });

    expect(rollups.map(({ document }) => document.generation)).toEqual([
      1_700_000_000_000, 1_700_000_000_000,
    ]);
  });

  it('builds the duration histogram in increasing order of milliseconds', () => {
    const [{ document }] = toMobileRequestRollups([
      row({ ms: 900, timed: 1 }),
      row({ ms: 5, timed: 4 }),
      row({ ms: 120, timed: 2 }),
    ]);

    expect(document.duration.histogram).toEqual({ values: [5, 120, 900], counts: [4, 2, 1] });
  });

  it('leaves requests without a duration out of the histogram, but counts them', () => {
    const [{ document }] = toMobileRequestRollups([
      row({ ms: null, timed: 0, sum_ms: null, count: 2 }),
      row({ ms: 50, timed: 1, sum_ms: 50 }),
    ]);

    expect(document.count).toBe(3);
    expect(document.duration).toEqual({
      sum_ms: 50,
      count: 1,
      histogram: { values: [50], counts: [1] },
      histogram_rounded: false,
    });
  });

  it('keeps the slowest sample and the slowest failed sample across the rows', () => {
    const [{ document }] = toMobileRequestRollups([
      row({
        ms: 200,
        slowest_ms: 200,
        slowest_sample: `2026-11-10T10:00:10.000Z ${TRACE_A}`,
        slowest_failed_ms: 200,
        slowest_failed_sample: `2026-11-10T10:00:10.000Z ${TRACE_A}`,
      }),
      row({ ms: 800, slowest_ms: 800, slowest_sample: `2026-11-10T10:00:20.000Z ${TRACE_B}` }),
    ]);

    expect(document.slowest).toEqual({
      duration_ms: 800,
      trace_id: TRACE_B,
      start: '2026-11-10T10:00:20.000Z',
    });
    expect(document.slowest_failed).toEqual({
      duration_ms: 200,
      trace_id: TRACE_A,
      start: '2026-11-10T10:00:10.000Z',
    });
  });

  it('keeps no sample from a malformed payload', () => {
    const [{ document }] = toMobileRequestRollups([
      row({ slowest_ms: 100, slowest_sample: 'not-a-date' }),
    ]);

    expect(document.slowest).toBeNull();
  });

  it('places each rollup by its id in its window', () => {
    const rows = [row(), row({ endpoint: '/cart' })];
    const rollups = toMobileRequestRollups(rows);

    expect(rollups.map(({ placement }) => placement)).toEqual([
      { _id: rollupDocumentId(rows[0]), start: WINDOW, end: WINDOW },
      { _id: rollupDocumentId(rows[1]), start: WINDOW, end: WINDOW },
    ]);
  });

  it('skips rows without a window, service or method', () => {
    expect(
      toMobileRequestRollups([
        row({ window_start: null }),
        row({ service: null }),
        row({ method: null }),
      ])
    ).toEqual([]);
  });
});

describe('toMobileRequestRollups histogram bound', () => {
  it('rounds a histogram with more distinct values than it keeps, and flags it', () => {
    const [{ document }] = toMobileRequestRollups(
      [row({ ms: 1001 }), row({ ms: 1004 }), row({ ms: 2000 })],
      { maxHistogramValues: 2 }
    );

    expect(document.count).toBe(3);
    expect(document.duration.sum_ms).toBe(300);
    expect(document.duration.histogram).toEqual({ values: [1000, 2000], counts: [2, 1] });
    expect(document.duration.histogram_rounded).toBe(true);
  });
});

describe('toDurationHistogram', () => {
  it('keeps every value while they fit', () => {
    expect(
      toDurationHistogram(
        new Map([
          [20, 1],
          [3, 2],
        ]),
        2
      )
    ).toEqual({
      values: [3, 20],
      counts: [2, 1],
      rounded: false,
    });
  });

  it('rounds to the most significant digits that fit', () => {
    expect(
      toDurationHistogram(
        new Map([
          [12345, 1],
          [12346, 1],
          [12399, 1],
        ]),
        2
      )
    ).toEqual({
      values: [12350, 12400],
      counts: [2, 1],
      rounded: true,
    });
  });
});
