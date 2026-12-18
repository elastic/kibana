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

/*
 * The patterns follow Elasticsearch's `VersionEncoder`: a version is valid when each of its parts,
 * the numbers, the pre-release and the build, has at most 32 dot-separated identifiers. It parses
 * the first three numbers and every numeric pre-release identifier as an `int`, so `TO_VERSION`
 * fails the query, or nulls the rows it reads with it, on one past 2^31 - 1, and on any number of
 * 128 digits or more. An invalid version keeps its raw bytes, which sort after every valid one.
 */
const MAX_IDENTIFIERS = 32;

/**
 * 0 to 2^31 - 1, without a leading zero. Equivalent to `to-regex-range` for 0..2147483647;
 * kept explicit because Kibana has no runtime dependency or shared ES|QL version guard for it.
 */
const INT_NUMBER =
  '(0|[1-9][0-9]{0,8}|1[0-9]{9}|20[0-9]{8}|21[0-3][0-9]{7}|214[0-6][0-9]{6}|2147[0-3][0-9]{5}|21474[0-7][0-9]{4}|214748[0-2][0-9]{3}|2147483[0-5][0-9]{2}|21474836[0-3][0-9]|214748364[0-7])';

/** A number of up to 127 digits, without a leading zero, as the fourth number on takes. */
const LONG_NUMBER = '(0|[1-9][0-9]{0,126})';

/**
 * A release the `version` type orders by number, e.g. `1.2` or `2.10.0`: dot-separated numbers
 * without leading zeros, nor a pre-release or build, so no beta beats it and `debug` can't.
 */
export const RELEASE_VERSION_PATTERN = `${INT_NUMBER}([.]${INT_NUMBER}([.]${INT_NUMBER}([.]${LONG_NUMBER}){0,${
  MAX_IDENTIFIERS - 3
}})?)?`;

const PRE_RELEASE_IDENTIFIER = `(${INT_NUMBER}|[0-9]*[A-Za-z-][0-9A-Za-z-]*)`;
const BUILD_IDENTIFIER = '[0-9A-Za-z-]+';

/** `identifier` up to `MAX_IDENTIFIERS` times, separated by dots. */
const identifiers = (identifier: string): string =>
  `${identifier}([.]${identifier}){0,${MAX_IDENTIFIERS - 1}}`;

/**
 * A version the `version` type orders as SemVer does, with a pre-release before its release, e.g.
 * `1.2`, `3.0.0-beta.2` or `2.0.0+45`. It sorts every other value, e.g. `v2.1.0` or `debug`, after
 * all of them, so a query sorting by version keeps those apart.
 */
export const VERSION_PATTERN = `${RELEASE_VERSION_PATTERN}(-${identifiers(
  PRE_RELEASE_IDENTIFIER
)})?([+]${identifiers(BUILD_IDENTIFIER)})?`;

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
