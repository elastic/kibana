/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import type { ESQLAstExpression } from '@elastic/esql/types';
import { mobileColumn, resultColumn, sessionsStat } from '../../../common/mobile/fields';
import { osMajorVersion } from '../../../common/mobile/filters';
import { withRelease } from '../../../common/mobile/releases';
import { NETWORK_TYPE_ROWS, OS_NAME_ROWS, OS_VERSION_ROWS } from '../../../common/top_rows';
import { MAX_ENVIRONMENTS } from '../constants';

/** The most used combinations of the environment fields to read; `toEnvironments` caps the names. */
const MAX_ENVIRONMENT_ROWS = MAX_ENVIRONMENTS * MAX_ENVIRONMENTS;

/**
 * The documents counted per environment, by both environment fields, and the platforms they are on
 * when `withPlatforms`.
 */
export const withEnvironmentCounts = (
  query: ComposerQuery,
  { withPlatforms = false }: { withPlatforms?: boolean } = {}
): ComposerQuery =>
  query.pipe`STATS ${[
    esql.exp`${resultColumn('docs')} = COUNT(*)`,
    ...(withPlatforms
      ? [esql.exp`${resultColumn('platforms')} = VALUES(${resultColumn('platform')})`]
      : []),
  ]} BY ${mobileColumn('environment')}, ${mobileColumn('environmentName')}`
    .pipe`SORT ${resultColumn('docs')} DESC`.pipe`LIMIT ${MAX_ENVIRONMENT_ROWS}`;

/** The sessions per OS name and platform, most first. */
export const withOsCounts = (query: ComposerQuery): ComposerQuery =>
  query.pipe`STATS ${sessionsStat()}
      BY ${resultColumn('osName')} = ${mobileColumn('osName')}, ${resultColumn('platform')}`
    .pipe`SORT ${resultColumn('sessions')} DESC`.pipe`LIMIT ${OS_NAME_ROWS}`;

/** The sessions per value of `value` as `column`, most first, without the documents that have none. */
const withSessionCounts = (
  query: ComposerQuery,
  column: 'osVersion' | 'networkType',
  value: ESQLAstExpression,
  limit: number
): ComposerQuery =>
  query.pipe`STATS ${sessionsStat()}
      BY ${resultColumn(column)} = ${value}`.pipe`WHERE ${resultColumn(column)} IS NOT NULL`
    .pipe`SORT ${resultColumn('sessions')} DESC, ${resultColumn(column)}`.pipe`LIMIT ${limit}`;

/** The sessions per OS name and major, e.g. `iOS 18`, most first, for the OS version picker. */
export const withOsVersionCounts = (query: ComposerQuery): ComposerQuery =>
  withSessionCounts(query, 'osVersion', osMajorVersion(), OS_VERSION_ROWS);

/** The sessions per connection type, most first, for the network picker. */
export const withNetworkCounts = (query: ComposerQuery): ComposerQuery =>
  withSessionCounts(query, 'networkType', mobileColumn('networkConnectionType'), NETWORK_TYPE_ROWS);

/** The sessions per release, most first (then the higher release), up to `limit`. */
export const withReleaseCounts = (query: ComposerQuery, limit: number): ComposerQuery =>
  withRelease(query).pipe`STATS ${sessionsStat()}
      BY ${resultColumn('release')} = ${mobileColumn('serviceVersion')}`.pipe`SORT ${resultColumn(
    'sessions'
  )} DESC, ${resultColumn('release')} DESC`.pipe`LIMIT ${limit}`;

/**
 * A release the `version` type orders by number, e.g. `1.2` or `2.10.0`: dot-separated numbers
 * without leading zeros, nor a pre-release or build, so no beta beats it and `debug` can't.
 */
export const RELEASE_VERSION_PATTERN = '(0|[1-9][0-9]*)([.](0|[1-9][0-9]*))*';

/**
 * The rows of a query with a `release` column, newest release first: compared as versions, so
 * `2.10.0` is before `2.9.0`, then the releases that aren't numbers, the highest as text first.
 * After the query's own limit, so a picker still lists the most used releases.
 */
export const withNewestReleasesFirst = (query: ComposerQuery): ComposerQuery => {
  const release = resultColumn('release');
  const numericRelease = resultColumn('numericRelease');
  return query.pipe`EVAL ${numericRelease} = CASE(
      ${release} RLIKE ${RELEASE_VERSION_PATTERN},
      TO_VERSION(${release}),
      NULL
    )`.pipe`SORT ${numericRelease} DESC NULLS LAST, ${release} DESC`.pipe`DROP ${numericRelease}`;
};

/**
 * Each application's newest release on any platform, compared as versions so `2.10.0` is after
 * `2.9.0`, one row per application, so no cut on releases can leave one without. Without a
 * numeric release, the one that first showed up last, the highest as text among those that showed
 * up at the same time, so the same data always gives the same release. A document shows up at
 * `seenAt`, its `@timestamp` unless a query dates it otherwise.
 */
export const withLatestReleases = (
  query: ComposerQuery,
  seenAt: ESQLAstExpression = esql.exp`@timestamp`
): ComposerQuery =>
  withRelease(query).pipe`STATS ${resultColumn('firstSeen')} = MIN(${seenAt})
      BY ${mobileColumn('serviceName')}, ${mobileColumn('serviceVersion')}`
    .pipe`INLINE STATS ${resultColumn('lastFirstSeen')} = MAX(${resultColumn('firstSeen')})
      BY ${mobileColumn('serviceName')}`.pipe`EVAL ${resultColumn('numericRelease')} = CASE(
      ${mobileColumn('serviceVersion')} RLIKE ${RELEASE_VERSION_PATTERN},
      TO_VERSION(${mobileColumn('serviceVersion')}),
      NULL
    )`.pipe`STATS ${resultColumn('numericRelease')} = MAX(${resultColumn('numericRelease')}),
      ${resultColumn('newestRelease')} = MAX(${mobileColumn('serviceVersion')})
        WHERE ${resultColumn('firstSeen')} == ${resultColumn('lastFirstSeen')}
      BY ${mobileColumn('serviceName')}`.pipe`EVAL ${resultColumn('latestRelease')} = COALESCE(
      TO_STRING(${resultColumn('numericRelease')}),
      ${resultColumn('newestRelease')}
    )`.pipe`KEEP ${mobileColumn('serviceName')}, ${resultColumn('latestRelease')}`;
