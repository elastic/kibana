/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { toSources, type DigitalExperienceIndices } from '../../../common/indices';
import { mobileDocuments } from '../../../common/mobile/documents';
import {
  MOBILE_FIELDS,
  RESULT_COLUMNS,
  inValues,
  mobileColumn,
} from '../../../common/mobile/fields';
import {
  mobilePanelQuery,
  withEnvironment,
  type MobilePanelFilters,
} from '../../../common/mobile/filters';
import {
  MOBILE_VIEWS_LIMIT,
  MOBILE_VIEWS_MIN_LOADS,
  type MobileViewsResponse,
} from '../../../common/mobile/views';
import { CRASH_EVENTS, EVENT_EXCEPTION, SCREEN_LOAD_SPAN } from '../../../common/otel_data';
import { runEsql, timeFilter } from '../../lib/esql';

export interface MobileViewsSearch {
  esClient: TracedElasticsearchClient;
  /** The sources of the logs and traces, the space's remote clusters' included. */
  indices: Pick<DigitalExperienceIndices, 'logs' | 'traces'>;
  /** The page's filters; `screen` narrows the tables to the events on that screen. */
  filters: MobilePanelFilters;
  start: number;
  end: number;
  environment?: string;
}

/** What the queries read: the filters, the environment and the sources of the logs and traces. */
export interface MobileViewsQueryOptions {
  filters: MobilePanelFilters;
  environment?: string;
  logs: readonly string[];
  traces: readonly string[];
}

interface ViewsRow {
  [RESULT_COLUMNS.screen]: string;
  [RESULT_COLUMNS.loads]?: number | null;
  [RESULT_COLUMNS.users]?: number | null;
  [RESULT_COLUMNS.errors]?: number | null;
  [RESULT_COLUMNS.errorRate]?: number | null;
  [RESULT_COLUMNS.averageLoadMs]?: number | null;
  [RESULT_COLUMNS.crashes]?: number | null;
}

/** A field as a column name in a query written as text. */
const field = (name: keyof typeof MOBILE_FIELDS): string => `\`${MOBILE_FIELDS[name]}\``;

/** The documents on a screen, narrowed by the page's filters (the screen included) and environment. */
const onScreens = (
  { filters, environment }: MobileViewsQueryOptions,
  indices: readonly string[]
): ComposerQuery =>
  withEnvironment(mobilePanelQuery(filters, mobileDocuments({ indices })), environment)
    .pipe`WHERE ${mobileColumn('screenName')} IS NOT NULL`;

const screenLoads = (options: MobileViewsQueryOptions): ComposerQuery =>
  onScreens(options, options.traces).pipe`WHERE ${mobileColumn('spanName')} == ${SCREEN_LOAD_SPAN}`;

const { screen: SCREEN, loads: LOADS, users: USERS, errors: ERRORS } = RESULT_COLUMNS;
const { errorRate: ERROR_RATE, averageLoadMs: AVERAGE_LOAD, crashes: CRASHES } = RESULT_COLUMNS;

const BY_SCREEN = `BY ${SCREEN} = ${field('screenName')}`;

/** Each span once: the SDKs' retried exports can store a span twice. */
const LOAD_COUNT = `COUNT_DISTINCT(${field('spanId')})`;

/** Screen loads and the users who saw the screen, most loaded first. */
export const mobileViewsByUsageQuery = (options: MobileViewsQueryOptions): ComposerQuery =>
  screenLoads(options)
    .pipe(
      `STATS ${LOADS} = ${LOAD_COUNT}, ${USERS} = COUNT_DISTINCT(${field('installationId')}) ${BY_SCREEN}`
    )
    .pipe(`SORT ${LOADS} DESC, ${SCREEN}`)
    .pipe`LIMIT ${MOBILE_VIEWS_LIMIT}`;

/**
 * Handled errors per screen with the screen's loads, most errors first. The rate, errors ÷ loads,
 * is left out for a screen without loads.
 */
