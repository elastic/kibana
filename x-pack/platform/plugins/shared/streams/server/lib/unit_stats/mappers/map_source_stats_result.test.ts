/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { streamsUnitStatsSourceResultSchema } from '@kbn/streams-schema';
import {
  mapSourceRequestRows,
  mapSourceRequestSeries,
  mapSourceStatsRows,
  noSourceRequestSeries,
  noSourceRequests,
  noSourceStats,
} from './map_source_stats_result';

describe('mapSourceStatsRows', () => {
  const row = { id: 'otlp-input', accepted_rate: 1.2 };

  it('places a row into the accepted rate of the source, with units, and no requests', () => {
    const result = mapSourceStatsRows({ rows: [row] })['otlp-input'];

    expect(result).toEqual({
      ...noSourceStats(),
      events: { accepted: { rate: { value: 1.2, unit: '{item}', time_unit: 's' } } },
    });
    expect(streamsUnitStatsSourceResultSchema.parse(result)).toEqual(result);
  });

  it('has a result for every source with a row, and none for a source without one', () => {
    const rows = [row, { id: 'prw-input', accepted_rate: 0.4 }];

    const results = mapSourceStatsRows({ rows });

    expect(Object.keys(results)).toEqual(['otlp-input', 'prw-input']);
    expect(results['prw-input'].events.accepted.rate.value).toBe(0.4);
    expect(results.other).toBeUndefined();
  });

  it('keeps a rate of 0, which is a source that only had refused or failed items', () => {
    const result = mapSourceStatsRows({ rows: [{ ...row, accepted_rate: 0 }] })['otlp-input'];

    expect(result.events.accepted.rate.value).toBe(0);
  });

  it('leaves a rate that ES|QL returned as null as no data', () => {
    const result = mapSourceStatsRows({ rows: [{ ...row, accepted_rate: null }] })['otlp-input'];

    expect(result).toEqual(noSourceStats());
  });
});

describe('mapSourceRequestRows', () => {
  const windowEnd = '2026-10-19T12:00:00.000Z';
  const requestRow = (
    requests: number | null,
    statusCode: number | null,
    outcome: string,
    coveredFrom = '2026-10-19T11:45:00.000Z'
  ) => ({
    id: 'otlp-input',
    requests,
    covered_from: coveredFrom,
    status_code: statusCode,
    outcome,
  });
  const requestRate = (value: number | null) => ({ value, unit: '{request}', time_unit: 's' });
  const percent = (value: number | null) => ({ value, unit: '%' });
  /** A count of the 100 requests that the rows below have, over 900 seconds. */
  const share = (count: number) => ({
    rate: requestRate(count / 900),
    percentage: percent((count / 100) * 100),
  });

  const rows = [
    requestRow(90, 200, 'success'),
    requestRow(6, 401, 'failure', '2026-10-19T11:46:00.000Z'),
    requestRow(3, 429, 'failure', '2026-10-19T11:47:00.000Z'),
    requestRow(1, 400, 'failure', '2026-10-19T11:48:00.000Z'),
  ];

  it('adds the rows of a source into its rate, failed share, classes and failed statuses', () => {
    const result = mapSourceRequestRows({ rows, windowEnd })['otlp-input'];

    expect(result).toEqual({
      rate: requestRate(100 / 900),
      failed: {
        ...share(10),
        authentication: share(6),
        authorization: share(0),
        throttled: share(3),
        breakdown: [
          { status_code: 401, ...share(6) },
          { status_code: 429, ...share(3) },
          { status_code: 400, ...share(1) },
        ],
      },
    });
  });

  it('divides by the time from the earliest start of any row of the source to the end of the window', () => {
    const late = rows.map((row) => ({ ...row, covered_from: '2026-10-19T11:50:00.000Z' }));

    expect(mapSourceRequestRows({ rows: late, windowEnd })['otlp-input'].rate.value).toBe(
      100 / 600
    );
  });

  it('has 0, not null, for a class with no requests, and no breakdown when nothing failed', () => {
    const { failed } = mapSourceRequestRows({
      rows: [requestRow(10, 200, 'success')],
      windowEnd,
    })['otlp-input'];

    expect(failed.authorization).toEqual({ rate: requestRate(0), percentage: percent(0) });
    expect(failed.breakdown).toBeUndefined();
  });

  it('counts a failed request with no status in the failed rate, and in no class or status', () => {
    const { failed } = mapSourceRequestRows({
      rows: [requestRow(10, 200, 'success'), requestRow(2, null, 'failure')],
      windowEnd,
    })['otlp-input'];

    expect(failed.rate.value).toBe(2 / 900);
    expect(failed.breakdown).toBeUndefined();
  });

  it('lists at most 25 failed statuses, the highest first', () => {
    const many = Array.from({ length: 30 }, (_, index) =>
      requestRow(index + 1, 500 + index, 'failure')
    );

    const { breakdown } = mapSourceRequestRows({ rows: many, windowEnd })['otlp-input'].failed;

    expect(breakdown).toHaveLength(25);
    expect(breakdown?.[0].status_code).toBe(529);
  });

  it('has no entry for a source with no rows, and no data for rows with no requests', () => {
    expect(mapSourceRequestRows({ rows, windowEnd }).other).toBeUndefined();
    expect(
      mapSourceRequestRows({ rows: [requestRow(null, 200, 'success')], windowEnd })['otlp-input']
    ).toEqual(noSourceRequests());
  });
});

describe('mapSourceRequestSeries', () => {
  const seriesRow = (bucket: string, counts: Array<number | null>) => ({
    id: 'otlp-input',
    bucket,
    total_requests: counts[0],
    failed_requests: counts[1],
    authentication_requests: counts[2],
    authorization_requests: counts[3],
    throttled_requests: counts[4],
  });

  it('has one point per bucket with requests, and 0 for a count that is null', () => {
    const rows = [
      seriesRow('2026-10-19T11:45:00.000Z', [50, null, null, null, null]),
      seriesRow('2026-10-19T11:46:00.000Z', [50, 10, 6, null, 3]),
      seriesRow('2026-10-19T11:47:00.000Z', [null, null, null, null, null]),
    ];

    expect(mapSourceRequestSeries({ rows, bucketMs: 60000 })['otlp-input']).toEqual({
      bucket_ms: 60000,
      unit: '{request}',
      points: [
        {
          start: '2026-10-19T11:45:00.000Z',
          total: 50,
          failed: 0,
          authentication: 0,
          authorization: 0,
          throttled: 0,
        },
        {
          start: '2026-10-19T11:46:00.000Z',
          total: 50,
          failed: 10,
          authentication: 6,
          authorization: 0,
          throttled: 3,
        },
      ],
    });
  });

  it('has an empty series for a source that asked and has nothing', () => {
    expect(noSourceRequestSeries(60000)).toEqual({
      bucket_ms: 60000,
      unit: '{request}',
      points: [],
    });
  });
});
