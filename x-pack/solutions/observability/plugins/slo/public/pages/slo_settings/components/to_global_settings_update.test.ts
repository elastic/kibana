/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { GetSLOGlobalSettingsResponse } from '@kbn/slo-schema';
import { toGlobalSettingsFormValues, toGlobalSettingsUpdate } from './to_global_settings_update';

const stored: GetSLOGlobalSettingsResponse = {
  sliRetention: {
    enabled: true,
    periodDays: 400,
    updatedAt: '2026-11-20T10:00:00.000Z',
    effective: { enabled: true, periodDays: 400, source: 'settings' },
  },
  sliIndexRounding: { rounding: 'monthly', source: 'default', updatedAt: null, schedule: null },
};

describe('toGlobalSettingsFormValues', () => {
  it('returns the editable values of the stored settings', () => {
    expect(toGlobalSettingsFormValues(stored)).toEqual({
      sliRetention: { enabled: true, periodDays: 400 },
      sliIndexRounding: { rounding: 'monthly' },
    });
  });
});

describe('toGlobalSettingsUpdate', () => {
  const unchanged = toGlobalSettingsFormValues(stored);

  it('returns no block when nothing changed', () => {
    expect(toGlobalSettingsUpdate({ stored, next: unchanged })).toEqual({});
  });

  it('returns only the rounding when only the rounding changed', () => {
    expect(
      toGlobalSettingsUpdate({
        stored,
        next: { ...unchanged, sliIndexRounding: { rounding: 'weekly' } },
      })
    ).toEqual({ sliIndexRounding: { rounding: 'weekly' } });
  });

  it.each([
    { enabled: false, periodDays: 400 },
    { enabled: true, periodDays: 500 },
  ])('returns only the retention when only the retention changed to %p', (sliRetention) => {
    expect(toGlobalSettingsUpdate({ stored, next: { ...unchanged, sliRetention } })).toEqual({
      sliRetention,
    });
  });

  it('returns both blocks when both changed', () => {
    expect(
      toGlobalSettingsUpdate({
        stored,
        next: {
          sliRetention: { enabled: false, periodDays: 400 },
          sliIndexRounding: { rounding: 'daily' },
        },
      })
    ).toEqual({
      sliRetention: { enabled: false, periodDays: 400 },
      sliIndexRounding: { rounding: 'daily' },
    });
  });
});
