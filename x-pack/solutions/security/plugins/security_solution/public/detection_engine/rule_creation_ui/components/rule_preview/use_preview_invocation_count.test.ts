/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment';
import { usePreviewInvocationCount } from './use_preview_invocation_count';

const timeframeEnd = moment('2026-01-01T01:00:00.000Z');
const timeframeStart = moment('2026-01-01T00:00:00.000Z');

describe('usePreviewInvocationCount', () => {
  it('adds the additional look-back time to the interval to get "from"', () => {
    const result = usePreviewInvocationCount({
      timeframeOptions: { timeframeStart, timeframeEnd, interval: '5m', lookback: '1m' },
    });

    expect(result).toEqual({ invocationCount: 12, interval: '5m', from: 'now-360s' });
  });

  it('returns no "from" when the look-back is the "from" of a rule with a custom "to"', () => {
    const result = usePreviewInvocationCount({
      timeframeOptions: { timeframeStart, timeframeEnd, interval: '5m', lookback: 'now-15m' },
    });

    expect(result).toEqual({ invocationCount: 12, interval: '5m', from: undefined });
  });
});
