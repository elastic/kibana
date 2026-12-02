/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import {
  MAX_CRASH_FINGERPRINT_LENGTH,
  MAX_CRASH_TYPE_LENGTH,
} from '../../../common/mobile/crash_fingerprint';
import { CRASH_GROUP_KINDS } from '../../../common/mobile/crash_groups';
import type { MobilePanelFilters } from '../../../common/mobile/filters';
import { mobileFiltersParam } from '../../../common/mobile/mobile_filters';
import {
  START_AFTER_END_ISSUE,
  filtersParam,
  isStartBeforeEnd,
  serviceNameParam,
  timeRangeShape,
  timeZoneShape,
} from '../params';

/**
 * The mobile application page's time range and filters, the filters as one `filters` param (see
 * `mobile_filters.ts`).
 */
export const mobileFiltersShape = () => ({
  ...timeRangeShape(),
  filters: filtersParam(mobileFiltersParam),
});

/** The application and the filters of a mobile route's params. */
export const toMobilePanelFilters = (
  serviceName: string,
  filters?: string
): MobilePanelFilters => ({
  serviceName,
  filters: mobileFiltersParam.read(filters),
});

/** The path and query params of the mobile application page's routes. */
export const mobileFiltersParams = () =>
  z.object({
    path: z.object({ serviceName: serviceNameParam() }),
    query: z.object(mobileFiltersShape()).refine(isStartBeforeEnd, START_AFTER_END_ISSUE),
  });

/** The params of the mobile routes that bucket by time, in the user's time zone. */
export const mobileSeriesParams = () =>
  z.object({
    path: z.object({ serviceName: serviceNameParam() }),
    query: z
      .object({ ...mobileFiltersShape(), ...timeZoneShape() })
      .refine(isStartBeforeEnd, START_AFTER_END_ISSUE),
  });

/** Validated search inputs shared by mobile time-series handlers. */
export interface MobileSeriesSearch {
  esClient: TracedElasticsearchClient;
  filters: MobilePanelFilters;
  start: number;
  end: number;
  environment?: string;
  /** The time zone of the series' buckets. */
  timeZone: string;
}

/** Whether the Crashes tab groups crashes, the default, or freezes. */
const crashGroupKindShape = () => ({ kind: z.enum(CRASH_GROUP_KINDS).optional() });

/** The params of the Crashes tab's list: the page's, and what it groups. */
export const mobileCrashGroupsParams = () =>
  z.object({
    path: z.object({ serviceName: serviceNameParam() }),
    query: z
      .object({ ...mobileFiltersShape(), ...crashGroupKindShape() })
      .refine(isStartBeforeEnd, START_AFTER_END_ISSUE),
  });

/**
 * The params of a crash group's routes: the page's, what the tab groups, the group's fingerprint,
 * and its type when the app knows it, an empty one for none, so only the crashes of that type are
 * fingerprinted.
 */
export const mobileCrashGroupParams = () => {
  const { shape } = mobileFiltersParams();
  return z.object({
    path: shape.path.extend({
      fingerprint: z.string().min(1).max(MAX_CRASH_FINGERPRINT_LENGTH),
    }),
    query: z
      .object({
        ...mobileFiltersShape(),
        ...crashGroupKindShape(),
        crashType: z.string().max(MAX_CRASH_TYPE_LENGTH).optional(),
      })
      .refine(isStartBeforeEnd, START_AFTER_END_ISSUE),
  });
};
