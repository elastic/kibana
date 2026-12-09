/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { GetSLOGlobalSettingsResponse } from '@kbn/slo-schema';
import { getSLOGlobalSettingsResponseSchema } from '@kbn/slo-schema';
import type { SLOGlobalSettings, SliIndexRounding, SliRetention } from '../../domain/models';
import type {
  RoundingSchedule,
  ScheduleRounding,
} from '../sli_rounding_schedule/rounding_schedule';
import { DEFAULT_SLI_RETENTION, getEffectiveSliRetention } from './get_effective_sli_retention';

export const DEFAULT_SLI_INDEX_ROUNDING: Readonly<SliIndexRounding> = { rounding: 'monthly' };

const DATED_ROUNDING_NAMES: Readonly<
  Record<Exclude<ScheduleRounding, 'legacy'>, SliIndexRounding['rounding']>
> = {
  M: 'monthly',
  w: 'weekly',
  d: 'daily',
};

/** The rounding Elastic applies when none is saved: the one the schedule currently ends with. */
const getAutomaticRounding = (schedule?: RoundingSchedule): SliIndexRounding => {
  const last = schedule?.[schedule.length - 1]?.rounding;
  return last && last !== 'legacy'
    ? { rounding: DATED_ROUNDING_NAMES[last] }
    : DEFAULT_SLI_INDEX_ROUNDING;
};

interface Params {
  stored: SLOGlobalSettings;
  override?: SliRetention;
  schedule?: RoundingSchedule;
}

/** Returns the stored global SLO settings (or their defaults) with the effective settings. */
export const toGlobalSettingsResponse = ({
  stored,
  override,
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
        : { ...getAutomaticRounding(schedule), source: 'default' as const, updatedAt: null }),
      schedule:
        schedule?.map((segment) => ({
          from: segment.from === null ? null : new Date(segment.from),
          rounding:
            segment.rounding === 'legacy' ? 'legacy' : DATED_ROUNDING_NAMES[segment.rounding],
        })) ?? null,
    },
  });
};
