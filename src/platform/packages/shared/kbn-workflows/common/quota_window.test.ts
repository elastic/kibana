/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getQuotaWindow } from './quota_window';

describe('getQuotaWindow', () => {
  it('starts a new window at the exact reset instant, in UTC by default', () => {
    expect(getQuotaWindow('15m', undefined, new Date('2026-01-01T00:15:00Z'))).toEqual({
      start: '2026-01-01T00:15:00.000Z',
      resetsAt: '2026-01-01T00:30:00.000Z',
    });
  });

  it('aligns sub-day windows to local midnight with a fractional hour offset', () => {
    expect(getQuotaWindow('6h', 'Asia/Kathmandu', new Date('2026-01-01T00:00:00Z'))).toEqual({
      start: '2025-12-31T18:15:00.000Z',
      resetsAt: '2026-01-01T00:15:00.000Z',
    });
  });

  it('resets on Monday at midnight across an ISO week with a clock change', () => {
    expect(getQuotaWindow('1w', 'Europe/Rome', new Date('2026-03-29T21:59:59Z'))).toEqual({
      start: '2026-03-22T23:00:00.000Z',
      resetsAt: '2026-03-29T22:00:00.000Z',
    });
  });

  it.each([
    ['1d', '2026-03-08T14:00Z', '2026-03-08T05:00Z', '2026-03-09T04:00Z'],
    ['1d', '2026-11-01T14:00Z', '2026-11-01T04:00Z', '2026-11-02T05:00Z'],
    ['6h', '2026-03-08T08:30Z', '2026-03-08T05:00Z', '2026-03-08T10:00Z'],
    ['6h', '2026-11-01T08:30Z', '2026-11-01T04:00Z', '2026-11-01T11:00Z'],
    // Each occurrence of 01:30 belongs to a separate hourly window.
    ['1h', '2026-11-01T05:30Z', '2026-11-01T05:00Z', '2026-11-01T06:00Z'],
    ['1h', '2026-11-01T06:30Z', '2026-11-01T06:00Z', '2026-11-01T07:00Z'],
  ])('aligns %s in New York at %s', (window, now, start, resetsAt) => {
    expect(getQuotaWindow(window, 'America/New_York', new Date(now))).toEqual({
      start: new Date(start).toISOString(),
      resetsAt: new Date(resetsAt).toISOString(),
    });
  });

  it('rejects invalid windows and time zones', () => {
    expect(() => getQuotaWindow('24h', undefined, new Date())).toThrow('Invalid quota window');
    expect(() => getQuotaWindow('1d', 'Invalid/Zone', new Date())).toThrow('Invalid IANA');
  });
});
