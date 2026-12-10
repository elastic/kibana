/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import moment from 'moment-timezone';
import { createFilterDateHistogram } from './date_histogram';
import { intervalOptions, autoInterval } from '../_interval_options';
import { AggConfigs } from '../../agg_configs';
import { mockAggTypesRegistry } from '../../test_helpers';
import type { IBucketDateHistogramAggConfig } from '../date_histogram';
import { BUCKET_TYPES } from '../bucket_agg_types';
import type { RangeFilter } from '@kbn/es-query';

describe('AggConfig Filters', () => {
  describe('date_histogram', () => {
    let agg: IBucketDateHistogramAggConfig;
    let filter: RangeFilter;
    let bucketStart: any;
    let field: any;

    const init = (
      interval: string = autoInterval,
      duration: any = moment.duration(15, 'minutes')
    ) => {
      field = {
        name: 'date',
      };

      const indexPattern = {
        id: '1234',
        title: 'logstash-*',
        fields: {
          getByName: () => field,
          filter: () => [field],
        },
      } as any;
      const aggConfigs = new AggConfigs(
        indexPattern,
        [
          {
            type: BUCKET_TYPES.DATE_HISTOGRAM,
            schema: 'segment',
            params: { field: field.name, interval, customInterval: '5d' },
          },
        ],
        {
          typesRegistry: mockAggTypesRegistry(),
        },
        jest.fn()
      );
      // Monday 2018-01-01 00:00 UTC starts a bucket for every interval option, like a real bucket key.
      const bucketKey = Date.UTC(2018, 0, 1);

      agg = aggConfigs.aggs[0] as IBucketDateHistogramAggConfig;
      bucketStart = moment.tz(bucketKey, aggConfigs.timeZone);

      const timePad = moment.duration(duration / 2);

      agg.buckets.setBounds({
        min: bucketStart.clone().subtract(timePad),
        max: bucketStart.clone().add(timePad),
      });
      agg.buckets.setInterval(interval);
      filter = createFilterDateHistogram(agg, bucketKey) as RangeFilter;
    };

    test('ends a calendar bucket in the zone of the histogram, not the display zone', () => {
      // A UTC daily histogram (for example a rollup field) displayed in New York: adding one day
      // in New York from March 9 19:00 would cross the spring-forward and end at 23:00 UTC.
      const utcField = { name: 'date', timeZone: ['UTC'] };
      const getConfig = jest.fn();
      getConfig.mockImplementation((key: string) =>
        key === 'dateFormat:tz' ? 'America/New_York' : undefined
      );
      const aggConfigs = new AggConfigs(
        {
          id: '1234',
          title: 'logstash-*',
          fields: { getByName: () => utcField, filter: () => [utcField] },
        } as any,
        [
          {
            type: BUCKET_TYPES.DATE_HISTOGRAM,
            schema: 'segment',
            params: { field: utcField.name, interval: autoInterval },
          },
        ],
        { typesRegistry: mockAggTypesRegistry() },
        getConfig
      );
      const utcAgg = aggConfigs.aggs[0] as IBucketDateHistogramAggConfig;
      const key = Date.UTC(2024, 2, 10);
      utcAgg.buckets.setBounds({
        min: moment.utc(key),
        max: moment.utc(key).add(36, 'hours'),
      });
      utcAgg.buckets.setInterval('1d');

      const { gte, lt } = (createFilterDateHistogram(utcAgg, key) as RangeFilter).query.range.date;

      expect(gte).toBe('2024-03-10T00:00:00.000Z');
      expect(lt).toBe('2024-03-11T00:00:00.000Z');
    });

    test('ends a calendar bucket in a fixed UTC offset time zone', () => {
      const offsetField = { name: 'date' };
      const aggConfigs = new AggConfigs(
        {
          id: '1234',
          title: 'logstash-*',
          fields: { getByName: () => offsetField, filter: () => [offsetField] },
        } as any,
        [
          {
            type: BUCKET_TYPES.DATE_HISTOGRAM,
            schema: 'segment',
            // Elasticsearch accepts a fixed offset as the time_zone of a date histogram.
            params: { field: offsetField.name, interval: autoInterval, time_zone: '+05:30' },
          },
        ],
        { typesRegistry: mockAggTypesRegistry() },
        jest.fn()
      );
      const offsetAgg = aggConfigs.aggs[0] as IBucketDateHistogramAggConfig;
      // March 1 at 00:00 in +05:30. One calendar month later is April 1 at 00:00 in +05:30.
      const key = Date.UTC(2024, 1, 29, 18, 30);
      offsetAgg.buckets.setBounds({
        min: moment.utc(key),
        max: moment.utc(key).add(40, 'days'),
      });
      offsetAgg.buckets.setInterval('1M');

      const { gte, lt } = (createFilterDateHistogram(offsetAgg, key) as RangeFilter).query.range
        .date;

      expect(gte).toBe('2024-02-29T18:30:00.000Z');
      expect(lt).toBe('2024-03-31T18:30:00.000Z');
    });

    test('ends a fixed bucket that a forward clock jump shortens where Elasticsearch ends it', () => {
      const dstField = { name: 'date' };
      const aggConfigs = new AggConfigs(
        {
          id: '1234',
          title: 'logstash-*',
          fields: { getByName: () => dstField, filter: () => [dstField] },
        } as any,
        [
          {
            type: BUCKET_TYPES.DATE_HISTOGRAM,
            schema: 'segment',
            params: { field: dstField.name, interval: autoInterval, time_zone: 'America/New_York' },
          },
        ],
        { typesRegistry: mockAggTypesRegistry() },
        jest.fn()
      );
      const dstAgg = aggConfigs.aggs[0] as IBucketDateHistogramAggConfig;
      // Local midnight on 2024-03-10. New York skips 02:00 to 03:00, so the 3h bucket ends at
      // 03:00 local (07:00Z), two elapsed hours later.
      const key = Date.UTC(2024, 2, 10, 5);
      dstAgg.buckets.setBounds({
        min: moment.utc(key),
        max: moment.utc(key).add(6, 'hours'),
      });
      dstAgg.buckets.setInterval('3h');

      const { gte, lt } = (createFilterDateHistogram(dstAgg, key) as RangeFilter).query.range.date;

      expect(gte).toBe('2024-03-10T05:00:00.000Z');
      expect(lt).toBe('2024-03-10T07:00:00.000Z');
    });

    test('creates a valid range filter', () => {
      init();

      expect(filter.query).toHaveProperty('range');
      expect(filter.query.range).toHaveProperty(field.name);

      const fieldParams = filter.query.range[field.name];
      expect(fieldParams).toHaveProperty('gte');
      expect(typeof fieldParams.gte).toBe('string');

      expect(fieldParams).toHaveProperty('lt');
      expect(typeof fieldParams.lt).toBe('string');

      expect(fieldParams).toHaveProperty('format');
      expect(fieldParams.format).toBe('strict_date_optional_time');

      expect(filter).toHaveProperty('meta');
      expect(filter.meta).toHaveProperty('index', '1234');
    });

    test('extends the filter edge to 1ms before the next bucket for all interval options', () => {
      intervalOptions.forEach((option) => {
        let duration;
        if (option.val !== 'custom' && moment(1, option.val).isValid()) {
          // @ts-ignore
          duration = moment.duration(10, option.val);

          if (+duration < 10) {
            throw new Error('unable to create interval for ' + option.val);
          }
        }
        init(option.val, duration);

        const interval = agg.buckets.getInterval();
        const params = filter.query.range[field.name];

        expect(params.gte).toBe(bucketStart.toISOString());
        expect(params.lt).toBe(bucketStart.clone().add(interval).toISOString());
      });
    });
  });
});
