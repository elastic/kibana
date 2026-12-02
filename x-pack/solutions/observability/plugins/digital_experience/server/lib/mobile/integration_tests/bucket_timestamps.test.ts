/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { chunk, sortedLastIndex } from 'lodash';
import moment from 'moment-timezone';
import { esql } from '@elastic/esql';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { TestElasticsearchUtils } from '@kbn/core-test-helpers-kbn-server';
import { createTestServers } from '@kbn/core-test-helpers-kbn-server';
import { toEsqlDuration } from '../../../../common/mobile/series';
import type { HistogramInterval } from '../../../../common/types/applications';
import { dateHistogram } from '../../helpers/time_series';
import { bucketTimestampsOf } from '../bucket_timestamps';

const INDEX = 'digital-experience-bucket-timestamps';

const TIME_ZONES = [
  'UTC',
  'Europe/Madrid',
  'America/New_York',
  'Asia/Kathmandu',
  '+05:30',
  // Half-hour daylight saving changes
  'Australia/Lord_Howe',
  // Daylight saving changes at midnight, the day starting at 01:00 or twice
  'America/Sao_Paulo',
  // Midnight skipped when clocks spring forward, and repeated when they fall back
  'Atlantic/Azores',
] as const;

const INTERVALS: readonly HistogramInterval[] = [
  { value: 30, unit: 's' },
  { value: 300, unit: 's' },
  // Not a divisor of an hour, so a bucket ends inside a daylight saving change
  { value: 2700, unit: 's' },
  { value: 3600, unit: 's' },
  // A bucket starts in the hour skipped by a daylight saving change
  { value: 7200, unit: 's' },
  { value: 10800, unit: 's' },
  { value: 43200, unit: 's' },
  { value: 1, unit: 'd' },
  { value: 1, unit: 'w' },
  { value: 1, unit: 'M' },
  { value: 1, unit: 'y' },
];

/** A range is laid around each, most of them a daylight saving change in one of the zones. */
const INSTANTS = [
  '2026-01-15T12:00:00.000Z',
  '2026-03-29T01:00:00.000Z',
  '2026-10-25T01:00:00.000Z',
  '2026-03-08T07:00:00.000Z',
  '2026-11-01T06:00:00.000Z',
  '2026-04-04T15:00:00.000Z',
  '2026-10-03T15:30:00.000Z',
  '2018-11-04T03:00:00.000Z',
  '2019-02-17T02:00:00.000Z',
  // Asia/Kathmandu from +05:30 to +05:45
  '1985-12-31T18:30:00.000Z',
].map(Date.parse);

/** About as many buckets as the routes ask for. */
const BUCKETS_PER_RANGE = 40;
/** So a range starts and ends inside a bucket. */
const MID_BUCKET_MS = 17_123;

interface ParityCase {
  id: string;
  timeZone: string;
  interval: HistogramInterval;
  start: number;
  end: number;
}

const intervalMs = ({ value, unit }: HistogramInterval): number =>
  moment.duration(value, unit === 's' ? 'seconds' : unit).asMilliseconds();

const casesOf = (interval: HistogramInterval, timeZone: string): ParityCase[] =>
  INSTANTS.flatMap((instant) => {
    const span = intervalMs(interval) * BUCKETS_PER_RANGE;
    const start = instant - span / 2 + MID_BUCKET_MS;
    const id = `${timeZone}|${interval.value}${interval.unit}|${instant}`;
    return [
      { id: `${id}|long`, timeZone, interval, start, end: start + span },
      // Shorter than one bucket
      {
        id: `${id}|short`,
        timeZone,
        interval,
        start: instant + MID_BUCKET_MS,
        end: instant + MID_BUCKET_MS + intervalMs(interval) / 3,
      },
    ];
  });

const histogramKeys = async (
  esClient: ElasticsearchClient,
  { start, end, interval, timeZone }: ParityCase
): Promise<number[]> => {
  const { aggregations } = await esClient.search<
    unknown,
    { buckets: { buckets: Array<{ key: number }> } }
  >({
    index: INDEX,
    size: 0,
    track_total_hits: false,
    query: { match_none: {} },
    aggs: { buckets: dateHistogram({ start, end: end - 1, histogram: { interval, timeZone } }) },
  });
  return aggregations?.buckets.buckets.map(({ key }) => key) ?? [];
};

/** A document on each bucket's start and one just before it, so a key off by 1 ms shows. */
const edgeTimestampsOf = (keys: readonly number[]): number[] =>
  keys.flatMap((key, index) => (index === 0 ? [key] : [key - 1, key]));

