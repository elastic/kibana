/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ESQLVariableType } from '@kbn/esql-types';
import type { Datatable, DatatableColumn } from '@kbn/expressions-plugin/common';
import { createMockExecutionContext } from '@kbn/expressions-plugin/common/mocks';
import { createDatatableUtilitiesMock } from '@kbn/data-plugin/common/mocks';
import { getHistogramTextBased } from '../../defs/histogram';

const histogram = getHistogramTextBased(createDatatableUtilitiesMock, () => 'UTC');

const buildBucketColumn = ({
  bucket,
  dropPartials,
  appliedTimeRange,
}: {
  bucket: { interval: number; unit: string };
  dropPartials?: boolean;
  appliedTimeRange?: { from?: string; to?: string };
}): Datatable['columns'][number] => ({
  id: 'a',
  name: 'A',
  meta: {
    type: 'date',
    esType: 'date',
    esMeta: { bucket },
    sourceParams: {
      // Only materialize drop_partials when explicitly set, so an unset value
      // stays undefined (getDateHistogramMeta returns undefined -> defaults to on).
      ...(dropPartials !== undefined ? { params: { drop_partials: dropPartials } } : {}),
      ...(appliedTimeRange ? { appliedTimeRange } : {}),
    },
  },
});

describe('lens_histogram_textbased', () => {
  describe('drop partials', () => {
    it('drops leading and trailing partial buckets for numeric date values', async () => {
      const input: Datatable = {
        type: 'datatable',
        columns: [
          buildBucketColumn({
            bucket: { interval: 1, unit: 'second' },
            dropPartials: true,
            appliedTimeRange: { from: '1970-01-01T00:00:01.000Z', to: '1970-01-01T00:00:04.000Z' },
          }),
          { id: 'b', name: 'B', meta: { type: 'number' } },
        ],
        rows: [
          { a: 0, b: 1 },
          { a: 1000, b: 2 },
          { a: 2000, b: 3 },
          { a: 3000, b: 4 },
          { a: 4000, b: 5 },
        ],
      };

      const result = await histogram.fn(input, {}, createMockExecutionContext());

      expect(result.rows).toStrictEqual([
        { a: 1000, b: 2 },
        { a: 2000, b: 3 },
        { a: 3000, b: 4 },
      ]);
    });

    it('drops the trailing partial bucket', async () => {
      const input: Datatable = {
        type: 'datatable',
        columns: [
          buildBucketColumn({
            bucket: { interval: 1, unit: 'hour' },
            dropPartials: true,
            appliedTimeRange: { from: '2026-06-29T00:00:00.000Z', to: '2026-06-29T02:30:00.000Z' },
          }),
          { id: 'b', name: 'B', meta: { type: 'number' } },
        ],
        rows: [
          { a: '2026-06-29T00:00:00.000Z', b: 1 },
          { a: '2026-06-29T01:00:00.000Z', b: 2 },
          { a: '2026-06-29T02:00:00.000Z', b: 3 },
        ],
      };

      const result = await histogram.fn(input, {}, createMockExecutionContext());

      expect(result.rows).toStrictEqual([
        { a: '2026-06-29T00:00:00.000Z', b: 1 },
        { a: '2026-06-29T01:00:00.000Z', b: 2 },
      ]);
    });

    it('drops partial buckets by default when drop_partials is unset', async () => {
      const input: Datatable = {
        type: 'datatable',
        columns: [
          buildBucketColumn({
            bucket: { interval: 1, unit: 'second' },
            appliedTimeRange: { from: '1970-01-01T00:00:01.000Z', to: '1970-01-01T00:00:04.000Z' },
          }),
          { id: 'b', name: 'B', meta: { type: 'number' } },
        ],
        rows: [
          { a: 0, b: 1 },
          { a: 1000, b: 2 },
          { a: 2000, b: 3 },
          { a: 3000, b: 4 },
          { a: 4000, b: 5 },
        ],
      };

      const result = await histogram.fn(input, {}, createMockExecutionContext());

      expect(result.rows).toStrictEqual([
        { a: 1000, b: 2 },
        { a: 2000, b: 3 },
        { a: 3000, b: 4 },
      ]);
    });

    it('keeps all buckets when drop_partials is disabled', async () => {
      const input: Datatable = {
        type: 'datatable',
        columns: [
          buildBucketColumn({
            bucket: { interval: 1, unit: 'second' },
            dropPartials: false,
            appliedTimeRange: { from: '1970-01-01T00:00:01.000Z', to: '1970-01-01T00:00:04.000Z' },
          }),
          { id: 'b', name: 'B', meta: { type: 'number' } },
        ],
        rows: [
          { a: 0, b: 1 },
          { a: 1000, b: 2 },
          { a: 4000, b: 5 },
        ],
      };

      const result = await histogram.fn(input, {}, createMockExecutionContext());

      expect(result.rows).toStrictEqual([
        { a: 0, b: 1 },
        { a: 1000, b: 2 },
        { a: 4000, b: 5 },
      ]);
    });
  });

  describe('computed domain', () => {
    it('annotates the bucket column with the domain', async () => {
      const input: Datatable = {
        type: 'datatable',
        columns: [
          buildBucketColumn({
            bucket: { interval: 1, unit: 'second' },
            dropPartials: false,
            appliedTimeRange: { from: '1970-01-01T00:00:00.000Z', to: '1970-01-01T00:00:10.000Z' },
          }),
          { id: 'b', name: 'B', meta: { type: 'number' } },
        ],
        rows: [
          { a: 2000, b: 1 },
          { a: 5000, b: 2 },
        ],
      };

      const result = await histogram.fn(input, {}, createMockExecutionContext());

      expect(result.columns[0].meta.sourceParams?.computedDomain).toEqual({
        min: 0,
        max: 10000,
      });

      expect(result.rows.length).toEqual(input.rows.length);
    });

    it('computes the domain from the time range when there are no rows', async () => {
      const input: Datatable = {
        type: 'datatable',
        columns: [
          buildBucketColumn({
            bucket: { interval: 1, unit: 'second' },
            dropPartials: false,
            appliedTimeRange: { from: '1970-01-01T00:00:00.000Z', to: '1970-01-01T00:00:10.000Z' },
          }),
          { id: 'b', name: 'B', meta: { type: 'number' } },
        ],
        rows: [],
      };

      const result = await histogram.fn(input, {}, createMockExecutionContext());

      expect(result.columns[0].meta.sourceParams?.computedDomain).toEqual({
        min: 0,
        max: 10000,
      });
    });

    it('snaps weekly buckets to ISO weeks starting on Monday', async () => {
      const input: Datatable = {
        type: 'datatable',
        columns: [
          buildBucketColumn({
            bucket: { interval: 1, unit: 'week' },
            appliedTimeRange: {
              from: '2026-01-05T00:00:00.000Z',
              to: '2026-02-02T00:00:00.000Z',
            },
          }),
          { id: 'b', name: 'B', meta: { type: 'number' } },
        ],
        rows: [{ a: Date.parse('2026-01-12T00:00:00.000Z'), b: 1 }],
      };

      const result = await histogram.fn(input, {}, createMockExecutionContext());

      expect(result.columns[0].meta.sourceParams?.computedDomain).toEqual({
        min: Date.parse('2026-01-05T00:00:00.000Z'),
        max: Date.parse('2026-01-26T00:00:00.000Z'),
      });
    });

    it('aligns a fixed 7 day width to the epoch, not to ISO weeks', async () => {
      // A fixed width such as `168 hours` is reported as 7 days; a calendar week is reported as 1 week.
      const input: Datatable = {
        type: 'datatable',
        columns: [
          buildBucketColumn({
            bucket: { interval: 7, unit: 'day' },
            appliedTimeRange: {
              from: '2026-01-05T00:00:00.000Z',
              to: '2026-02-02T00:00:00.000Z',
            },
          }),
          { id: 'b', name: 'B', meta: { type: 'number' } },
        ],
        rows: [{ a: Date.parse('2026-01-15T00:00:00.000Z'), b: 1 }],
      };

      const result = await histogram.fn(input, {}, createMockExecutionContext());

      expect(result.columns[0].meta.sourceParams?.computedDomain).toEqual({
        min: Date.parse('2026-01-08T00:00:00.000Z'),
        max: Date.parse('2026-01-22T00:00:00.000Z'),
      });
    });

    it('aligns quarter buckets to January', async () => {
      const april = Date.parse('2026-04-01T00:00:00.000Z');
      const july = Date.parse('2026-07-01T00:00:00.000Z');

      const input: Datatable = {
        type: 'datatable',
        columns: [
          buildBucketColumn({
            bucket: { interval: 1, unit: 'quarter' },
            appliedTimeRange: {
              from: '2026-02-15T00:00:00.000Z',
              to: '2026-11-15T00:00:00.000Z',
            },
          }),
          { id: 'b', name: 'B', meta: { type: 'number' } },
        ],
        rows: [
          { a: Date.parse('2026-01-01T00:00:00.000Z'), b: 1 },
          { a: april, b: 2 },
          { a: july, b: 3 },
          { a: Date.parse('2026-10-01T00:00:00.000Z'), b: 4 },
        ],
      };

      const result = await histogram.fn(input, {}, createMockExecutionContext());

      expect(result.rows).toStrictEqual([
        { a: april, b: 2 },
        { a: july, b: 3 },
      ]);
      expect(result.columns[0].meta.sourceParams?.computedDomain).toEqual({
        min: april,
        max: july,
      });
    });

    it('aligns multi-month calendar buckets and drops the trailing partial', async () => {
      const january = Date.parse('2026-01-01T00:00:00.000Z');
      const april = Date.parse('2026-04-01T00:00:00.000Z');
      const july = Date.parse('2026-07-01T00:00:00.000Z');
      const october = Date.parse('2026-10-01T00:00:00.000Z');

      const input: Datatable = {
        type: 'datatable',
        columns: [
          buildBucketColumn({
            bucket: { interval: 3, unit: 'month' },
            appliedTimeRange: {
              from: '2026-01-01T00:00:00.000Z',
              to: '2026-10-01T00:00:00.000Z',
            },
          }),
          { id: 'b', name: 'B', meta: { type: 'number' } },
        ],
        rows: [
          { a: january, b: 1 },
          { a: april, b: 2 },
          { a: july, b: 3 },
          { a: october, b: 4 },
        ],
      };

      const result = await histogram.fn(input, {}, createMockExecutionContext());

      expect(result).not.toBe(input);
      expect(result.rows).toStrictEqual([
        { a: january, b: 1 },
        { a: april, b: 2 },
        { a: july, b: 3 },
      ]);
      expect(result.columns[0].meta.sourceParams?.computedDomain).toEqual({
        min: january,
        max: july,
      });
    });

    describe('DST', () => {
      const dateHistogramRome = getHistogramTextBased(
        createDatatableUtilitiesMock,
        () => 'Europe/Rome'
      );

      // 12h TBUCKET over a Europe/Rome range that includes the 2026-10-25 fallback.
      const appliedTimeRange = {
        from: '2026-10-14T22:00:00.000Z',
        to: '2026-10-28T16:00:00.000Z',
      };
      const bar15 = Date.parse('2026-10-19T12:00:00.000+02:00');
      const bar485 = Date.parse('2026-10-28T00:00:00.000+01:00');
      const bar421 = Date.parse('2026-10-28T12:00:00.000+01:00');
      const expectedDomain = {
        min: Date.parse('2026-10-15T00:00:00.000+02:00'),
        max: bar485,
      };

      const buildInput = (rows: Array<{ a: number; b: number }>): Datatable => ({
        type: 'datatable',
        columns: [
          buildBucketColumn({
            bucket: { interval: 12, unit: 'hour' },
            appliedTimeRange,
          }),
          { id: 'b', name: 'B', meta: { type: 'number' } },
        ],
        rows,
      });

      it('keeps a stable domain across DST regardless of row order', async () => {
        const context = createMockExecutionContext();
        const resultPreDstFirst = await dateHistogramRome.fn(
          buildInput([
            { a: bar15, b: 15 },
            { a: bar485, b: 485 },
            { a: bar421, b: 421 },
          ]),
          {},
          context
        );
        const resultPostDstFirst = await dateHistogramRome.fn(
          buildInput([
            { a: bar485, b: 485 },
            { a: bar15, b: 15 },
            { a: bar421, b: 421 },
          ]),
          {},
          context
        );

        expect(resultPreDstFirst.columns[0].meta.sourceParams?.computedDomain).toEqual(
          expectedDomain
        );
        expect(resultPostDstFirst.columns[0].meta.sourceParams?.computedDomain).toEqual(
          expectedDomain
        );
      });

      it('drops the trailing partial bucket and keeps the last full bucket after DST', async () => {
        const result = await dateHistogramRome.fn(
          buildInput([
            { a: bar15, b: 15 },
            { a: bar485, b: 485 },
            { a: bar421, b: 421 },
          ]),
          {},
          createMockExecutionContext()
        );

        expect(result.rows).toStrictEqual([
          { a: bar15, b: 15 },
          { a: bar485, b: 485 },
        ]);
        expect(result.columns[0].meta.sourceParams?.computedDomain).toEqual(expectedDomain);
      });

      it('keeps a complete 30-minute bucket whose local end falls before the DST fallback', async () => {
        const bucketStart = Date.parse('2026-10-25T00:00:00.000Z');
        const nextBoundary = Date.parse('2026-10-25T00:30:00.000Z');
        const input: Datatable = {
          type: 'datatable',
          columns: [
            buildBucketColumn({
              bucket: { interval: 30, unit: 'minute' },
              appliedTimeRange: {
                from: '2026-10-25T00:00:00.000Z',
                to: '2026-10-25T00:45:00.000Z',
              },
            }),
            { id: 'b', name: 'B', meta: { type: 'number' } },
          ],
          rows: [
            { a: bucketStart, b: 1 },
            { a: nextBoundary, b: 2 },
          ],
        };

        const result = await dateHistogramRome.fn(input, {}, createMockExecutionContext());

        expect(result.rows).toStrictEqual([{ a: bucketStart, b: 1 }]);
        expect(result.columns[0].meta.sourceParams?.computedDomain).toEqual({
          min: bucketStart,
          max: bucketStart,
        });
      });

      it('keeps the 30-minute buckets of the second repeated hour after the DST fallback', async () => {
        const firstTwo = Date.parse('2026-10-25T00:00:00.000Z');
        const firstTwoThirty = Date.parse('2026-10-25T00:30:00.000Z');
        const secondTwo = Date.parse('2026-10-25T01:00:00.000Z');
        const secondTwoThirty = Date.parse('2026-10-25T01:30:00.000Z');
        const input: Datatable = {
          type: 'datatable',
          columns: [
            buildBucketColumn({
              bucket: { interval: 30, unit: 'minute' },
              appliedTimeRange: {
                from: '2026-10-25T00:00:00.000Z',
                to: '2026-10-25T01:45:00.000Z',
              },
            }),
            { id: 'b', name: 'B', meta: { type: 'number' } },
          ],
          rows: [
            { a: secondTwo, b: 3 },
            { a: firstTwo, b: 1 },
            { a: secondTwoThirty, b: 4 },
            { a: firstTwoThirty, b: 2 },
          ],
        };

        const result = await dateHistogramRome.fn(input, {}, createMockExecutionContext());

        expect(result.rows).toStrictEqual([
          { a: secondTwo, b: 3 },
          { a: firstTwo, b: 1 },
          { a: firstTwoThirty, b: 2 },
        ]);
        expect(result.columns[0].meta.sourceParams?.computedDomain).toEqual({
          min: firstTwo,
          max: secondTwo,
        });
      });

      it('keeps local noon and midnight buckets across the DST spring forward', async () => {
        const midnight29 = Date.parse('2026-03-29T00:00:00.000+01:00');
        const noon29 = Date.parse('2026-03-29T12:00:00.000+02:00');
        const midnight30 = Date.parse('2026-03-30T00:00:00.000+02:00');
        const noon30 = Date.parse('2026-03-30T12:00:00.000+02:00');
        const input: Datatable = {
          type: 'datatable',
          columns: [
            buildBucketColumn({
              bucket: { interval: 12, unit: 'hour' },
              appliedTimeRange: {
                from: '2026-03-28T23:00:00.000Z',
                to: '2026-03-30T10:00:00.000Z',
              },
            }),
            { id: 'b', name: 'B', meta: { type: 'number' } },
          ],
          rows: [
            { a: midnight29, b: 1 },
            { a: noon29, b: 2 },
            { a: midnight30, b: 3 },
            { a: noon30, b: 4 },
          ],
        };

        const result = await dateHistogramRome.fn(input, {}, createMockExecutionContext());

        expect(result.rows).toStrictEqual([
          { a: midnight29, b: 1 },
          { a: noon29, b: 2 },
          { a: midnight30, b: 3 },
        ]);
        expect(result.columns[0].meta.sourceParams?.computedDomain).toEqual({
          min: midnight29,
          max: midnight30,
        });
      });
    });
  });

  it('returns the table unchanged when the ES|QL date column has no bucket metadata', async () => {
    const input: Datatable = {
      type: 'datatable',
      columns: [
        {
          id: 'a',
          name: 'A',
          meta: {
            type: 'date',
            esType: 'date',
            sourceParams: {
              params: { drop_partials: true },
              appliedTimeRange: {
                from: '1970-01-01T00:00:01.000Z',
                to: '1970-01-01T00:00:04.000Z',
              },
            },
          },
        },
        { id: 'b', name: 'B', meta: { type: 'number' } },
      ],
      rows: [
        { a: 0, b: 1 },
        { a: 1000, b: 2 },
        { a: 4000, b: 5 },
      ],
    };

    const result = await histogram.fn(input, {}, createMockExecutionContext());

    expect(result).toBe(input);
  });

  it.each([
    ['from', { from: '', to: '2026-06-29T02:30:00.000Z' }],
    ['to', { from: '2026-06-29T00:00:00.000Z', to: '' }],
    ['from (missing)', { to: '2026-06-29T02:30:00.000Z' }],
    ['to (missing)', { from: '2026-06-29T00:00:00.000Z' }],
  ])('returns the table unchanged when the time range %s is unparseable', async (_, range) => {
    const input: Datatable = {
      type: 'datatable',
      columns: [
        buildBucketColumn({
          bucket: { interval: 1, unit: 'hour' },
          dropPartials: true,
          appliedTimeRange: range,
        }),
      ],
      rows: [{ a: '2026-06-29T00:00:00.000Z' }, { a: '2026-06-29T01:00:00.000Z' }],
    };

    const result = await histogram.fn(input, {}, createMockExecutionContext());

    expect(result).toBe(input);
  });

  it.each([
    [
      'sets its own time zone',
      'SET time_zone = "Europe/Rome"; FROM logs | STATS c = COUNT(*) BY a = TBUCKET(1 hour)',
    ],
    ['uses TSTEP', 'FROM logs | STATS c = COUNT(*) BY a = TSTEP(1 hour)'],
    ['uses PROMQL', 'PROMQL index=logs step=1h (rate(bytes[5m]))'],
  ])('returns the table unchanged when the query %s', async (_, query) => {
    const input: Datatable = {
      type: 'datatable',
      meta: { type: 'es_ql', query },
      columns: [
        buildBucketColumn({
          bucket: { interval: 1, unit: 'hour' },
          dropPartials: true,
          appliedTimeRange: { from: '2026-06-29T00:30:00.000Z', to: '2026-06-29T02:30:00.000Z' },
        }),
      ],
      rows: [{ a: '2026-06-29T00:00:00.000Z' }, { a: '2026-06-29T02:00:00.000Z' }],
    };

    const result = await histogram.fn(input, {}, createMockExecutionContext());

    expect(result).toBe(input);
  });

  it('rounds the buckets of a query that uses the request time zone', async () => {
    const input: Datatable = {
      type: 'datatable',
      meta: {
        type: 'es_ql',
        query:
          'SET unmapped_fields = "FAIL"; FROM logs | STATS c = COUNT(*) BY a = TBUCKET(1 hour)',
      },
      columns: [
        buildBucketColumn({
          bucket: { interval: 1, unit: 'hour' },
          dropPartials: true,
          appliedTimeRange: { from: '2026-06-29T00:30:00.000Z', to: '2026-06-29T02:30:00.000Z' },
        }),
      ],
      rows: [{ a: '2026-06-29T00:00:00.000Z' }, { a: '2026-06-29T01:00:00.000Z' }],
    };

    const result = await histogram.fn(input, {}, createMockExecutionContext());

    expect(result.rows).toStrictEqual([{ a: '2026-06-29T01:00:00.000Z' }]);
  });

  describe.each([true, false])(
    'when a clock rollback repeats a date (dropPartials: %s)',
    (dropPartials) => {
      // America/St_Johns, 2009-11-01: at 00:01 NDT clocks go back to 23:01 NST on 2009-10-31, so
      // the first midnight minute rounds to November 1 and the repeated hour to October 31.
      it('does not compute a domain from out-of-order endpoint keys', async () => {
        const stJohns = getHistogramTextBased(
          createDatatableUtilitiesMock,
          () => 'America/St_Johns'
        );
        const input: Datatable = {
          type: 'datatable',
          columns: [
            buildBucketColumn({
              bucket: { interval: 1, unit: 'day' },
              dropPartials,
              appliedTimeRange: {
                from: '2009-11-01T02:30:10.000Z',
                to: '2009-11-01T03:00:00.000Z',
              },
            }),
          ],
          rows: [],
        };

        const result = await stJohns.fn(input, {}, createMockExecutionContext());

        expect(result.columns[0].meta.sourceParams?.computedDomain).toBeUndefined();
      });
    }
  );

  it('returns the table unchanged when there is no date histogram bucket column', async () => {
    const input: Datatable = {
      type: 'datatable',
      columns: [{ id: 'b', name: 'B', meta: { type: 'number' } }],
      rows: [{ b: 1 }, { b: 2 }],
    };

    const result = await histogram.fn(input, {}, createMockExecutionContext());

    expect(result).toBe(input);
  });

  describe('numeric histograms', () => {
    const numericBucketColumn: DatatableColumn = {
      id: 'x',
      name: 'My label',
      meta: {
        type: 'number',
        esType: 'double',
        esMeta: { bucket: { interval: 1000 } },
        sourceParams: { sourceField: 'b' },
      },
    };

    const createTable = (query: string, columns: DatatableColumn[]): Datatable => ({
      type: 'datatable',
      meta: { type: 'es_ql', query },
      columns,
      rows: [{ x: 2000, count: 1 }],
    });

    const getDomains = ({ columns }: Datatable) =>
      columns.map(({ meta }) => meta.sourceParams?.computedDomain);

    it('adds the domain of the query bounds to the histogram column only', async () => {
      const input = createTable(
        'FROM kibana_sample_data_logs | STATS count = COUNT(*) BY b = BUCKET(bytes, 20, 0, 20000)',
        [
          {
            id: 'count',
            name: 'count',
            meta: { type: 'number', sourceParams: { sourceField: 'count' } },
          },
          numericBucketColumn,
        ]
      );

      const result = await histogram.fn(input, {}, createMockExecutionContext());

      expect(getDomains(result)).toEqual([undefined, { min: 0, max: 19000 }]);
      expect(result.rows).toBe(input.rows);
    });

    it('reads bounds from the values of the ES|QL variables', async () => {
      const context = createMockExecutionContext();
      jest.spyOn(context, 'getSearchContext').mockReturnValue({
        esqlVariables: [{ key: 'max', value: 5000, type: ESQLVariableType.VALUES }],
      });

      const result = await histogram.fn(
        createTable('FROM logs | STATS count = COUNT(*) BY b = BUCKET(bytes, 20, 0, ?max)', [
          numericBucketColumn,
        ]),
        {},
        context
      );

      expect(getDomains(result)).toEqual([{ min: 0, max: 4000 }]);
    });

    it('prepares a date and a numeric histogram in the same table', async () => {
      const dateBucketColumn = buildBucketColumn({
        bucket: { interval: 1, unit: 'second' },
        dropPartials: false,
        appliedTimeRange: { from: '1970-01-01T00:00:00.000Z', to: '1970-01-01T00:00:10.000Z' },
      });

      const result = await histogram.fn(
        createTable(
          'FROM logs | STATS count = COUNT(*) BY a = TBUCKET(1 second), b = BUCKET(bytes, 20, 0, 20000)',
          [dateBucketColumn, numericBucketColumn]
        ),
        {},
        createMockExecutionContext()
      );

      expect(getDomains(result)).toEqual([
        { min: 0, max: 10000 },
        { min: 0, max: 19000 },
      ]);
    });
  });
});
