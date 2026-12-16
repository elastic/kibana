/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComposerQuery } from '@elastic/esql';
import { toSources } from '../../../common/indices';
import {
  mobileCrashesByViewQuery,
  mobileSlowestViewsQuery,
  mobileViewsByErrorsQuery,
  mobileViewsByUsageQuery,
  toMobileViewCrashes,
  toMobileViewErrors,
  toMobileViewLoadTime,
  toMobileViewUsage,
  type MobileViewRow,
  type MobileViewsOptions,
} from '../../../common/mobile/views';
import type { MobileViewsResponse } from '../../../common/types/mobile';
import { runEsql, timeFilter } from '../../lib/esql';
import type { MobileSeriesSearch } from './mobile_params';

/**
 * The four tables of the Views section, each read on its own from the raw OTel events. The queries
 * apply the page's filters and the environment; the tab's KQL query is on the session summaries'
 * fields, so it doesn't apply.
 */
export const getMobileViews = async ({
  esClient,
  indices,
  filters,
  start,
  end,
  environment,
}: MobileSeriesSearch): Promise<Omit<MobileViewsResponse, 'isPartial'>> => {
  const options: MobileViewsOptions = {
    environment,
    logs: toSources(indices.logs),
    traces: toSources(indices.traces),
  };
  const filter = timeFilter(start, end, undefined);
  const run = (operationName: string, query: ComposerQuery) =>
    runEsql<MobileViewRow>(esClient, operationName, query, filter);
  const [usage, errors, slowest, crashes] = await Promise.all([
    run('get_mobile_views_by_usage', mobileViewsByUsageQuery(filters, options)),
    run('get_mobile_views_by_errors', mobileViewsByErrorsQuery(filters, options)),
    run('get_mobile_slowest_views', mobileSlowestViewsQuery(filters, options)),
    run('get_mobile_crashes_by_view', mobileCrashesByViewQuery(filters, options)),
  ]);
  return {
    byUsage: usage.map(toMobileViewUsage),
    byErrors: errors.map(toMobileViewErrors),
    slowest: slowest.map(toMobileViewLoadTime),
    crashes: crashes.map(toMobileViewCrashes),
  };
};
