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
  it.each([
    ['1d', '2026-03-08T19:59:59.999-04:00', '2026-03-08T00:00Z', '2026-03-09T00:00Z'],
    ['1d', '2026-03-08T20:00-04:00', '2026-03-09T00:00Z', '2026-03-10T00:00Z'],
    ['1w', '2026-03-29T23:59:59.999Z', '2026-03-23T00:00Z', '2026-03-30T00:00Z'],
    ['1w', '2026-03-30T00:00Z', '2026-03-30T00:00Z', '2026-04-06T00:00Z'],
    ['1w', '2026-01-01T12:00Z', '2025-12-29T00:00Z', '2026-01-05T00:00Z'],
    ['6h', '2026-01-01T00:00+05:45', '2025-12-31T18:00Z', '2026-01-01T00:00Z'],
    ['15m', '2026-01-01T00:15Z', '2026-01-01T00:15Z', '2026-01-01T00:30Z'],
    ['60000ms', '2026-01-01T00:01Z', '2026-01-01T00:01Z', '2026-01-01T00:02Z'],
    ['90s', '2026-01-01T00:02Z', '2026-01-01T00:01:30Z', '2026-01-01T00:03Z'],
    ['1h30m', '2026-01-01T04:29Z', '2026-01-01T03:00Z', '2026-01-01T04:30Z'],
  ])('aligns %s to UTC at %s', (window, now, start, resetsAt) => {
    expect(getQuotaWindow(window, new Date(now))).toEqual({
      start: new Date(start).toISOString(),
      resetsAt: new Date(resetsAt).toISOString(),
    });
  });

  it.each(['30s', '24h'])('rejects the invalid window %s', (window) => {
    expect(() => getQuotaWindow(window, new Date())).toThrow('Invalid quota window');
  });
});
