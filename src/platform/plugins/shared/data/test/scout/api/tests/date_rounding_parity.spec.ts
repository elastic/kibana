/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { randomUUID } from 'crypto';
import type { estypes } from '@elastic/elasticsearch';
import type { DateInterval, ZonedDateRange } from '@kbn/es-date-rounding';
import {
  fitsInBuckets,
  ianaTimeZone,
  pickDateRounding,
  roundToBucketKey,
  toDslDateRounding,
} from '@kbn/es-date-rounding';
import type { EsClient } from '@kbn/scout';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { apiTest } from '../fixtures';

const INDEX = `date-rounding-parity-${randomUUID()}`;
const MINUTE_MS = 6e4;
const HOUR_MS = 36e5;

const fixed = (expression: string, nominalMs: number): DateInterval => ({
  expression,
  kind: 'fixed',
  nominalMs,
});

const calendar = (expression: string, nominalMs: number): DateInterval => ({
  expression,
  kind: 'calendar',
  nominalMs,
});

// Picker ladder steps plus manual intervals that do not divide an hour or a day.
const SUB_DAY_INTERVALS: readonly DateInterval[] = [
  calendar('1d', 24 * HOUR_MS),
  fixed('12h', 12 * HOUR_MS),
  fixed('3h', 3 * HOUR_MS),
  fixed('2h', 2 * HOUR_MS),
  fixed('1h', HOUR_MS),
  fixed('45m', 45 * MINUTE_MS),
  fixed('30m', 30 * MINUTE_MS),
  fixed('20m', 20 * MINUTE_MS),
  fixed('10m', 10 * MINUTE_MS),
];

const CALENDAR_INTERVALS: readonly DateInterval[] = [
  calendar('1M', 30 * 24 * HOUR_MS),
  calendar('1w', 7 * 24 * HOUR_MS),
  calendar('1d', 24 * HOUR_MS),
  fixed('12h', 12 * HOUR_MS),
  fixed('3h', 3 * HOUR_MS),
];

interface ParityCase {
  readonly name: string;
  readonly zone: string;
  readonly from: string;
  readonly to: string;
  readonly maxBuckets: number;
  /** Document spacing; it must be at most the shortest bucket any interval in `intervals` produces. */
  readonly stepMs: number;
  readonly intervals: readonly DateInterval[];
}

const subDayCase = (
  name: string,
  zone: string,
  from: string,
  to: string,
  maxBuckets: number
): ParityCase => ({
  name,
  zone,
  from,
  to,
  maxBuckets,
  stepMs: MINUTE_MS,
  intervals: SUB_DAY_INTERVALS,
});

