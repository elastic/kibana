/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ServiceRecord } from '../../common/ownership';
import {
  buildSeenInDataSearch,
  createSeenInDataLookup,
  mapObservedServices,
  mergeSeenInData,
  unmatchedSeenServiceInputs,
} from './seen_in_data';

const bucket = (key: string, at: number | null, signals?: unknown[]) =>
  ({
    key,
    last_seen: { value: at },
    ...(signals ? { signals: { buckets: signals } } : {}),
  }) as never;
const signal = (type: string, at: number, datasets: Array<[string, number, string?]>) => ({
  key: type,
  last_seen: { value: at },
  datasets: {
    buckets: datasets.map(([dataset, when, index]) => ({
      key: dataset,
      last_seen: { value: when },
      index: { buckets: index ? [{ key: index }] : [] },
    })),
  },
});
const t1 = Date.parse('2026-12-07T10:00:00Z');
const t2 = Date.parse('2026-12-08T10:00:00Z');

describe('mapObservedServices', () => {
  it('maps buckets to lower-case names with the latest time, merging names that differ by case', () => {
    expect(
      mapObservedServices({
        aggregations: {
          services: {
            buckets: [bucket('Checkout', t1), bucket('checkout', t2), bucket('cart', t1)],
          },
        },
      })
    ).toEqual([
      { name: 'checkout', last_seen: '2026-12-08T10:00:00.000Z', signals: [] },
      { name: 'cart', last_seen: '2026-12-07T10:00:00.000Z', signals: [] },
    ]);
  });

  it('skips buckets with no time and copes with no aggregation', () => {
    expect(mapObservedServices({})).toEqual([]);
    expect(
      mapObservedServices({ aggregations: { services: { buckets: [bucket('a', null)] } } })
    ).toEqual([]);
  });
});

describe('mapObservedServices: where it was seen', () => {
  it('returns each signal and dataset with its last time, newest first, index as the fallback label', () => {
    const [cart] = mapObservedServices({
      aggregations: {
        services: {
          buckets: [
            bucket('cart', t2, [
              signal('logs', t1, [['generic.otel', t1]]),
              signal('traces', t2, [
                ['apm', t2],
                ['', t1, '.ds-traces-custom-2026'],
              ]),
            ]),
          ],
        },
      },
    });
    expect(cart.signals).toEqual([
      {
        type: 'traces',
        last_seen: '2026-12-08T10:00:00.000Z',
        datasets: [
          { dataset: 'apm', last_seen: '2026-12-08T10:00:00.000Z' },
          { dataset: '.ds-traces-custom-2026', last_seen: '2026-12-07T10:00:00.000Z' },
        ],
      },
      {
        type: 'logs',
        last_seen: '2026-12-07T10:00:00.000Z',
        datasets: [{ dataset: 'generic.otel', last_seen: '2026-12-07T10:00:00.000Z' }],
      },
    ]);
  });

  it('merges the signals of names that differ only by case, keeping the latest time', () => {
    const [cart] = mapObservedServices({
      aggregations: {
        services: {
          buckets: [
            bucket('Cart', t1, [signal('logs', t1, [['a', t1]])]),
            bucket('cart', t2, [signal('logs', t2, [['a', t2]])]),
          ],
        },
      },
    });
    expect(cart.signals).toEqual([
      {
        type: 'logs',
        last_seen: '2026-12-08T10:00:00.000Z',
        datasets: [{ dataset: 'a', last_seen: '2026-12-08T10:00:00.000Z' }],
      },
    ]);
  });
});

describe('buildSeenInDataSearch', () => {
  it('is a read of service.name over 7 days that ignores missing indices', () => {
    const search = buildSeenInDataSearch();
    expect(search.index).toBe('traces-*,logs-*,metrics-*');
    expect(search.ignore_unavailable).toBe(true);
    expect(search.query.range['@timestamp'].gte).toBe('now-7d/h');
    expect(search.track_total_hits).toBe(false);
    expect(search.request_cache).toBe(true);
    expect(search.aggs.services.terms.field).toBe('service.name');
    expect(search.aggs.services.aggs.last_seen).toEqual({ max: { field: '@timestamp' } });
    expect(search.aggs.services.aggs.signals.terms.field).toBe('data_stream.type');
    expect(search.aggs.services.aggs.signals.aggs.datasets.terms.field).toBe('data_stream.dataset');
  });
});

describe('mergeSeenInData', () => {
  const record = (name: string, extra: Partial<ServiceRecord> = {}): ServiceRecord => ({
    id: name,
    name,
    status: 'accepted',
    ...extra,
  });

  it('marks records matched by name or telemetry name, and does not invent unmatched names', () => {
    const merged = mergeSeenInData(
      [
        record('checkout'),
        record('payments', { telemetry_names: ['Payments-API'] }),
        record('billing'),
      ],
      [
        { name: 'checkout', last_seen: 'a', signals: [] },
        { name: 'payments-api', last_seen: 'b', signals: [] },
        { name: 'ghost', last_seen: 'c', signals: [] },
      ]
    );

    // ghost is only in the data — a data scan must record it as discovered; list does not.
    expect(merged.map(({ name }) => name)).toEqual(['billing', 'checkout', 'payments']);
    expect(merged.find(({ name }) => name === 'checkout')?.seen_in_data).toEqual({
      last_seen: 'a',
      signals: [],
    });
    expect(merged.find(({ name }) => name === 'payments')?.seen_in_data).toEqual({
      last_seen: 'b',
      signals: [],
    });
    expect(merged.find(({ name }) => name === 'billing')?.seen_in_data).toBeUndefined();
    expect(merged.find(({ name }) => name === 'billing')?.seen_in).toBeUndefined();
    // Elasticsearch data is a source of its own, with what was seen there.
    expect(merged.find(({ name }) => name === 'payments')?.seen_in).toEqual([
      { source: 'elasticsearch', detail: undefined, last_seen: 'b' },
    ]);
  });
});

