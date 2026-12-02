/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import moment from 'moment';

import type { TimeBucketsConfig } from './time_buckets';
import { TimeBuckets } from './time_buckets';
import { autoInterval } from '../../_interval_options';
import { InvalidEsCalendarIntervalError } from '../../../utils';

describe('TimeBuckets', () => {
  const timeBucketConfig: TimeBucketsConfig = {
    'histogram:maxBars': 4,
    'histogram:barTarget': 3,
    dateFormat: 'YYYY-MM-DD',
    'dateFormat:scaled': [
      ['', 'HH:mm:ss.SSS'],
      ['PT1S', 'HH:mm:ss'],
      ['PT1M', 'HH:mm'],
      ['PT1H', 'YYYY-MM-DD HH:mm'],
      ['P1DT', 'YYYY-MM-DD'],
      ['P1YT', 'YYYY'],
    ],
  };

  test('setBounds/getBounds - bounds is correct', () => {
    const timeBuckets = new TimeBuckets(timeBucketConfig);
    const bounds = {
      min: moment('2020-03-25'),
      max: moment('2020-03-31'),
    };
    timeBuckets.setBounds(bounds);
    const timeBucketsBounds = timeBuckets.getBounds();

    expect(timeBucketsBounds).toEqual(bounds);
  });

  test('setBounds/getBounds - bounds is undefined', () => {
    const timeBuckets = new TimeBuckets(timeBucketConfig);
    const bounds = {
      min: moment('2020-03-25'),
      max: moment('2020-03-31'),
    };
    timeBuckets.setBounds(bounds);
    let timeBucketsBounds = timeBuckets.getBounds();

    expect(timeBucketsBounds).toEqual(bounds);

    timeBuckets.setBounds();
    timeBucketsBounds = timeBuckets.getBounds();

    expect(timeBucketsBounds).toBeUndefined();
  });

  test('setInterval/getInterval - intreval is a string', () => {
    const timeBuckets = new TimeBuckets(timeBucketConfig);
    timeBuckets.setInterval('20m');

    const interval = timeBuckets.getInterval();

    expect(interval.description).toEqual('20 minutes');
    expect(interval.esValue).toEqual(20);
    expect(interval.esUnit).toEqual('m');
    expect(interval.expression).toEqual('20m');
  });

  test('getInterval - should scale interval', () => {
    const timeBuckets = new TimeBuckets(timeBucketConfig);
    const bounds = {
      min: moment('2020-03-25'),
      max: moment('2020-03-31'),
    };
    timeBuckets.setBounds(bounds);
    timeBuckets.setInterval('1m');

    const interval = timeBuckets.getInterval();

    expect(interval.description).toEqual('7 days');
    expect(interval.esValue).toEqual(1);
    expect(interval.esUnit).toEqual('w');
    expect(interval.expression).toEqual('1w');
  });

  test('setInterval/getInterval - spaced interval strings still fit-check with bounds', () => {
    const timeBuckets = new TimeBuckets({
      ...timeBucketConfig,
      'histogram:maxBars': 1000,
    });
    timeBuckets.setBounds({
      min: moment.utc('2024-01-01T00:00:00.000Z'),
      max: moment.utc('2024-01-01T03:00:00.000Z'),
    });
    timeBuckets.setInterval('1 h');

    const spacedHour = timeBuckets.getInterval();
    expect(spacedHour.expression).toEqual('1h');
    expect(spacedHour.scaled).toBeFalsy();

    timeBuckets.setInterval(' 20m ');
    const spacedMinutes = timeBuckets.getInterval();
    expect(spacedMinutes.expression).toEqual('20m');
    expect(spacedMinutes.scaled).toBeFalsy();
  });

  test('setInterval/getInterval - intreval is a string and bounds is defined', () => {
    const timeBuckets = new TimeBuckets(timeBucketConfig);
    const bounds = {
      min: moment('2020-03-25'),
      max: moment('2020-03-31'),
    };
    timeBuckets.setBounds(bounds);
    timeBuckets.setInterval('20m');
    const interval = timeBuckets.getInterval();

    expect(interval.description).toEqual('7 days');
    expect(interval.esValue).toEqual(1);
    expect(interval.esUnit).toEqual('w');
    expect(interval.expression).toEqual('1w');
    expect(interval.scaled).toBeTruthy();
    expect(interval.scale).toEqual(
      Number(moment.duration(20, 'minutes')) / Number(moment.duration(1, 'week'))
    );

    if (interval.preScaled) {
      expect(interval.preScaled.description).toEqual('20 minutes');
      expect(interval.preScaled.esValue).toEqual(20);
      expect(interval.preScaled.esUnit).toEqual('m');
      expect(interval.preScaled.expression).toEqual('20m');
    }
  });

  test('setInterval/getInterval - interval is a "auto"', () => {
    const timeBuckets = new TimeBuckets(timeBucketConfig);
    timeBuckets.setInterval(autoInterval);
    const interval = timeBuckets.getInterval();

    expect(interval.description).toEqual('0 milliseconds');
    expect(interval.esValue).toEqual(0);
    expect(interval.esUnit).toEqual('ms');
    expect(interval.expression).toEqual('0ms');
  });

  test('setInterval/getInterval - auto with equal bounds is 0ms, not a picker throw', () => {
    const timeBuckets = new TimeBuckets(timeBucketConfig);
    const instant = moment.utc('2024-01-01T00:00:00.000Z');
    timeBuckets.setBounds({ min: instant, max: instant.clone() });
    timeBuckets.setInterval(autoInterval);

    const interval = timeBuckets.getInterval();

    expect(interval.expression).toEqual('0ms');
    expect(interval.esValue).toEqual(0);
    expect(interval.esUnit).toEqual('ms');

    timeBuckets.setInterval('20m');
    expect(timeBuckets.getInterval().expression).toEqual('20m');
  });

  test('setInterval/getInterval - interval is a "auto" (useNormalizedEsInterval is false)', () => {
    const timeBuckets = new TimeBuckets(timeBucketConfig);
    timeBuckets.setInterval(autoInterval);
    const interval = timeBuckets.getInterval(false);

    expect(interval.esValue).toEqual(0);
    expect(interval.esUnit).toEqual('ms');
    expect(interval.expression).toEqual('0ms');
  });

  test('getScaledDateFormat', () => {
    const timeBuckets = new TimeBuckets(timeBucketConfig);
    timeBuckets.setInterval('20m');
    timeBuckets.getScaledDateFormat();
    const format = timeBuckets.getScaledDateFormat();
    expect(format).toEqual('HH:mm');
  });

  test('allows days but throws error on weeks', () => {
    const timeBuckets = new TimeBuckets(timeBucketConfig);
    timeBuckets.setInterval('14d');
    const interval = timeBuckets.getInterval(false);
    expect(interval.esUnit).toEqual('d');

    timeBuckets.setInterval('2w');
    expect(() => timeBuckets.getInterval(false)).toThrow(InvalidEsCalendarIntervalError);
  });

  test('auto, 1h UTC range, barTarget 100 → 1m, forceFixed, not scaled', () => {
    const timeBuckets = new TimeBuckets({
      ...timeBucketConfig,
      'histogram:barTarget': 100,
      'histogram:maxBars': 1000,
    });
    timeBuckets.setBounds({
      min: moment.utc('2024-01-01T00:00:00.000Z'),
      max: moment.utc('2024-01-01T01:00:00.000Z'),
    });
    timeBuckets.setInterval(autoInterval);

    const interval = timeBuckets.getInterval();

    expect(interval.expression).toEqual('1m');
    expect(interval.forceFixed).toBe(true);
    expect(interval.scaled).toBeFalsy();
  });

  test('auto, 4d UTC range, barTarget 100 → 1h, forceFixed', () => {
    const timeBuckets = new TimeBuckets({
      ...timeBucketConfig,
      'histogram:barTarget': 100,
      'histogram:maxBars': 1000,
    });
    timeBuckets.setBounds({
      min: moment.utc('2024-01-01T00:00:00.000Z'),
      max: moment.utc('2024-01-05T00:00:00.000Z'),
    });
    timeBuckets.setInterval(autoInterval);

    const interval = timeBuckets.getInterval();

    expect(interval.expression).toEqual('1h');
    expect(interval.forceFixed).toBe(true);
  });

  test('auto, 4d UTC range, barTarget 75 → 3h, forceFixed', () => {
    const timeBuckets = new TimeBuckets({
      ...timeBucketConfig,
      'histogram:barTarget': 75,
      'histogram:maxBars': 1000,
    });
    timeBuckets.setBounds({
      min: moment.utc('2024-01-01T00:00:00.000Z'),
      max: moment.utc('2024-01-05T00:00:00.000Z'),
    });
    timeBuckets.setInterval(autoInterval);

    const interval = timeBuckets.getInterval();

    expect(interval.expression).toEqual('3h');
    expect(interval.forceFixed).toBe(true);
  });

  test('auto uses the configured dateFormat:tz, not the bound Moment zone', () => {
    const bounds = {
      min: moment.utc('2024-01-01T00:00:00.000Z'),
      // The end of the last day, as in a Kibana time range. The range end is inclusive.
      max: moment.utc('2024-04-09T23:59:59.999Z'),
    };
    const config = {
      ...timeBucketConfig,
      'histogram:barTarget': 100,
      'histogram:maxBars': 1000,
    };

    const utcBuckets = new TimeBuckets({ ...config, 'dateFormat:tz': 'UTC' });
    utcBuckets.setBounds(bounds);
    utcBuckets.setInterval(autoInterval);

    const nyBuckets = new TimeBuckets({ ...config, 'dateFormat:tz': 'America/New_York' });
    nyBuckets.setBounds(bounds);
    nyBuckets.setInterval(autoInterval);

    // 100 UTC calendar days fit 1d. The same instants are 101 days in New York, so 1d is rejected.
    expect(utcBuckets.getInterval().expression).toEqual('1d');
    expect(nyBuckets.getInterval().expression).toEqual('1w');
  });

  test('manual interval with a fractional or invalid maxBars does not throw', () => {
    const bounds = {
      min: moment.utc('2024-01-01T00:00:00.000Z'),
      max: moment.utc('2024-01-02T00:00:00.000Z'),
    };
    const intervalFor = (maxBars: number) => {
      const timeBuckets = new TimeBuckets({ ...timeBucketConfig, 'histogram:maxBars': maxBars });
      timeBuckets.setBounds(bounds);
      timeBuckets.setInterval('1m');
      return timeBuckets.getInterval();
    };

    // 50.5 behaves like 50: 1m over one day is 1440 buckets, so it is scaled up.
    expect(intervalFor(50.5).expression).toEqual(intervalFor(50).expression);
    expect(intervalFor(50.5).scaled).toBe(true);
    // Without a usable cap, the manual interval is kept as is.
    expect(intervalFor(0).expression).toEqual('1m');
    expect(intervalFor(0).scaled).toBeFalsy();
    expect(intervalFor(NaN).scaled).toBeFalsy();
    // A positive fraction below 1 still caps, at one bucket.
    expect(intervalFor(0.5).scaled).toBe(true);
    expect(intervalFor(0.5).expression).toEqual(intervalFor(1).expression);
  });

  test('manual interval is not scaled to a finer interval than itself', () => {
    const timeBuckets = new TimeBuckets({
      ...timeBucketConfig,
      'histogram:maxBars': 1,
      'dateFormat:tz': 'UTC',
    });
    timeBuckets.setBounds({
      min: moment.utc('2000-01-01T00:00:00.000Z'),
      max: moment.utc('2020-01-01T00:00:00.000Z'),
    });
    timeBuckets.setInterval('1000d');

    const interval = timeBuckets.getInterval();

    // Nothing fits one bucket, so the picker falls back to 1y, which would make 20 buckets from 9.
    expect(interval.expression).toEqual('1000d');
    expect(interval.scaled).toBeFalsy();
  });

  test('manual interval is scaled to an equal width interval that fits', () => {
    const timeBuckets = new TimeBuckets({
      ...timeBucketConfig,
      'histogram:maxBars': 1,
      'dateFormat:tz': 'UTC',
    });
    timeBuckets.setBounds({
      min: moment.utc('2024-01-01T00:00:00.000Z'),
      max: moment.utc('2024-01-07T00:00:00.000Z'),
    });
    timeBuckets.setInterval('7d');

    const interval = timeBuckets.getInterval();

    // A fixed 7d is aligned to Thursdays and spans two buckets here. A calendar 1w starts on Monday
    // and spans one, so it fits the cap even though both are 7 days wide.
    expect(interval.expression).toEqual('1w');
    expect(interval.scaled).toBe(true);
  });

  test('auto keeps a calendar pick as a calendar duration', () => {
    const timeBuckets = new TimeBuckets({
      ...timeBucketConfig,
      'histogram:barTarget': 100,
      'histogram:maxBars': 1000,
      'dateFormat:tz': 'UTC',
    });
    timeBuckets.setBounds({
      min: moment.utc('2020-01-01T00:00:00.000Z'),
      max: moment.utc('2024-01-01T00:00:00.000Z'),
    });
    timeBuckets.setInterval(autoInterval);

    const interval = timeBuckets.getInterval();

    expect(interval.expression).toEqual('1M');
    expect(interval.months()).toBe(1);
    // A fixed 30 days would land on March 2, past the March 1 bucket.
    expect(moment.utc('2023-02-01').add(interval).toISOString()).toEqual(
      '2023-03-01T00:00:00.000Z'
    );
  });

  test('auto is not scaled when maxBars is smaller than the auto bucket count', () => {
    const timeBuckets = new TimeBuckets({
      ...timeBucketConfig,
      'histogram:barTarget': 100,
      'histogram:maxBars': 10,
    });
    timeBuckets.setBounds({
      min: moment.utc('2024-01-01T00:00:00.000Z'),
      max: moment.utc('2024-01-05T00:00:00.000Z'),
    });
    timeBuckets.setInterval(autoInterval);

    const interval = timeBuckets.getInterval();

    expect(interval.expression).toEqual('1h');
    expect(interval.scaled).toBeFalsy();
  });
});
