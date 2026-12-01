/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { UI_SETTINGS } from '../../../constants';
import { autoInterval } from '../buckets/_interval_options';
import { getCalculateAutoTimeExpression } from './calculate_auto_time_expression';

const config: Record<string, unknown> = {
  [UI_SETTINGS.HISTOGRAM_MAX_BARS]: 1000,
  [UI_SETTINGS.HISTOGRAM_BAR_TARGET]: 100,
  dateFormat: 'YYYY-MM-DD',
  'dateFormat:scaled': [],
  [UI_SETTINGS.DATEFORMAT_TZ]: 'Asia/Kolkata',
};

const calculateAutoTimeExpression = getCalculateAutoTimeExpression((key) => config[key]);

// 100 hours minus 1 ms from a UTC hour: 100 hourly buckets in UTC, but 101 in Asia/Kolkata, where
// hours start at half past the UTC hour.
const range = { from: '2024-01-01T00:00:00.000Z', to: '2024-01-05T03:59:59.999Z' };

describe('calculateAutoTimeExpression', () => {
  it('picks the interval in dateFormat:tz by default', () => {
    expect(calculateAutoTimeExpression(range)).toBe('3h');
  });

  it('picks the interval in the time zone of the histogram when one is passed', () => {
    expect(calculateAutoTimeExpression(range, autoInterval, true, 'UTC')).toBe('1h');
  });
});
