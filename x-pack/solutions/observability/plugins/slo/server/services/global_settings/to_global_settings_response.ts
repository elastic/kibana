/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { GetSLOGlobalSettingsResponse } from '@kbn/slo-schema';
import { getSLOGlobalSettingsResponseSchema } from '@kbn/slo-schema';
import type { SLOGlobalSettings, SliIndexRounding, SliRetention } from '../../domain/models';
import type { DatedSliIndexRounding } from '../../../common/constants';
import type { RoundingSchedule } from '../sli_rounding_schedule/rounding_schedule';
import { DEFAULT_SLI_RETENTION, getEffectiveSliRetention } from './get_effective_sli_retention';

// The default rounding until the resource installer computes it.
export const DEFAULT_SLI_INDEX_ROUNDING: Readonly<SliIndexRounding> = { rounding: 'monthly' };

const DATED_ROUNDING_NAMES: Readonly<Record<DatedSliIndexRounding, SliIndexRounding['rounding']>> =
  {
    M: 'monthly',
    w: 'weekly',
    d: 'daily',
  };

interface Params {
  stored: SLOGlobalSettings;
  override?: SliRetention;
  defaultRounding?: DatedSliIndexRounding;
  schedule?: RoundingSchedule;
}

/** Returns the stored global SLO settings (or their defaults) with the effective settings. */
export const toGlobalSettingsResponse = ({
  stored,
  override,
  defaultRounding,
  schedule,
}: Params): GetSLOGlobalSettingsResponse => {
  const { sliRetention, sliIndexRounding } = stored;
  const { enabled, periodDays } = sliRetention ?? DEFAULT_SLI_RETENTION;

  return getSLOGlobalSettingsResponseSchema.encode({
    sliRetention: {
      enabled,
      periodDays,
      updatedAt: sliRetention?.updatedAt ?? null,
      effective: getEffectiveSliRetention({ stored: sliRetention, override }),
    },
    sliIndexRounding: {
      ...(sliIndexRounding
        ? {
            rounding: sliIndexRounding.rounding,
            source: 'settings' as const,
            updatedAt: sliIndexRounding.updatedAt,
          }
        : {
            rounding: defaultRounding
              ? DATED_ROUNDING_NAMES[defaultRounding]
              : DEFAULT_SLI_INDEX_ROUNDING.rounding,
            source: 'default' as const,
            updatedAt: null,
          }),
      schedule:
        schedule?.map((segment) => ({
          from: segment.from === null ? null : new Date(segment.from),
          rounding:
            segment.rounding === 'legacy' ? 'legacy' : DATED_ROUNDING_NAMES[segment.rounding],
        })) ?? null,
    },
  });
};