describe('unmatchedSeenServiceInputs', () => {
  it('creates inputs only for names no record knows by name, telemetry name or alias', () => {
    const record = (name: string, extra: Partial<ServiceRecord> = {}): ServiceRecord => ({
      id: name,
      name,
      status: 'accepted',
      ...extra,
    });
    const inputs = unmatchedSeenServiceInputs(
      [record('checkout'), record('payments', { telemetry_names: ['Payments-API'] })],
      [
        { name: 'checkout', last_seen: 'a', signals: [] },
        { name: 'payments-api', last_seen: 'b', signals: [] },
        {
          name: 'ghost',
          last_seen: 'c',
          signals: [{ type: 'traces', last_seen: 'c', datasets: [] }],
        },
      ]
    );

    expect(inputs).toEqual([
      expect.objectContaining({
        entity: 'service',
        name: 'ghost',
        evidence_source: 'elasticsearch',
        summary: 'Seen in traces',
      }),
    ]);
  });
});

describe('createSeenInDataLookup', () => {
  const response = { aggregations: { services: { buckets: [bucket('cart', t1)] } } };

  const flush = () => new Promise((resolve) => setImmediate(resolve));

  it('caches per user and space for the ttl', async () => {
    const time = 0;
    const search = jest.fn().mockResolvedValue(response);
    const lookup = createSeenInDataLookup({ logger: { debug: jest.fn() }, now: () => time });
    const es = { search } as never;

    await lookup('default', 'ana', es);
    await lookup('default', 'ana', es);
    expect(search).toHaveBeenCalledTimes(1);
    await lookup('other', 'ana', es);
    expect(search).toHaveBeenCalledTimes(2);
    // Another user in the same space does not share the first user's cache.
    await lookup('default', 'bo', es);
    expect(search).toHaveBeenCalledTimes(3);
  });

  it('returns a stale value at once and refreshes once in the background', async () => {
    let time = 0;
    const fresh = { aggregations: { services: { buckets: [bucket('cart', t2)] } } };
    let release!: () => void;
    const search = jest
      .fn()
      .mockResolvedValueOnce(response)
      .mockImplementation(() => new Promise((resolve) => (release = () => resolve(fresh))));
    const lookup = createSeenInDataLookup({ logger: { debug: jest.fn() }, now: () => time });
    const es = { search } as never;

    const [first] = await lookup('default', 'ana', es);
    expect(first.last_seen).toBe('2026-12-07T10:00:00.000Z');
    time = 6 * 60 * 1000;
    // Older than the ttl: the old names come back without waiting for the new search.
    expect((await lookup('default', 'ana', es))[0].last_seen).toBe('2026-12-07T10:00:00.000Z');
    expect((await lookup('default', 'ana', es))[0].last_seen).toBe('2026-12-07T10:00:00.000Z');
    expect(search).toHaveBeenCalledTimes(2);
    release();
    await flush();
    expect((await lookup('default', 'ana', es))[0].last_seen).toBe('2026-12-08T10:00:00.000Z');
    expect(search).toHaveBeenCalledTimes(2);
  });

  it('keeps the stale value, with a debug line, when the refresh fails', async () => {
    let time = 0;
    const debug = jest.fn();
    const search = jest
      .fn()
      .mockResolvedValueOnce(response)
      .mockRejectedValueOnce(new Error('boom'));
    const lookup = createSeenInDataLookup({ logger: { debug }, now: () => time });
    const es = { search } as never;
    await lookup('default', 'ana', es);
    time = 6 * 60 * 1000;
    expect(await lookup('default', 'ana', es)).toHaveLength(1);
    await flush();
    expect(debug).toHaveBeenCalledWith(expect.stringContaining('boom'));
    expect(await lookup('default', 'ana', es)).toHaveLength(1);
  });

  it('on a cold cache waits only so long, answers without names, and fills the cache after', async () => {
    jest.useFakeTimers();
    try {
      let finish!: () => void;
      const search = jest
        .fn()
        .mockImplementation(() => new Promise((resolve) => (finish = () => resolve(response))));
      const lookup = createSeenInDataLookup({ logger: { debug: jest.fn() }, coldWaitMs: 3000 });
      const es = { search } as never;

      const waiting = lookup('default', 'ana', es);
      jest.advanceTimersByTime(3000);
      await expect(waiting).resolves.toEqual([]);
      // A second caller joins the lookup that is running.
      const again = lookup('default', 'ana', es);
      jest.advanceTimersByTime(3000);
      await again;
      expect(search).toHaveBeenCalledTimes(1);

      finish();
      await jest.advanceTimersByTimeAsync(0);
      expect(await lookup('default', 'ana', es)).toHaveLength(1);
      expect(search).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('fails soft: no names and a debug line', async () => {
    const debug = jest.fn();
    const lookup = createSeenInDataLookup({ logger: { debug } });
    const es = { search: jest.fn().mockRejectedValue(new Error('security_exception')) } as never;

    await expect(lookup('default', 'ana', es)).resolves.toEqual([]);
    expect(debug).toHaveBeenCalledWith(expect.stringContaining('security_exception'));
  });
});
