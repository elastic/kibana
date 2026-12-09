/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { UI_SETTINGS } from './constants';
import {
  getDateHistogramMaxBuckets,
  DEFAULT_DATE_HISTOGRAM_MAX_BUCKETS,
} from './get_date_histogram_max_buckets';
import type { GetConfigFn } from './types';

const config =
  (values: Record<string, unknown>): GetConfigFn =>
  (key, defaultOverride) => {
    if (Object.prototype.hasOwnProperty.call(values, key)) {
      return values[key] as never;
    }
    return defaultOverride as never;
  };

describe('getDateHistogramMaxBuckets', () => {
  it('uses histogram:barTarget when it is above 100', () => {
    expect(getDateHistogramMaxBuckets(config({ [UI_SETTINGS.HISTOGRAM_BAR_TARGET]: 150 }))).toBe(
      150
    );
  });

  it.each([50, 100])('uses 100 when histogram:barTarget is %s', (value) => {
    expect(getDateHistogramMaxBuckets(config({ [UI_SETTINGS.HISTOGRAM_BAR_TARGET]: value }))).toBe(
      DEFAULT_DATE_HISTOGRAM_MAX_BUCKETS
    );
  });

  it('uses 100 when the setting is missing', () => {
    expect(getDateHistogramMaxBuckets(config({}))).toBe(DEFAULT_DATE_HISTOGRAM_MAX_BUCKETS);
  });

  it.each([0, -1, 150.5, '150'])('uses 100 when histogram:barTarget is %p', (value) => {
    expect(getDateHistogramMaxBuckets(config({ [UI_SETTINGS.HISTOGRAM_BAR_TARGET]: value }))).toBe(
      DEFAULT_DATE_HISTOGRAM_MAX_BUCKETS
    );
  });

  it('does not clamp to histogram:maxBars', () => {
    expect(
      getDateHistogramMaxBuckets(
        config({
          [UI_SETTINGS.HISTOGRAM_BAR_TARGET]: 200,
          [UI_SETTINGS.HISTOGRAM_MAX_BARS]: 10,
        })
      )
    ).toBe(200);
  });
});
