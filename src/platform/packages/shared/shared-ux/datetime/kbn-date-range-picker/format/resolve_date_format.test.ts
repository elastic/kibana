/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import moment from 'moment-timezone';

import { formatDateExactly, resolveDateFormat } from './resolve_date_format';

describe('resolveDateFormat', () => {
  it('returns undefined without a format', () => {
    expect(resolveDateFormat()).toBeUndefined();
    expect(resolveDateFormat('  ')).toBeUndefined();
  });

  it.each([
    ['DD.MM.YYYY HH:mm', 'DD.MM.YYYY HH:mm'],
    ['LLL', 'LLL'],
    ['DD.MM.YYYY', 'DD.MM.YYYY HH:mm'],
    ['DD.MM.YYYY [h]', 'DD.MM.YYYY [h] HH:mm'],
    ['L', 'L HH:mm'],
  ])('displays %s as %s, adding the time it lacks', (dateFormat, display) => {
    expect(resolveDateFormat(dateFormat)?.display).toBe(display);
  });

  it.each([
    ['YYYY-MM-DD HH:mm:ss.SSS', 'YYYY-MM-DD HH:mm:ss.SSS'],
    ['DD-MM-YYYY HH:mm:ss.SSS', 'DD-MM-YYYY HH:mm:ss.SSS'],
    ['YYYY-MM-DD HH:mm:ss,SSS', 'YYYY-MM-DD HH:mm:ss,SSS'],
    ['YYYY-MM-DD HH:mm:ss.SSSSSSSSS', 'YYYY-MM-DD HH:mm:ss.SSSSSSSSS'],
    ['DD/MM/YYYY HH:mm:ss', 'DD/MM/YYYY HH:mm:ss.SSS'],
    ['DD.MM.YYYY HH:mm', 'DD.MM.YYYY HH:mm:ss.SSS'],
    ['DD.MM.YY HH:mm', 'DD.MM.YY HH:mm:ss.SSS'],
    ['DD.MM.YYYY', 'DD.MM.YYYY HH:mm:ss.SSS'],
    ['D/M/YYYY h:mm A', 'D/M/YYYY h:mm:ss.SSS A'],
    ['YYYY-MM-DDTHH:mmZ', 'YYYY-MM-DDTHH:mm:ss.SSSZ'],
    ['YYYYMMDD HHmmss', 'YYYYMMDD HHmmss.SSS'],
    ['dddd, MMMM Do YYYY, HH:mm:ss', 'dddd, MMMM Do YYYY, HH:mm:ss.SSS'],
    ['DD.MM.YYYY [um] HH:mm [Uhr]', 'DD.MM.YYYY [um] HH:mm:ss.SSS [Uhr]'],
    ['LLL', 'MMMM D, YYYY h:mm:ss.SSS A'],
    ['L', 'MM/DD/YYYY HH:mm:ss.SSS'],
  ])('extends %s to %s for input', (dateFormat, input) => {
    expect(resolveDateFormat(dateFormat)?.input).toBe(input);
  });

  it.each([
    ['no year', 'MMM D HH:mm'],
    ['12-hour clock without AM/PM', 'DD.MM.YYYY hh:mm'],
    ['time only', 'HH:mm'],
    ['hours without minutes', 'YYYY-MM-DD HH'],
    ['quarter', 'YYYY-[Q]Q'],
    ['no tokens', '[date]'],
  ])('rejects a format that cannot carry a date exactly: %s', (_, dateFormat) => {
    expect(resolveDateFormat(dateFormat)).toBeUndefined();
  });

  it('rejects a 12-hour clock without AM/PM when moment uses another time zone than the browser', () => {
    moment.tz.setDefault('America/Los_Angeles');

    try {
      expect(resolveDateFormat('DD/MM/YYYY hh:mm')).toBeUndefined();
    } finally {
      moment.tz.setDefault();
    }
  });

  it.each([
    [
      'DD-MM-YYYY HH:mm:ss.SSS',
      ['DD-MM-YYYY HH:mm:ss.SSS', 'DD-MM-YYYY HH:mm:ss', 'DD-MM-YYYY HH:mm', 'DD-MM-YYYY'],
    ],
    [
      'DD.MM.YYYY',
      ['DD.MM.YYYY HH:mm:ss.SSS', 'DD.MM.YYYY HH:mm:ss', 'DD.MM.YYYY HH:mm', 'DD.MM.YYYY'],
    ],
    [
      'D/M/YYYY h:mm A',
      ['D/M/YYYY h:mm:ss.SSS A', 'D/M/YYYY h:mm:ss A', 'D/M/YYYY h:mm A', 'D/M/YYYY'],
    ],
    [
      'YYYY-MM-DDTHH:mm:ss.SSSZ',
      ['YYYY-MM-DDTHH:mm:ss.SSSZ', 'YYYY-MM-DDTHH:mm:ssZ', 'YYYY-MM-DDTHH:mmZ', 'YYYY-MM-DD'],
    ],
    [
      'DD.MM.YYYY [um] HH:mm [Uhr]',
      [
        'DD.MM.YYYY [um] HH:mm:ss.SSS [Uhr]',
        'DD.MM.YYYY [um] HH:mm:ss [Uhr]',
        'DD.MM.YYYY [um] HH:mm [Uhr]',
        'DD.MM.YYYY',
      ],
    ],
    ['HH:mm DD.MM.YYYY', ['HH:mm:ss.SSS DD.MM.YYYY', 'HH:mm:ss DD.MM.YYYY', 'HH:mm DD.MM.YYYY']],
  ])('accepts shorter versions of %s when parsing', (dateFormat, parseFormats) => {
    expect(resolveDateFormat(dateFormat)?.parseFormats).toEqual(parseFormats);
  });

  it('resolves a format with many escaped brackets before the time quickly', () => {
    const brackets = '[[a]'.repeat(26);
    const startedAt = performance.now();
    const resolved = resolveDateFormat(`DD.MM.YYYY ${brackets}D HH:mm`);

    expect(performance.now() - startedAt).toBeLessThan(1000);
    expect(resolved?.parseFormats).toContain(`DD.MM.YYYY ${brackets}D`);
  });

  it.each([
    ['DD.MM.YYYY', new Date(2026, 9, 19, 14, 30)],
    ['DD.MM.YY HH:mm', new Date(2026, 9, 19, 14, 30)],
    ['D/M/YYYY h:mm A', new Date(2026, 9, 19, 14, 30)],
    ['DD.MM.YYYY [um] HH:mm [Uhr]', new Date(2026, 9, 19, 14, 30)],
    ['LLL', new Date(2026, 9, 19, 14, 30)],
  ])('parses a date written in %s as written', (dateFormat, expected) => {
    const resolved = resolveDateFormat(dateFormat);
    const text = moment(new Date(2026, 9, 19, 14, 30, 15, 123)).format(resolved?.display ?? '');

    expect(moment(text, resolved?.parseFormats, true).toDate()).toEqual(expected);
  });

  it('writes input text that reads back to the same instant', () => {
    const date = new Date(2026, 9, 19, 23, 59, 59, 999);
    const input = resolveDateFormat('DD.MM.YYYY')?.input ?? '';

    expect(moment(moment(date).format(input), input, true).valueOf()).toBe(date.getTime());
  });
});

describe('formatDateExactly', () => {
  it.each([
    ['MM/DD/YYYY hh:mm A', new Date(2026, 11, 1, 14, 30), '12/01/2026 02:30 PM'],
    ['MM/DD/YYYY hh:mm A', new Date(2026, 11, 1, 23, 59, 59, 999), '12/01/2026 11:59:59.999 PM'],
    ['DD.MM.YYYY', new Date(2026, 11, 1), '01.12.2026 00:00'],
    ['DD.MM.YYYY', new Date(2026, 11, 1, 9, 0, 15), '01.12.2026 09:00:15.000'],
    ['LLL', new Date(2026, 11, 1, 14, 30), 'December 1, 2026 2:30 PM'],
    ['LLL', new Date(2026, 11, 1, 14, 30, 15), 'December 1, 2026 2:30:15.000 PM'],
  ])('writes a date in %s, with seconds only when it has them', (dateFormat, date, text) => {
    const resolved = resolveDateFormat(dateFormat);
    if (!resolved) throw new Error(`${dateFormat} should resolve`);

    expect(formatDateExactly(date, resolved)).toBe(text);
  });
});
