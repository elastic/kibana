/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import type { ESQLAstExpression } from '@elastic/esql/types';
import { mobileColumn, resultColumn } from '../../../common/mobile/fields';
import { withRelease } from '../../../common/mobile/releases';
import { MAX_ENVIRONMENTS } from '../constants';

/** The most used combinations of the environment fields to read; `toEnvironments` caps the names. */
const MAX_ENVIRONMENT_ROWS = MAX_ENVIRONMENTS * MAX_ENVIRONMENTS;

/** The documents counted per environment, by both environment fields. */
export const withEnvironmentCounts = (query: ComposerQuery): ComposerQuery =>
  query.pipe`STATS ${resultColumn('docs')} = COUNT(*)
      BY ${mobileColumn('environment')}, ${mobileColumn('environmentName')}`
    .pipe`SORT ${resultColumn('docs')} DESC`.pipe`LIMIT ${MAX_ENVIRONMENT_ROWS}`;

/**
 * A number of a version without a leading zero, and of at most 9 digits: `TO_VERSION` overflows
 * past 2^31 - 1, which fails the query or nulls the rows it reads with it.
 */
const VERSION_NUMBER = '(0|[1-9][0-9]{0,8})';

/**
 * A release the `version` type orders by number, e.g. `1.2` or `2.10.0`: dot-separated numbers
 * without leading zeros, nor a pre-release or build, so no beta beats it and `debug` can't.
 */
export const RELEASE_VERSION_PATTERN = `${VERSION_NUMBER}([.]${VERSION_NUMBER})*`;

const PRE_RELEASE_IDENTIFIER = `(${VERSION_NUMBER}|[0-9]*[A-Za-z-][0-9A-Za-z-]*)`;
const BUILD_IDENTIFIER = '[0-9A-Za-z-]+';

/**
 * A version the `version` type orders as SemVer does, with a pre-release before its release, e.g.
 * `1.2`, `3.0.0-beta.2` or `2.0.0+45`. It sorts every other value, e.g. `v2.1.0` or `debug`, after
 * all of them, so a query sorting by version keeps those apart.
 */
export const VERSION_PATTERN = `${RELEASE_VERSION_PATTERN}(-${PRE_RELEASE_IDENTIFIER}([.]${PRE_RELEASE_IDENTIFIER})*)?([+]${BUILD_IDENTIFIER}([.]${BUILD_IDENTIFIER})*)?`;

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
