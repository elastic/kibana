/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { GetSLOGlobalSettingsResponse, PutSLOGlobalSettingsParams } from '@kbn/slo-schema';
import type { SliRetentionValue } from './needs_sli_retention_confirmation';

export type SliIndexRoundingValue = NonNullable<PutSLOGlobalSettingsParams['sliIndexRounding']>;

export interface GlobalSettingsFormValues {
  sliRetention: SliRetentionValue;
  sliIndexRounding: SliIndexRoundingValue;
}

export type GlobalSettingsUpdate = Partial<PutSLOGlobalSettingsParams>;

export const toGlobalSettingsFormValues = ({
  sliRetention: { enabled, periodDays },
  sliIndexRounding: { rounding },
}: GetSLOGlobalSettingsResponse): GlobalSettingsFormValues => ({
  sliRetention: { enabled, periodDays },
  sliIndexRounding: { rounding },
});

/** Returns the settings blocks whose value differs from the stored settings. */
export const toGlobalSettingsUpdate = ({
  stored,
  next: { sliRetention, sliIndexRounding },
}: {
  stored: GetSLOGlobalSettingsResponse;
  next: GlobalSettingsFormValues;
}): GlobalSettingsUpdate => {
  const isRetentionChanged =
    sliRetention.enabled !== stored.sliRetention.enabled ||
    sliRetention.periodDays !== stored.sliRetention.periodDays;
  const isRoundingChanged = sliIndexRounding.rounding !== stored.sliIndexRounding.rounding;

  return {
    ...(isRetentionChanged ? { sliRetention } : {}),
    ...(isRoundingChanged ? { sliIndexRounding } : {}),
  };
};
