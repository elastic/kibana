/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import moment from 'moment-timezone';
import { ianaTimeZone, ianaTimeZoneOrUtc } from '..';
import { fixedOffsetMs } from './time_zone';

describe('ianaTimeZone', () => {
  it('rejects Browser', () => {
    expect(() => ianaTimeZone('Browser')).toThrow();
  });
});

describe('ianaTimeZoneOrUtc', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('keeps a valid IANA id', () => {
    expect(ianaTimeZoneOrUtc('America/New_York')).toBe('America/New_York');
  });

  it('resolves Browser to the local IANA zone', () => {
    jest.spyOn(moment.tz, 'guess').mockReturnValue('America/Chicago');
    expect(ianaTimeZoneOrUtc('Browser')).toBe('America/Chicago');
  });

  it('falls back to UTC when Browser guess is not a valid IANA id', () => {
    jest.spyOn(moment.tz, 'guess').mockReturnValue('Not/AZone');
    expect(ianaTimeZoneOrUtc('Browser')).toBe('UTC');
  });

  it('falls back to UTC for empty, unknown, and missing ids', () => {
    expect(ianaTimeZoneOrUtc('UTC')).toBe('UTC');
    expect(ianaTimeZoneOrUtc('')).toBe('UTC');
    expect(ianaTimeZoneOrUtc('Not/AZone')).toBe('UTC');
    expect(ianaTimeZoneOrUtc(undefined)).toBe('UTC');
  });

  it('keeps a fixed UTC offset that Elasticsearch accepts', () => {
    expect(ianaTimeZoneOrUtc('+05:30')).toBe('+05:30');
    expect(ianaTimeZoneOrUtc('-08:00')).toBe('-08:00');
  });

  it('falls back to UTC for an offset beyond 18 hours or with invalid minutes', () => {
    expect(ianaTimeZoneOrUtc('+19:00')).toBe('UTC');
    expect(ianaTimeZoneOrUtc('+05:75')).toBe('UTC');
  });
});

describe('fixedOffsetMs', () => {
  it.each([
    ['+05:30', 5.5 * 36e5],
    ['+0530', 5.5 * 36e5],
    ['-08:00', -8 * 36e5],
    ['+5', 5 * 36e5],
    ['UTC+01:00', 36e5],
    ['GMT-03', -3 * 36e5],
    ['-00:00', 0],
    ['Z', 0],
    ['+18:00', 18 * 36e5],
  ])('reads %s', (id, expected) => {
    expect(fixedOffsetMs(id)).toBe(expected);
  });

  it.each(['UTC', 'Europe/Rome', '+18:01', '+05:60', '05:30', ''])('ignores %s', (id) => {
    expect(fixedOffsetMs(id)).toBeUndefined();
  });
});
