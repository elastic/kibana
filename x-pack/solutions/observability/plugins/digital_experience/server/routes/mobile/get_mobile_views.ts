/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComposerQuery } from '@elastic/esql';
import type { Logger } from '@kbn/core/server';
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
import type { MobileViewsResponse, MobileViewsTable } from '../../../common/types/mobile';
import { describeError } from '../../lib/helpers/errors';
import { runEsql, timeFilter } from '../../lib/esql';
import type { MobileSeriesSearch } from './mobile_params';

/**
 * The four tables of the Views section, each read on its own from the raw OTel events. The queries
 * apply the page's filters and the environment; the tab's KQL query is on the session summaries'
 * fields, so it doesn't apply. A failed table is left empty and listed, so the others still show.
 */
export const getMobileViews = async ({
  esClient,
  indices,
  filters,
  start,
  end,
  environment,
  logger,
}: MobileSeriesSearch & { logger: Logger }): Promise<Omit<MobileViewsResponse, 'isPartial'>> => {
  const options: MobileViewsOptions = {
    environment,
    logs: toSources(indices.logs),
    traces: toSources(indices.traces),
  };
  const filter = timeFilter(start, end, undefined);
  const tables: Array<[MobileViewsTable, string, ComposerQuery]> = [
    ['byUsage', 'get_mobile_views_by_usage', mobileViewsByUsageQuery(filters, options)],
    ['byErrors', 'get_mobile_views_by_errors', mobileViewsByErrorsQuery(filters, options)],
    ['slowest', 'get_mobile_slowest_views', mobileSlowestViewsQuery(filters, options)],
    ['crashes', 'get_mobile_crashes_by_view', mobileCrashesByViewQuery(filters, options)],
  ];
  const settled = await Promise.allSettled(
    tables.map(([, operationName, query]) =>
      runEsql<MobileViewRow>(esClient, operationName, query, filter)
    )
  );
  const rejected = settled.filter(
    (result): result is PromiseRejectedResult => result.status === 'rejected'
  );
  if (rejected.length === tables.length) {
    throw rejected[0].reason;
  }
  const rowsOf = (index: number): MobileViewRow[] => {
    const result = settled[index];
    if (result.status === 'fulfilled') {
      return result.value;
    }
    logger.warn(
      `Could not read the mobile ${tables[index][0]} views: ${describeError(result.reason)}`
    );
    return [];
  };
  const [usage, errors, slowest, crashes] = tables.map((_, index) => rowsOf(index));
  return {
    byUsage: usage.map(toMobileViewUsage),
    byErrors: errors.map(toMobileViewErrors),
    slowest: slowest.map(toMobileViewLoadTime),
    crashes: crashes.map(toMobileViewCrashes),
    failedTables: tables.flatMap(([table], index) =>
      settled[index].status === 'rejected' ? [table] : []
    ),
  };
};
