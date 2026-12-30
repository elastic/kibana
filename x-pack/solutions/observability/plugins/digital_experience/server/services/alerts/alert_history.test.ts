/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { validateEsqlQuery } from '@kbn/alerting-v2-schemas';
import type { ElasticsearchClient } from '@kbn/core/server';
import { resolveIndices } from '../../../common/indices';
import { getAlertHistory } from './alerts_service';

const first = '2026-12-01T12:15:00.000Z';
const second = '2026-12-01T12:30:00.000Z';
const last = '2026-12-08T12:00:00.000Z';
const end = '2026-12-08T12:15:00.000Z';
const columns = (...names: string[]) => names.map((name) => ({ name }));

describe('getAlertHistory', () => {
  const query = jest.fn();
  const history = (isMobile: boolean) =>
    getAlertHistory({
      esClient: { esql: { query } } as unknown as ElasticsearchClient,
      indices: resolveIndices(['east']),
      serviceName: 'shop',
      environment: 'production',
      isMobile,
      signal: new AbortController().signal,
      now: new Date('2026-12-08T12:29:59.999Z'),
    });

  beforeEach(() => {
    query.mockReset().mockResolvedValue({ columns: [], values: [] });
  });

  it.each([false, true])(
    'only reads seven complete days, scoped and bounded (mobile: %s)',
    async (isMobile) => {
      const { series } = await history(isMobile);
      expect(query).toHaveBeenCalledTimes(isMobile ? 1 : 2);
      for (const [request] of query.mock.calls) {
        expect(request.filter).toEqual({ range: { '@timestamp': { gte: first, lt: end } } });
        expect(request.allow_partial_results).toBe(false);
        expect(validateEsqlQuery(request.query)).toBeUndefined();
        expect(request.query).toContain('service.name == "shop"');
        expect(request.query).toContain('== "production"');
        expect(request.query).toContain('east:logs-*.otel-*');
        expect(request.query).toContain('BUCKET(@timestamp, 15 minutes)');
        expect(request.query).toContain('LIMIT 672');
        expect(request.query).not.toContain('VALUES(');
      }
      expect(Object.keys(series).sort()).toEqual(
        isMobile ? ['anr', 'crash', 'hang'] : ['inp', 'js', 'lcp', 'traffic']
      );
      for (const values of Object.values(series)) {
        expect(values).toEqual(Array(672).fill(null));
      }
    }
  );

  it('keeps p75 milliseconds, errors per view and absolute sessions in chronological slots', async () => {
    query
      .mockResolvedValueOnce({
        columns: columns(
          'time',
          'lcp',
          'lcp_samples',
          'inp',
          'inp_samples',
          'errors',
          'nav_views',
          'load_views'
        ),
        values: [
          [last, 4000, 5, 123, 4, 2, 10, 20],
          [first, 5000, 4, 250, 5, 1, 0, 10],
          [second, null, 5, 0, 6, 1, 9, 20],
        ],
      })
      .mockResolvedValueOnce({
        columns: columns('time', 'traffic'),
        values: [
          [first, 42],
          [second, 0],
          [last, 2],
          [end, 99],
          ['2026-12-01T12:00:00.000Z', 45],
        ],
      });
    const { series } = await history(false);
    const logs = query.mock.calls[0][0].query;
    expect(logs).toContain('PERCENTILE(TO_DOUBLE(attributes.browser.web_vital.value), 75)');
    expect(logs).toContain('== "lcp"');
    expect(logs).toContain('== "inp"');
    expect(logs).toContain('event_name == "exception"');
    expect(logs).not.toContain('traces-');
    const traffic = query.mock.calls[1][0].query;
    expect(traffic).toContain('-east:logs-rum.replay.otel-*');
    expect(traffic).toContain('east:traces-*.otel-*');
    expect(traffic).toContain('COUNT_DISTINCT(session_id)');
    expect(series.lcp?.slice(0, 2)).toEqual([null, null]);
    expect(series.inp?.slice(0, 2)).toEqual([250, 0]);
    expect(series.js?.slice(0, 2)).toEqual([0.1, null]);
    expect(series.traffic?.slice(0, 3)).toEqual([42, 0, null]);
    expect(series.traffic).toHaveLength(672);
    expect(series.traffic).not.toContain(45);
    expect(series.lcp?.[671]).toBe(4000);
    expect(series.inp?.[671]).toBeNull();
    expect(series.js?.[671]).toBe(0.2);
    expect(series.traffic?.[671]).toBe(2);
  });

  it('returns crash-free session and platform-specific affected user fractions at the sample floor', async () => {
    query.mockResolvedValueOnce({
      columns: columns(
        'time',
        'sessions',
        'crashed_sessions',
        'android_users',
        'anr_users',
        'ios_users',
        'hang_users'
      ),
      values: [
        [first, 20, 1, 20, 2, 19, 1],
        [second, 19, 1, 19, 1, 20, 1],
        [last, 20, 0, 20, 0, 20, 0],
      ],
    });
    const { series } = await history(true);
    const mobile = query.mock.calls[0][0].query;
    expect(mobile).toContain('attributes.elastic.exception.source == "javascript"');
    expect(mobile).toContain('attributes.elastic.error.user_perceived');
    expect(mobile).toContain('resource.attributes.app.installation.id');
    expect(mobile).toContain('COUNT_DISTINCT(entity_id) WHERE is_android');
    expect(mobile).toContain('COUNT_DISTINCT(entity_id) WHERE NOT is_android');
    expect(series.crash?.slice(0, 2)).toEqual([0.95, null]);
    expect(series.anr?.slice(0, 2)).toEqual([0.1, null]);
    expect(series.hang?.slice(0, 2)).toEqual([null, 0.05]);
    expect(series.crash?.[671]).toBe(1);
    expect(series.anr?.[671]).toBe(0);
    expect(series.hang?.[671]).toBe(0);
  });

  it('retains observed platforms below the rate sample floor', async () => {
    query.mockResolvedValueOnce({
      columns: columns('time', 'android_users', 'ios_users'),
      values: [
        [first, 1, 0],
        [second, 2, 0],
      ],
    });
    const result = await history(true);
    expect(result.platforms).toEqual(['android']);
    expect(result.series.anr?.[0]).toBeNull();
  });

  it('leaves missing indices empty but propagates other failures', async () => {
    query.mockRejectedValueOnce(new Error('Unknown index [logs-missing]'));
    expect((await history(true)).series.crash).toEqual(Array(672).fill(null));
    query.mockRejectedValueOnce(new Error('failed shard'));
    await expect(history(true)).rejects.toThrow('failed shard');
  });
});