const countsByBucket = (keys: readonly number[], timestamps: readonly number[]) => {
  const counts = new Map<number, number>();
  timestamps.forEach((timestamp) => {
    const key = keys[sortedLastIndex(keys, timestamp) - 1];
    counts.set(key, (counts.get(key) ?? 0) + 1);
  });
  return counts;
};

const esqlCounts = async (
  esClient: ElasticsearchClient,
  { id, interval, timeZone }: ParityCase,
  bucketFunction: 'BUCKET' | 'TBUCKET'
): Promise<Map<number, number>> => {
  const duration = toEsqlDuration(interval);
  const bucket =
    bucketFunction === 'BUCKET'
      ? esql.exp`BUCKET(@timestamp, ${duration})`
      : esql.exp`TBUCKET(${duration})`;
  const { query, params } = esql.from([INDEX]).pipe`WHERE case_id == ${id}`
    .pipe`STATS count = COUNT(*) BY bucket = ${bucket}`.pipe`LIMIT 10000`.toRequest();
  const response = await esClient.esql.query({
    query,
    params: params as estypes.EsqlQueryRequest['params'],
    time_zone: timeZone,
  });
  const columns = response.columns.map(({ name }) => name);
  const countColumn = columns.indexOf('count');
  const bucketColumn = columns.indexOf('bucket');
  return new Map(
    response.values.map((row) => [Date.parse(String(row[bucketColumn])), Number(row[countColumn])])
  );
};

describe('bucketTimestampsOf against Elasticsearch', () => {
  let esServer: TestElasticsearchUtils;
  let esClient: ElasticsearchClient;
  const casesByInterval = INTERVALS.map((interval) => ({
    interval,
    cases: TIME_ZONES.flatMap((timeZone) => casesOf(interval, timeZone)),
  }));

  beforeAll(async () => {
    const { startES } = createTestServers({ adjustTimeout: jest.setTimeout });
    esServer = await startES();
    esClient = esServer.es.getClient();
    await esClient.indices.create({
      index: INDEX,
      mappings: { properties: { '@timestamp': { type: 'date' }, case_id: { type: 'keyword' } } },
    });
    const documents = casesByInterval.flatMap(({ cases }) =>
      cases
        .filter(({ id }) => id.endsWith('|long'))
        .flatMap((parityCase) =>
          edgeTimestampsOf(bucketTimestampsOf(parityCase)).map((timestamp) => ({
            '@timestamp': new Date(timestamp).toISOString(),
            case_id: parityCase.id,
          }))
        )
    );
    for (const batch of chunk(documents, 5000)) {
      await esClient.bulk({
        index: INDEX,
        refresh: false,
        operations: batch.flatMap((document) => [{ create: {} }, document]),
      });
    }
    await esClient.indices.refresh({ index: INDEX });
  });

  afterAll(async () => {
    // Teardown only: a failure to stop must not hide the test result.
    await esServer?.stop().catch(() => {});
  });

  describe.each(casesByInterval)('every $interval.value$interval.unit bucket', ({ cases }) => {
    it('is a key of the date histogram with extended bounds', async () => {
      const mismatches = [];
      for (const parityCase of cases) {
        const expected = await histogramKeys(esClient, parityCase);
        const actual = bucketTimestampsOf(parityCase);
        if (expected.join() !== actual.join()) {
          const index = expected.findIndex((key, keyIndex) => key !== actual[keyIndex]);
          mismatches.push({
            id: parityCase.id,
            elasticsearch: new Date(expected[index]).toISOString(),
            kibana: new Date(actual[index]).toISOString(),
            lengths: [expected.length, actual.length],
          });
        }
      }
      expect(mismatches).toEqual([]);
    });

    it.each(['BUCKET', 'TBUCKET'] as const)(
      'holds the documents ES|QL %s gives it, in the time zone',
      async (bucketFunction) => {
        const mismatches = [];
        for (const parityCase of cases.filter(({ id }) => id.endsWith('|long'))) {
          const keys = bucketTimestampsOf(parityCase);
          const expected = countsByBucket(keys, edgeTimestampsOf(keys));
          const actual = await esqlCounts(esClient, parityCase, bucketFunction);
          const differences = [...new Set([...expected.keys(), ...actual.keys()])]
            .filter((key) => expected.get(key) !== actual.get(key))
            .map((key) => ({
              key: new Date(key).toISOString(),
              kibana: expected.get(key),
              elasticsearch: actual.get(key),
            }));
          if (differences.length > 0) {
            mismatches.push({ id: parityCase.id, differences: differences.slice(0, 3) });
          }
        }
        expect(mismatches).toEqual([]);
      }
    );
  });
});
