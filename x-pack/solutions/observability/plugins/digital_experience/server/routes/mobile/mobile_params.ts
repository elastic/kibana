/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { z } from '@kbn/zod/v4';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { MAX_SCREEN_NAME_LENGTH } from '../../../common/filter_lengths';
import { MAX_CRASH_FINGERPRINT_LENGTH } from '../../../common/mobile/crash_fingerprint';
import { CRASH_GROUP_KINDS } from '../../../common/mobile/crash_groups';
import type { MobilePanelFilters } from '../../../common/mobile/filters';
import { mobileFiltersParam } from '../../../common/mobile/mobile_filters';
import {
  START_AFTER_END_ISSUE,
  filtersParam,
  isStartBeforeEnd,
  kueryParam,
  serviceNameParam,
  timeRangeQuery,
  timeRangeShape,
  timeZoneShape,
} from '../params';
import type { MobileSummaryIndices } from '../../lib/mobile/summary_queries';

/**
 * The mobile application page's time range, filters and the tab's KQL query (over the fields of the
 * data it reads), the filters as one `filters` param (see `mobile_filters.ts`).
 */
export const mobileFiltersShape = () => ({
  ...timeRangeShape(),
  filters: filtersParam(mobileFiltersParam),
  /** Only what happened on this screen: the sessions that showed it, or the events on it. */
  screen: z.string().min(1).max(MAX_SCREEN_NAME_LENGTH).optional(),
  kuery: kueryParam(),
});

/** The application, the filters and the translated KQL query of a mobile route's params. */
export const toMobilePanelFilters = (
  serviceName: string,
  filters?: string,
  kuery?: estypes.QueryDslQueryContainer,
  screen?: string
): MobilePanelFilters => ({
  serviceName,
  filters: mobileFiltersParam.read(filters),
  ...(screen ? { screen } : {}),
  ...(kuery ? { kuery } : {}),
});

/** The path and query params of the mobile application page's routes. */
export const mobileFiltersParams = () =>
  z.object({
    path: z.object({ serviceName: serviceNameParam() }),
    query: z.object(mobileFiltersShape()).refine(isStartBeforeEnd, START_AFTER_END_ISSUE),
  });

/** The params of the mobile routes that read the time range alone, not the page's filters. */
export const mobileTimeRangeParams = () =>
  z.object({
    path: z.object({ serviceName: serviceNameParam() }),
    query: timeRangeQuery(),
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
  /** The mobile summaries the series reads, remote clusters' included. */
  indices: MobileSummaryIndices;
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

/** The params of a crash group's routes: the page's, what the tab groups and the group's fingerprint. */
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
      })
      .refine(isStartBeforeEnd, START_AFTER_END_ISSUE),
  });
};
