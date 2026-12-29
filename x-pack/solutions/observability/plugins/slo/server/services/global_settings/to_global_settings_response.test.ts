/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toGlobalSettingsResponse } from './to_global_settings_response';

const SAVED_AT = '2026-11-20T10:00:00.000Z';
const OVERRIDE = { enabled: true, periodDays: 200 };

describe('toGlobalSettingsResponse', () => {
  it.each([
    {
      name: 'S1: the default when nothing is stored or overridden',
      stored: {},
      override: undefined,
      expected: {
        enabled: false,
        periodDays: 365,
        updatedAt: null,
        effective: { enabled: false, periodDays: 365, source: 'default' },
      },
    },
    {
      name: 'S2: the stored value when not overridden',
      stored: { sliRetention: { enabled: true, periodDays: 200, updatedAt: new Date(SAVED_AT) } },
      override: undefined,
      expected: {
        enabled: true,
        periodDays: 200,
        updatedAt: SAVED_AT,
        effective: { enabled: true, periodDays: 200, source: 'settings' },
      },
    },
    {
      name: 'S3: the default with the override applied when nothing is stored',
      stored: {},
      override: OVERRIDE,
      expected: {
        enabled: false,
        periodDays: 365,
        updatedAt: null,
        effective: { enabled: true, periodDays: 200, source: 'config' },
      },
    },
    {
      name: 'S4: the stored value with the override applied',
      stored: { sliRetention: { enabled: false, periodDays: 400, updatedAt: new Date(SAVED_AT) } },
      override: OVERRIDE,
      expected: {
        enabled: false,
        periodDays: 400,
        updatedAt: SAVED_AT,
        effective: { enabled: true, periodDays: 200, source: 'config' },
      },
    },
    {
      name: 'S5: a stored value outside the current bounds',
      stored: { sliRetention: { enabled: true, periodDays: 30, updatedAt: new Date(SAVED_AT) } },
      override: undefined,
      expected: {
        enabled: true,
        periodDays: 30,
        updatedAt: SAVED_AT,
        effective: { enabled: true, periodDays: 30, source: 'settings' },
      },
    },
  ])('returns $name', ({ stored, override, expected }) => {
    expect(toGlobalSettingsResponse({ stored, override }).sliRetention).toEqual(expected);
  });

  it('returns the default SLI index rounding when nothing is stored', () => {
    expect(toGlobalSettingsResponse({ stored: {} }).sliIndexRounding).toEqual({
      rounding: 'monthly',
      source: 'default',
      updatedAt: null,
      schedule: null,
    });
  });

  it('returns the default rounding computed by the installer when nothing is stored', () => {
    expect(
      toGlobalSettingsResponse({
        stored: {},
        internal: { defaultRounding: 'd', roundingSchedule: [{ from: null, rounding: 'legacy' }] },
      }).sliIndexRounding
    ).toMatchObject({ rounding: 'daily', source: 'default', updatedAt: null });
  });

  it('returns the stored rounding over the default rounding computed by the installer', () => {
    expect(
      toGlobalSettingsResponse({
        stored: { sliIndexRounding: { rounding: 'weekly', updatedAt: new Date(SAVED_AT) } },
        internal: { defaultRounding: 'd' },
      }).sliIndexRounding
    ).toMatchObject({ rounding: 'weekly', source: 'settings', updatedAt: SAVED_AT });
  });

  it('returns the stored SLI index rounding', () => {
    expect(
      toGlobalSettingsResponse({
        stored: { sliIndexRounding: { rounding: 'daily', updatedAt: new Date(SAVED_AT) } },
      }).sliIndexRounding
    ).toEqual({
      rounding: 'daily',
      source: 'settings',
      updatedAt: SAVED_AT,
      schedule: null,
    });
  });

  it('returns the rounding schedule with the API rounding names', () => {
    expect(
      toGlobalSettingsResponse({
        stored: {},
        internal: {
          roundingSchedule: [
            { from: null, rounding: 'legacy' },
            { from: '2027-01-01T00:00:00.000Z', rounding: 'M' },
            { from: '2027-02-11T00:00:00.000Z', rounding: 'w' },
            { from: '2027-03-11T00:00:00.000Z', rounding: 'd' },
          ],
        },
      }).sliIndexRounding.schedule
    ).toEqual([
      { from: null, rounding: 'legacy' },
      { from: '2027-01-01T00:00:00.000Z', rounding: 'monthly' },
      { from: '2027-02-11T00:00:00.000Z', rounding: 'weekly' },
      { from: '2027-03-11T00:00:00.000Z', rounding: 'daily' },
    ]);
  });
});