export const mobileViewsByErrorsQuery = (options: MobileViewsQueryOptions): ComposerQuery =>
  onScreens(options, [...options.traces, ...options.logs])
    .pipe(
      `STATS ${ERRORS} = COUNT(*) WHERE ${field('eventName')} == "${EVENT_EXCEPTION}",
        ${LOADS} = ${LOAD_COUNT} WHERE ${field('spanName')} == "${SCREEN_LOAD_SPAN}"
        ${BY_SCREEN}`
    )
    .pipe(`WHERE ${ERRORS} > 0`)
    .pipe(`EVAL ${ERROR_RATE} = CASE(${LOADS} > 0, TO_DOUBLE(${ERRORS}) / ${LOADS}, NULL)`)
    .pipe(`SORT ${ERRORS} DESC, ${SCREEN}`)
    .pipe`LIMIT ${MOBILE_VIEWS_LIMIT}`;

/** The average load time per screen with at least `MOBILE_VIEWS_MIN_LOADS` loads, slowest first. */
export const mobileSlowestViewsQuery = (options: MobileViewsQueryOptions): ComposerQuery =>
  screenLoads(options)
    .pipe(`WHERE ${field('spanDuration')} >= 0`)
    .pipe(
      `STATS ${LOADS} = ${LOAD_COUNT}, ${AVERAGE_LOAD} = AVG(${field('spanDuration')}) / 1000000.0 ${BY_SCREEN}`
    )
    .pipe(`WHERE ${LOADS} >= ${MOBILE_VIEWS_MIN_LOADS}`)
    .pipe(`SORT ${AVERAGE_LOAD} DESC, ${SCREEN}`)
    .pipe`LIMIT ${MOBILE_VIEWS_LIMIT}`;

/** Crashes per screen, from the crash-time screen the crash records carry, most crashes first. */
export const mobileCrashesByViewQuery = (options: MobileViewsQueryOptions): ComposerQuery =>
  onScreens(options, options.logs)
    .pipe`WHERE ${inValues('eventName', CRASH_EVENTS)}`
    .pipe(`STATS ${CRASHES} = COUNT(*) ${BY_SCREEN}`)
    .pipe(`SORT ${CRASHES} DESC, ${SCREEN}`)
    .pipe`LIMIT ${MOBILE_VIEWS_LIMIT}`;

const rate = (value: number | null | undefined): { errorRate?: number } =>
  value === null || value === undefined ? {} : { errorRate: value };

/** The four tables of the Views section, each read on its own from the raw OTel indices. */
export const getMobileViews = async ({
  esClient,
  indices,
  filters,
  start,
  end,
  environment,
}: MobileViewsSearch): Promise<MobileViewsResponse> => {
  const options: MobileViewsQueryOptions = {
    filters,
    environment,
    logs: toSources(indices.logs),
    traces: toSources(indices.traces),
  };
  // The environment is applied by the queries, like the Network tab's
  const filter = timeFilter(start, end, undefined);
  const [usage, errors, slowest, crashes] = await Promise.all([
    runEsql<ViewsRow>(esClient, 'get_mobile_views_by_usage', mobileViewsByUsageQuery(options), filter),
    runEsql<ViewsRow>(
      esClient,
      'get_mobile_views_by_errors',
      mobileViewsByErrorsQuery(options),
      filter
    ),
    runEsql<ViewsRow>(esClient, 'get_mobile_slowest_views', mobileSlowestViewsQuery(options), filter),
    runEsql<ViewsRow>(
      esClient,
      'get_mobile_crashes_by_view',
      mobileCrashesByViewQuery(options),
      filter
    ),
  ]);
  return {
    byUsage: usage.map((row) => ({
      screen: row[SCREEN],
      loads: row[LOADS] ?? 0,
      users: row[USERS] ?? 0,
    })),
    byErrors: errors.map((row) => ({
      screen: row[SCREEN],
      errors: row[ERRORS] ?? 0,
      ...rate(row[ERROR_RATE]),
    })),
    slowest: slowest.map((row) => ({
      screen: row[SCREEN],
      loads: row[LOADS] ?? 0,
      averageLoadTimeMs: row[AVERAGE_LOAD] ?? 0,
    })),
    crashes: crashes.map((row) => ({ screen: row[SCREEN], crashes: row[CRASHES] ?? 0 })),
  };
};

// Keeps `esql` in the bundle's imports for the tagged templates above.
void esql;
