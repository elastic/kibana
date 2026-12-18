/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import moment from 'moment';
import type { IUiSettingsClient } from '@kbn/core/public';
import { dataPluginMock } from '@kbn/data-plugin/public/mocks';
import { calculateBounds } from '@kbn/data-plugin/public';
import { getDateHistogramMaxBuckets, TimeBuckets } from '@kbn/data-plugin/common';
import { computeInterval } from './compute_interval';

describe('computeInterval', () => {
  const dataMock = dataPluginMock.createStartContract();
  dataMock.query.timefilter.timefilter.calculateBounds = (timeRange) => {
    return calculateBounds(timeRange);
  };

  const uiSettings = (values: Record<string, unknown> = {}) =>
    ({
      get: (key: string) => ({ 'dateFormat:tz': 'UTC', ...values })[key],
    }) as unknown as IUiSettingsClient;

  it.each([
    ['1 second', '2023-08-15T10:00:00.000Z', '2023-08-15T10:00:01.000Z', '10 millisecond'],
    ['1 minute', '2023-08-15T10:00:00.000Z', '2023-08-15T10:01:00.000Z', '1 second'],
    ['just above 1 minute', '2023-08-15T10:00:00.000Z', '2023-08-15T10:01:01.000Z', '1 second'],
    ['15 minutes', '2023-08-15T10:00:00.000Z', '2023-08-15T10:15:00.000Z', '10 second'],
    ['1 hour', '2023-08-15T10:00:00.000Z', '2023-08-15T11:00:00.000Z', '1 minute'],
    ['24 hours', '2023-08-15T10:00:00.000Z', '2023-08-16T10:17:34.591Z', '30 minute'],
    ['7 days', '2023-08-08T21:00:00.000Z', '2023-08-16T10:18:56.569Z', '3 hour'],
    ['1 month', '2023-07-16T21:00:00.000Z', '2023-08-16T10:19:43.573Z', '12 hour'],
    ['1 year', '2022-08-15T21:00:00.000Z', '2023-08-16T10:21:18.589Z', '1 week'],
  ])('picks at most 100 buckets for a %s time range', (_, from, to, interval) => {
    expect(computeInterval({ from, to }, dataMock, uiSettings())).toEqual(interval);
  });

  it('uses histogram:barTarget when it is above 100', () => {
    const range = { from: '2023-08-15T10:00:00.000Z', to: '2023-08-15T11:00:00.000Z' };

    expect(computeInterval(range, dataMock, uiSettings({ 'histogram:barTarget': 50 }))).toEqual(
      '1 minute'
    );
    expect(computeInterval(range, dataMock, uiSettings({ 'histogram:barTarget': 200 }))).toEqual(
      '30 second'
    );
  });

  it('counts the buckets in dateFormat:tz', () => {
    // 100 hours from a UTC hour: 100 hourly buckets in UTC, 101 in Asia/Kolkata.
    const range = { from: '2024-01-01T00:00:00.000Z', to: '2024-01-05T04:00:00.000Z' };

    expect(computeInterval(range, dataMock, uiSettings())).toEqual('1 hour');
    expect(
      computeInterval(range, dataMock, uiSettings({ 'dateFormat:tz': 'Asia/Kolkata' }))
    ).toEqual('3 hour');
  });

  it.each([
    ['UTC', '2023-08-08T21:00:00.000Z', '2023-08-16T10:18:56.569Z'],
    ['Asia/Kolkata', '2024-01-01T00:00:00.000Z', '2024-01-05T04:00:00.000Z'],
    ['America/New_York', '2024-03-09T05:00:00.000Z', '2024-03-21T17:00:00.000Z'],
    ['Europe/Rome', '2022-08-15T21:00:00.000Z', '2023-08-16T10:21:18.589Z'],
  ])(
    'picks the interval of an auto date histogram with the same bucket cap in %s',
    (timeZone, from, to) => {
      const settings = { 'histogram:barTarget': 50, 'dateFormat:tz': timeZone };
      const timeBuckets = new TimeBuckets({
        'histogram:maxBars': 1000,
        'histogram:barTarget': 50,
        dateFormat: 'YYYY-MM-DD',
        'dateFormat:scaled': [],
        autoMaxBuckets: getDateHistogramMaxBuckets((key) => uiSettings(settings).get(key)),
        'dateFormat:tz': timeZone,
      });
      timeBuckets.setBounds({ min: moment(from), max: moment(to) });
      timeBuckets.setInterval('auto');
      const { esValue, esUnit } = timeBuckets.getInterval();

      expect(computeInterval({ from, to }, dataMock, uiSettings(settings))).toEqual(
        `${esValue} ${moment.normalizeUnits(esUnit)}`
      );
    }
  );

  it('falls back to 1 second for an empty time range', () => {
    const range = { from: '2023-08-15T10:00:00.000Z', to: '2023-08-15T10:00:00.000Z' };

    expect(computeInterval(range, dataMock, uiSettings())).toEqual('1 second');
  });
});
