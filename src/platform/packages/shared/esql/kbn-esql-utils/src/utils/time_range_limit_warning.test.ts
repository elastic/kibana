/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getTimeRangeLimitPeriod, getTimeRangeLimitWarning } from './time_range_limit_warning';

const limitWarning =
  '299 Elasticsearch-9.3.0 "METRICS_INFO and TS_INFO are limited to the most recent [1d]"';
const defaultLimitWarning =
  '299 Elasticsearch-9.3.0 "No limit defined, adding default limit of [1000]"';

describe('time range limit warning', () => {
  it('reads the interval from the METRICS_INFO warning', () => {
    expect(getTimeRangeLimitPeriod(limitWarning)).toBe('1d');
    expect(getTimeRangeLimitPeriod(`${defaultLimitWarning}, ${limitWarning}`)).toBe('1d');
  });

  it('ignores a header that only has the default row-limit warning', () => {
    expect(getTimeRangeLimitPeriod(defaultLimitWarning)).toBeUndefined();
    expect(getTimeRangeLimitWarning(defaultLimitWarning)).toBeUndefined();
    expect(getTimeRangeLimitWarning(undefined)).toBeUndefined();
  });

  it('keeps the time-range warning and drops the default row-limit warning', () => {
    const warning = getTimeRangeLimitWarning(`${defaultLimitWarning}, ${limitWarning}`);

    expect(warning).toContain('limited to the most recent [1d]');
    expect(warning).not.toContain('No limit defined');
  });
});