const CASES: readonly ParityCase[] = [
  subDayCase('UTC day', 'UTC', '2024-01-01T00:00:00Z', '2024-01-02T00:00:00Z', 30),
  // The range end is on a bucket boundary and a document sits exactly on it. Lens time filters are
  // inclusive, so hourly buckets would be 51 here, and the picker must not choose them for 50.
  subDayCase(
    'UTC 50 hours with a document on the aligned range end',
    'UTC',
    '2024-01-01T00:00:00Z',
    '2024-01-03T02:00:00Z',
    50
  ),
  subDayCase(
    'Kolkata half-hour offset',
    'Asia/Kolkata',
    '2024-01-02T00:00:00Z',
    '2024-01-03T00:00:00Z',
    24
  ),
  subDayCase(
    'New York forward jump',
    'America/New_York',
    '2024-03-09T12:00:00Z',
    '2024-03-11T00:00:00Z',
    12
  ),
  subDayCase(
    'New York backward jump',
    'America/New_York',
    '2024-11-02T12:00:00Z',
    '2024-11-04T00:00:00Z',
    12
  ),
  subDayCase(
    'Lord Howe 30m forward jump',
    'Australia/Lord_Howe',
    '2024-10-05T13:30:00Z',
    '2024-10-09T18:00:00Z',
    100
  ),
  subDayCase(
    'Lord Howe 30m backward jump',
    'Australia/Lord_Howe',
    '2024-04-06T10:00:00Z',
    '2024-04-07T10:00:00Z',
    24
  ),
  subDayCase(
    'Chatham forward jump at :45',
    'Pacific/Chatham',
    '2024-09-28T00:00:00Z',
    '2024-09-29T00:00:00Z',
    24
  ),
  subDayCase(
    'Beirut midnight forward jump',
    'Asia/Beirut',
    '2024-03-30T00:00:00Z',
    '2024-03-31T12:00:00Z',
    12
  ),
  subDayCase(
    'Santiago midnight forward jump',
    'America/Santiago',
    '2024-09-07T00:00:00Z',
    '2024-09-09T00:00:00Z',
    12
  ),
  subDayCase(
    'Kathmandu 15m forward jump',
    'Asia/Kathmandu',
    '1985-12-31T00:00:00Z',
    '1986-01-01T12:00:00Z',
    36
  ),
  subDayCase(
    'Guyana 45m forward jump',
    'America/Guyana',
    '1975-07-31T12:00:00Z',
    '1975-08-01T12:00:00Z',
    24
  ),
  {
    name: 'New York weeks across the backward jump',
    zone: 'America/New_York',
    from: '2024-09-01T04:00:00Z',
    to: '2024-12-01T05:00:00Z',
    maxBuckets: 15,
    stepMs: HOUR_MS,
    intervals: CALENDAR_INTERVALS,
  },
  {
    name: 'Havana weeks across a skipped and a repeated midnight',
    zone: 'America/Havana',
    from: '2024-03-01T05:00:00Z',
    to: '2024-12-01T05:00:00Z',
    maxBuckets: 40,
    stepMs: HOUR_MS,
    intervals: CALENDAR_INTERVALS,
  },
  {
    name: 'Santiago months across midnight jumps',
    zone: 'America/Santiago',
    from: '2024-01-01T03:00:00Z',
    to: '2025-01-01T03:00:00Z',
    maxBuckets: 20,
    stepMs: HOUR_MS,
    intervals: CALENDAR_INTERVALS,
  },
];

const toRange = ({ zone, from, to }: ParityCase): ZonedDateRange => ({
  from: Date.parse(from),
  to: Date.parse(to),
  timeZone: ianaTimeZone(zone),
});

const ALL_TIMESTAMPS = CASES.flatMap((parityCase) => {
  const { from, to } = toRange(parityCase);
  const { stepMs } = parityCase;
  // Inclusive of `to`, like the time filters of Lens: a document sits on it when it is aligned.
  return Array.from({ length: Math.floor((to - from) / stepMs) + 1 }, (_, i) => from + i * stepMs);
});

/** A non-empty bucket as `[key, doc_count]`. */
type Bucket = readonly [key: number, count: number];

