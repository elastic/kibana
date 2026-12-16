/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import { CRASH_EVENTS, EVENT_EXCEPTION, SCREEN_LOAD_SPAN } from '../otel_data';
import { TOP_ROWS } from '../top_rows';
import type {
  MobileViewCrashes,
  MobileViewErrors,
  MobileViewLoadTime,
  MobileViewUsage,
} from '../types/mobile';
import { mobileDocuments } from './documents';
import { RESULT_COLUMNS, inValues, mobileColumn, resultColumn } from './fields';
import { mobilePanelQuery, withEnvironment, type MobilePanelFilters } from './filters';

/** Loads a screen needs before it is ranked among the slowest, so a few loads can't rank it. */
export const MOBILE_VIEWS_MIN_LOADS = 20;

/** The environment and the sources the Views queries read, the space's remote clusters' included. */
export interface MobileViewsOptions {
  environment?: string;
  logs: readonly string[];
  traces: readonly string[];
}

/** One row of a Views query. ES|QL drops a column that is null in every row. */
export interface MobileViewRow {
  [RESULT_COLUMNS.screen]: string;
  [RESULT_COLUMNS.loads]?: number | null;
  [RESULT_COLUMNS.users]?: number | null;
  [RESULT_COLUMNS.errors]?: number | null;
  [RESULT_COLUMNS.averageLoadMs]?: number | null;
  [RESULT_COLUMNS.crashes]?: number | null;
}

const screen = resultColumn('screen');
const loads = resultColumn('loads');

/** The app's documents on a screen in `indices`, filtered and in the environment. */
const onScreens = (
  filters: MobilePanelFilters,
  environment: string | undefined,
  indices: readonly string[]
): ComposerQuery =>
  withEnvironment(mobilePanelQuery(filters, mobileDocuments({ indices })), environment)
    .pipe`WHERE ${mobileColumn('screenName')} IS NOT NULL`;

const screenLoads = (filters: MobilePanelFilters, { environment, traces }: MobileViewsOptions) =>
  onScreens(filters, environment, traces)
    .pipe`WHERE ${mobileColumn('spanName')} == ${SCREEN_LOAD_SPAN}`;

/** Each load once: the SDKs' retried exports can store a span twice. */
const loadCount = () => esql.exp`COUNT_DISTINCT(${mobileColumn('spanId')})`;

/** The top rows by `rank`, ties by screen so the same screens make the cut on every read. */
const topScreens = (query: ComposerQuery, rank: keyof typeof RESULT_COLUMNS): ComposerQuery =>
  query.pipe`SORT ${resultColumn(rank)} DESC, ${screen}`.pipe`LIMIT ${TOP_ROWS}`;

/** Screen loads and the users who saw the screen, most loaded first. */
export const mobileViewsByUsageQuery = (
  filters: MobilePanelFilters,
  options: MobileViewsOptions
): ComposerQuery =>
  topScreens(
    screenLoads(filters, options).pipe`STATS
      ${loads} = ${loadCount()},
      ${resultColumn('users')} = COUNT_DISTINCT(${mobileColumn('installationId')})
      BY ${screen} = ${mobileColumn('screenName')}`,
    'loads'
  );

/** Handled errors per screen with the screen's loads, most errors first. */
export const mobileViewsByErrorsQuery = (
  filters: MobilePanelFilters,
  { environment, logs, traces }: MobileViewsOptions
): ComposerQuery => {
  const errors = resultColumn('errors');
  return topScreens(
    onScreens(filters, environment, [...traces, ...logs]).pipe`STATS
      ${errors} = COUNT(*) WHERE ${mobileColumn('eventName')} == ${EVENT_EXCEPTION},
      ${loads} = ${loadCount()} WHERE ${mobileColumn('spanName')} == ${SCREEN_LOAD_SPAN}
      BY ${screen} = ${mobileColumn('screenName')}`.pipe`WHERE ${errors} > 0`,
    'errors'
  );
};

/** The average load time per screen with at least `MOBILE_VIEWS_MIN_LOADS` loads, slowest first. */
export const mobileSlowestViewsQuery = (
  filters: MobilePanelFilters,
  options: MobileViewsOptions
): ComposerQuery => {
  const duration = mobileColumn('spanDuration');
  return topScreens(
    screenLoads(filters, options).pipe`WHERE ${duration} >= 0`.pipe`STATS
      ${loads} = ${loadCount()},
      ${resultColumn('averageLoadMs')} = AVG(${duration}) / 1000000.0
      BY ${screen} = ${mobileColumn('screenName')}`
      .pipe`WHERE ${loads} >= ${MOBILE_VIEWS_MIN_LOADS}`,
    'averageLoadMs'
  );
};

/** Crashes per screen, from the crash-time screen the crash records carry, most crashes first. */
export const mobileCrashesByViewQuery = (
  filters: MobilePanelFilters,
  { environment, logs }: MobileViewsOptions
): ComposerQuery => {
  const crashes = onScreens(filters, environment, logs)
    .pipe`WHERE ${inValues('eventName', CRASH_EVENTS)}`.pipe`STATS
      ${resultColumn('crashes')} = COUNT(*)
      BY ${screen} = ${mobileColumn('screenName')}`;
  return topScreens(crashes, 'crashes');
};

export const toMobileViewUsage = (row: MobileViewRow): MobileViewUsage => ({
  screen: row[RESULT_COLUMNS.screen],
  loads: row[RESULT_COLUMNS.loads] ?? 0,
  users: row[RESULT_COLUMNS.users] ?? 0,
});

/** A screen's errors; its error rate is `null` when it has no loads. */
export const toMobileViewErrors = (row: MobileViewRow): MobileViewErrors => {
  const errors = row[RESULT_COLUMNS.errors] ?? 0;
  const screenLoadCount = row[RESULT_COLUMNS.loads] ?? 0;
  return {
    screen: row[RESULT_COLUMNS.screen],
    errors,
    loads: screenLoadCount,
    // Not clamped as `shareOf` does: a screen can have more errors than loads.
    errorRate: screenLoadCount > 0 ? errors / screenLoadCount : null,
  };
};

export const toMobileViewLoadTime = (row: MobileViewRow): MobileViewLoadTime => ({
  screen: row[RESULT_COLUMNS.screen],
  loads: row[RESULT_COLUMNS.loads] ?? 0,
  averageLoadTimeMs: row[RESULT_COLUMNS.averageLoadMs] ?? 0,
});

export const toMobileViewCrashes = (row: MobileViewRow): MobileViewCrashes => ({
  screen: row[RESULT_COLUMNS.screen],
  crashes: row[RESULT_COLUMNS.crashes] ?? 0,
});
