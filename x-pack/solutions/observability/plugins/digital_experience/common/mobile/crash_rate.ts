/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import type { ESQLAstExpression } from '@elastic/esql/types';
import { pick } from 'lodash';
import { partitionFilterValues } from '../filter_values';
import { CRASH_EVENTS } from '../otel_data';
import { reportOsVersion, reportRelease } from './crash_fingerprint';
import { SENT_LATE } from './crash_time';
import type { RESULT_COLUMNS } from './fields';
import { inValues, mobileColumn, nonEmptyOr, resultColumn } from './fields';
import {
  MOBILE_FILTER_VALUES,
  hasOwnOsMajorVersion,
  mobilePanelQuery,
  osMajorVersion,
  withMobileFilters,
  type MobilePanelFilters,
} from './filters';
import { omitMobileFilters, type MobileFilterName, type MobileFilters } from './mobile_filters';
import { shareOf } from './series';

/**
 * The filters on what crashed, which an EDOT iOS report's own lines tell: it is sent with the
 * resource of the next launch, which may run an update of the app or the OS.
 */
export const CRASHED_FILTER_NAMES = [
  'release',
  'osVersion',
] as const satisfies readonly MobileFilterName[];

/** Whether a document is an on-time crash reported by EDOT Android or EDOT iOS. */
export const isCrashEvent = (): ESQLAstExpression =>
  esql.exp`${inValues('eventName', CRASH_EVENTS)} AND NOT COALESCE(${esql.exp(SENT_LATE)}, false)`;

const isCrashEventName = (): ESQLAstExpression =>
  esql.exp`COALESCE(${inValues('eventName', CRASH_EVENTS)}, false)`;

/** The release in a crash's EDOT iOS report: `NULL` for any other document, empty without one. */
const crashReportRelease = (isCrash: ESQLAstExpression): ESQLAstExpression =>
  esql.exp`CASE(${isCrash}, ${reportRelease()}, NULL)`;

/** The OS version in a crash's EDOT iOS report, as `crashReportRelease` reads its release. */
const crashReportOsVersion = (isCrash: ESQLAstExpression): ESQLAstExpression =>
  esql.exp`CASE(${isCrash}, ${reportOsVersion()}, NULL)`;

/**
 * `query`'s documents on an included release and OS version, and every crash: on the indexed
 * fields, so Lucene can filter them, while an EDOT iOS report can come from a later release or OS
 * than the one that crashed, so the attribution after it decides.
 */
const withIncludedOrCrashes = (
  query: ComposerQuery,
  { release = [], osVersion = [] }: Pick<MobileFilters, 'release' | 'osVersion'>
): ComposerQuery => {
  const releases = partitionFilterValues(release).include;
  const ownOsVersion = hasOwnOsMajorVersion(partitionFilterValues(osVersion).include);
  const included = [
    ...(releases.length > 0 ? [inValues('serviceVersion', releases)] : []),
    ...(ownOsVersion ? [ownOsVersion] : []),
  ];
  if (included.length === 0) {
    return query;
  }
  const allIncluded = included.reduce((all, condition) => esql.exp`(${all}) AND (${condition})`);
  return query.pipe`WHERE (${allIncluded}) OR ${inValues('eventName', CRASH_EVENTS)}`;
};

/**
 * The panel documents of `filters`, as sent, with the release and OS version filters on what
 * crashed, as the session summaries attribute a crash: a crash by the release and OS version in its
 * EDOT iOS report, any other document by its own. For Discover, which shows the documents' own
 * fields and dates them at their `@timestamp`, and for the Views section's crashes per screen.
 */
export const mobilePanelCrashedQuery = (
  { serviceName, filters = {} }: MobilePanelFilters,
  source?: ComposerQuery
): ComposerQuery => {
  const crashedFilters = pick(filters, CRASHED_FILTER_NAMES);
  const documents = mobilePanelQuery(
    { serviceName, filters: omitMobileFilters(filters, CRASHED_FILTER_NAMES) },
    source
  );
  if (Object.keys(crashedFilters).length === 0) {
    return documents;
  }
  const crashRelease = resultColumn('crashRelease');
  const crashOsVersion = resultColumn('crashOsVersion');
  const isCrash = resultColumn('isCrash');
  const attributed = withIncludedOrCrashes(documents, crashedFilters)
    .pipe`EVAL ${isCrash} = ${isCrashEventName()}`
    .pipe`EVAL ${crashRelease} = ${crashReportRelease(isCrash)},
      ${crashOsVersion} = ${crashReportOsVersion(isCrash)}`.pipe`EVAL
      ${crashRelease} = ${nonEmptyOr(
        crashRelease,
        esql.exp`TO_STRING(${mobileColumn('serviceVersion')})`
      )},
      ${crashOsVersion} = ${nonEmptyOr(crashOsVersion, mobileColumn('osVersion'))}`;
  return withMobileFilters(attributed, crashedFilters, {
    ...MOBILE_FILTER_VALUES,
    release: () => crashRelease,
    osVersion: () => osMajorVersion(crashOsVersion),
  }).pipe`DROP ${isCrash}, ${crashRelease}, ${crashOsVersion}`;
};

export interface CrashRateSeriesRow {
  [RESULT_COLUMNS.bucket]: string;
  [RESULT_COLUMNS.sessions]?: number;
  [RESULT_COLUMNS.crashedSessions]?: number;
}

/** Share of sessions with a crash, clamped to [0, 1] for `COUNT_DISTINCT` estimates; `null` without sessions. */
export const crashRateOf = (sessions: number, crashedSessions: number): number | null =>
  shareOf(sessions, crashedSessions);

/** Share without a crash, clamped to [0, 1] for `COUNT_DISTINCT` estimates; `null` without a denominator. */
export const crashFreeShareOf = (total: number, crashed: number): number | null => {
  const rate = crashRateOf(total, crashed);
  return rate === null ? null : 1 - rate;
};