/** The non-empty buckets for every indexed document in `range`, since case ranges overlap. */
const expectedBuckets = (
  { from, to, timeZone }: ZonedDateRange,
  interval: DateInterval
): Bucket[] => {
  const rounding = toDslDateRounding(
    interval.kind === 'calendar'
      ? { calendar_interval: interval.expression }
      : { fixed_interval: interval.expression }
  );
  if (!rounding) {
    throw new Error(`Unsupported interval: ${interval.expression}`);
  }
  const counts = new Map<number, number>();
  ALL_TIMESTAMPS.filter((timestamp) => timestamp >= from && timestamp <= to).forEach(
    (timestamp) => {
      const key = roundToBucketKey(timestamp, rounding, timeZone);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  );
  return [...counts].sort(([a], [b]) => a - b);
};

const histogramParams = (
  interval: DateInterval
): Pick<estypes.AggregationsDateHistogramAggregation, 'calendar_interval' | 'fixed_interval'> =>
  interval.kind === 'calendar'
    ? { calendar_interval: interval.expression as estypes.AggregationsCalendarInterval }
    : { fixed_interval: interval.expression };

/** Non-empty `date_histogram` buckets per interval for the documents in `range`. */
const dateHistogramBuckets = async (
  esClient: EsClient,
  range: ZonedDateRange,
  intervals: readonly DateInterval[]
): Promise<Map<string, Bucket[]>> => {
  const response = await esClient.search<
    unknown,
    Record<string, estypes.AggregationsDateHistogramAggregate>
  >({
    index: INDEX,
    size: 0,
    query: {
      range: { '@timestamp': { gte: range.from, lte: range.to, format: 'epoch_millis' } },
    },
    aggs: Object.fromEntries(
      intervals.map((interval) => [
        interval.expression,
        {
          date_histogram: {
            field: '@timestamp',
            time_zone: range.timeZone,
            min_doc_count: 1,
            ...histogramParams(interval),
          },
        },
      ])
    ),
  });
  return new Map(
    intervals.map(({ expression }) => {
      const buckets = response.aggregations?.[expression]?.buckets;
      return [
        expression,
        Array.isArray(buckets)
          ? buckets.map(({ key, doc_count: count }): Bucket => [key, count])
          : [],
      ];
    })
  );
};

apiTest.describe(
  'ES date rounding parity for auto date histograms',
  { tag: tags.deploymentAgnostic },
  () => {
    apiTest.beforeAll(async ({ esClient }) => {
      await esClient.indices.delete({ index: INDEX }, { ignore: [404] });
      await esClient.indices.create({
        index: INDEX,
        mappings: { properties: { '@timestamp': { type: 'date' } } },
      });
      const bulkResponse = await esClient.bulk({
        index: INDEX,
        refresh: 'wait_for',
        operations: ALL_TIMESTAMPS.flatMap((timestamp) => [
          { index: {} },
          { '@timestamp': timestamp },
        ]),
      });
      // Bulk can succeed overall with item-level failures, which would leave buckets short of documents.
      expect(bulkResponse.errors, 'bulk indexing rejected some documents').toBe(false);
    });

    apiTest.afterAll(async ({ esClient }) => {
      await esClient.indices.delete({ index: INDEX }, { ignore: [404] });
    });

    for (const parityCase of CASES) {
      apiTest(
        `fitsInBuckets matches date_histogram bucket counts: ${parityCase.name}`,
        async ({ esClient }) => {
          const range = toRange(parityCase);
          const bucketsByInterval = await dateHistogramBuckets(
            esClient,
            range,
            parityCase.intervals
          );
          for (const interval of parityCase.intervals) {
            const esBuckets = bucketsByInterval.get(interval.expression)?.length ?? 0;
            expect(esBuckets, `${interval.expression} returned no ES buckets`).toBeGreaterThan(0);
            expect(
              {
                fits: fitsInBuckets(interval, range, esBuckets),
                fitsOneLess: esBuckets > 1 && fitsInBuckets(interval, range, esBuckets - 1),
              },
              `${parityCase.zone} ${interval.expression} has ${esBuckets} ES buckets`
            ).toStrictEqual({ fits: true, fitsOneLess: false });
          }
        }
      );

      apiTest(
        `roundToBucketKey matches date_histogram bucket keys: ${parityCase.name}`,
        async ({ esClient }) => {
          const range = toRange(parityCase);
          const bucketsByInterval = await dateHistogramBuckets(
            esClient,
            range,
            parityCase.intervals
          );
          for (const interval of parityCase.intervals) {
            // Keys and doc counts together, so a document rounded into a neighboring bucket fails.
            expect(
              bucketsByInterval.get(interval.expression),
              `${parityCase.zone} ${interval.expression}`
            ).toStrictEqual(expectedBuckets(range, interval));
          }
        }
      );

      apiTest(`pickDateRounding matches ES|QL BUCKET: ${parityCase.name}`, async ({ esClient }) => {
        const range = toRange(parityCase);
        const { maxBuckets } = parityCase;
        const picked = pickDateRounding(maxBuckets, range);
        const [dslBuckets, esqlResponse] = await Promise.all([
          dateHistogramBuckets(esClient, range, [picked]),
          esClient.esql.query({
            query: `FROM "${INDEX}"
              | WHERE @timestamp >= ?_tstart AND @timestamp < ?_tend
              | STATS count = COUNT(*) BY bucket = BUCKET(@timestamp, ${maxBuckets}, ?_tstart, ?_tend)
              | SORT bucket`,
            params: [
              { _tstart: new Date(range.from).toISOString() },
              // ES|QL counts and filters `[?_tstart, ?_tend)`. One more millisecond makes it the same
              // inclusive range as the picker and the DSL filter.
              { _tend: new Date(range.to + 1).toISOString() },
            ],
            time_zone: range.timeZone,
          }),
        ]);
        const esqlBuckets = esqlResponse.values.map(([count, bucket]): Bucket => [
          Date.parse(String(bucket)),
          Number(count),
        ]);
        expect(esqlBuckets.length).toBeLessThanOrEqual(maxBuckets);
        expect(dslBuckets.get(picked.expression), `picked ${picked.expression}`).toStrictEqual(
          esqlBuckets
        );
      });
    }
  }
);
