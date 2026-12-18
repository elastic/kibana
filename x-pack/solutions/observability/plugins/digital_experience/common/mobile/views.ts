/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import type { ESQLAstExpression } from '@elastic/esql/types';
import { EVENT_EXCEPTION, SCREEN_LOAD_SPAN } from '../otel_data';
import { TOP_ROWS } from '../top_rows';
import type {
  MobileViewCrashes,
  MobileViewErrors,
  MobileViewLoadTime,
  MobileViewUsage,
} from '../types/mobile';
import { isCrashEvent, mobilePanelCrashedQuery } from './crash_rate';
import { CRASH_TIME } from './crash_time';
import { mobileDocuments } from './documents';
import { RESULT_COLUMNS, mobileColumn, resultColumn } from './fields';
import { mobilePanelQuery, withEnvironment, type MobilePanelFilters } from './filters';

/** The highest `COUNT_DISTINCT` precision, the closest its estimate gets. */
const MAX_COUNT_DISTINCT_PRECISION = 40000;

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

/** `documents` on a screen, in the environment. */
const onScreens = (documents: ComposerQuery, environment: string | undefined): ComposerQuery =>
  withEnvironment(documents, environment).pipe`WHERE ${mobileColumn('screenName')} IS NOT NULL`;

/** The app's documents in `indices`, filtered. */
const panelDocuments = (filters: MobilePanelFilters, indices: readonly string[]): ComposerQuery =>
  mobilePanelQuery(filters, mobileDocuments({ indices }));

const screenLoads = (filters: MobilePanelFilters, { environment, traces }: MobileViewsOptions) =>
  onScreens(panelDocuments(filters, traces), environment)
    .pipe`WHERE ${mobileColumn('spanName')} == ${SCREEN_LOAD_SPAN}`;

/** The top rows by `rank`, ties by screen so the same screens make the cut on every read. */
const topScreens = (query: ComposerQuery, rank: keyof typeof RESULT_COLUMNS): ComposerQuery =>
  query.pipe`SORT ${resultColumn(rank)} DESC, ${screen}`.pipe`LIMIT ${TOP_ROWS}`;

/**
 * A screen's loads, each once though a retried export can store its span twice. An estimate, within
 * about 0.2% of the exact count, but the same in every table, which count the same spans. In one
 * pass, rather than one group per load, as the Overview reads it on every change.
 */
const loadCount = (): ESQLAstExpression =>
  esql.exp`COUNT_DISTINCT(${mobileColumn('spanId')}, ${MAX_COUNT_DISTINCT_PRECISION})`;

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
  const isError = esql.exp`${mobileColumn('eventName')} == ${EVENT_EXCEPTION}`;
  const isLoad = esql.exp`${mobileColumn('spanName')} == ${SCREEN_LOAD_SPAN}`;
  // Only the errors and loads, on indexed fields that Lucene filters, not every event on a screen.
  return topScreens(
    onScreens(panelDocuments(filters, [...traces, ...logs]), environment)
      .pipe`WHERE ${isError} OR ${isLoad}`.pipe`STATS
      ${errors} = COUNT(*) WHERE ${isError},
      ${loads} = ${loadCount()} WHERE ${isLoad}
      BY ${screen} = ${mobileColumn('screenName')}`.pipe`WHERE ${errors} > 0`,
    'errors'
  );
};

/**
 * The average load time per screen with at least `MOBILE_VIEWS_MIN_LOADS` loads, slowest first. A
 * load stored twice weighs twice in the average, which spares grouping by load for a rare retry.
 */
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

/**
 * Crashes per screen, from the crash-time screen the crash records carry, most crashes first. The
 * release and OS version filters match what crashed, as on the Crashes tab, which also leaves out the
 * EDOT iOS crashes sent too late. Dated by when they happened, as the Crashes tab: EDOT iOS sends a
 * crash on the next launch, so the source window reads `CRASH_DELAY_MS` past `end`.
 */
export const mobileCrashesByViewQuery = (
  filters: MobilePanelFilters,
  { environment, logs }: MobileViewsOptions,
  { start, end }: { start: number; end: number }
): ComposerQuery => {
  const crashTime = esql.exp(CRASH_TIME);
  const crashes = onScreens(
    mobilePanelCrashedQuery(filters, mobileDocuments({ indices: logs })),
    environment
  ).pipe`WHERE ${isCrashEvent()}`.pipe`WHERE ${crashTime} >= TO_DATETIME(${{
    crashTimeStart: new Date(start).toISOString(),
  }}) AND ${crashTime} < TO_DATETIME(${{ crashTimeEnd: new Date(end).toISOString() }})`.pipe`STATS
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
