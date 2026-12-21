/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { BasicPrettyPrinter, Builder, esql, type ComposerQuery } from '@elastic/esql';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { MOBILE_PLATFORM } from '../../../common/application_source';
import type { DigitalExperienceIndices } from '../../../common/indices';
import {
  CRASH_BREAKDOWN_TOP,
  type CrashBreakdownName,
  type CrashGroupKind,
} from '../../../common/mobile/crash_groups';
import {
  FREEZE_KINDS,
  MOBILE_FIELDS,
  RESULT_COLUMNS,
  resultColumn,
} from '../../../common/mobile/fields';
import type { FreezeKind } from '../../../common/mobile/fields';
import {
  ANR_RATE_INTERVAL,
  FREEZE_REPORTS_LOOKBACK_MS,
  HANG_DURATION_BINS,
  MIN_DAY_USERS,
  TOP_DEVICE_MODELS,
  hangBinColumn,
  type CompleteDays,
  type FreezeReports,
  type FreezeReportsRow,
} from '../../../common/mobile/freezes';
import { getPreviousPeriod } from '../../../common/mobile/kpis';
import {
  MOBILE_FILTER_MAX_LENGTHS,
  MOBILE_FILTER_NAMES,
  OS_MAJOR_PATTERN,
  OS_MAJOR_VERSION_PATTERN,
  omitMobileFilters,
  parseOsMajorVersion,
  type MobileFilterName,
  type MobileFilters,
} from '../../../common/mobile/mobile_filters';
import { OTHER_RELEASE_KEY } from '../../../common/mobile/releases';
import { MAX_SERIES_ROWS } from '../../../common/esql_values';
import { toEsqlDuration } from '../../../common/mobile/series';
import {
  COUNTRY_ROWS,
  DEVICE_MODEL_ROWS,
  ERROR_GROUPS_ROWS,
  NETWORK_TYPE_ROWS,
  OS_NAME_ROWS,
  OS_VERSION_ROWS,
  SCREEN_ROWS,
} from '../../../common/top_rows';
import type { HistogramInterval } from '../../../common/types/applications';
import { sessionOverlapFilters } from '../helpers/session_overlap';
import {
  MOBILE_FRUSTRATED_CONDITION,
  MOBILE_TOLERATING_CONDITION,
} from '../helpers/experience_rating';
import { MAX_ENVIRONMENTS } from '../constants';
import { VERSION_PATTERN, withLatestReleases } from './queries';
import { runEsql } from '../esql';
import { environmentFilter } from '../helpers/environment';
import { includeExcludeClauses, termsFilterClauses } from '../helpers/filter_clauses';

const ENVIRONMENT_FIELD = 'environment';
/** The metadata field that names the index of a summary, and so its cluster. */
export const SUMMARY_INDEX_FIELD = '_index';

const rangeMs = (field: string, range: estypes.QueryDslRangeQuery) => ({
  range: { [field]: range },
});

/** The summary field each mobile filter reads. */
export type MobileFilterFields = Readonly<Record<MobileFilterName, string>>;

/**
 * The session summary fields of the mobile filters: the session's release, OS, device and more,
 * and the screens it showed.
 */
export const SESSION_FILTER_FIELDS: MobileFilterFields = {
  release: 'app.version',
  os: 'os.name',
  osVersion: 'os.version',
  device: 'device.model',
  network: 'network.connection_type',
  country: 'geo.country_iso',
  screen: 'screen_names',
};

/**
 * The crash group summary fields of the mobile filters: the release and OS are those that crashed,
 * the network and country the session's, the screens those its crashes happened on.
 */
export const CRASH_GROUP_FILTER_FIELDS: MobileFilterFields = {
  ...SESSION_FILTER_FIELDS,
  release: 'release',
};

/**
 * The summaries on an OS version filter's value, e.g. `iOS 18`: that OS name, and a version of that
 * major, as `osMajorVersion` groups them. A value without a numeric major matches none.
 */
const osMajorVersionQuery = (
  value: string,
  fields: MobileFilterFields
): estypes.QueryDslQueryContainer => {
  const version = parseOsMajorVersion(value);
  if (!version) {
    return { match_none: {} };
  }
  return {
    bool: {
      filter: [
        { term: { [fields.os]: version.osName } },
        {
          bool: {
            should: [
              { term: { [fields.osVersion]: version.major } },
              { prefix: { [fields.osVersion]: `${version.major}.` } },
            ],
            minimum_should_match: 1,
          },
        },
      ],
    },
  };
};

/**
 * The clauses of the mobile filters on the summaries' `fields`: the summaries with any included
 * value of each filter and none of its excluded ones.
 */
export const mobileFilterClauses = (
  filters: MobileFilters = {},
  fields: MobileFilterFields = SESSION_FILTER_FIELDS
): estypes.QueryDslQueryContainer[] =>
  MOBILE_FILTER_NAMES.flatMap((name) => {
    const values = filters[name] ?? [];
    return name === 'osVersion'
      ? includeExcludeClauses(values, (versions) => ({
          bool: {
            should: versions.map((value) => osMajorVersionQuery(value, fields)),
            minimum_should_match: 1,
          },
        }))
      : termsFilterClauses(fields[name], values);
  });

export interface MobileSummariesScope {
  serviceName?: string;
  /** The page's filters, on the session's own values. */
  filters?: MobileFilters;
  /** The page's KQL query, on the session summaries' fields. */
  kuery?: estypes.QueryDslQueryContainer;
  environment?: string;
  start: number;
  end: number;
  /** Sessions that overlap the range, for totals; otherwise those that start in `[start, end)`. */
  overlap: boolean;
}

/**
 * The session summaries of the filters set. Overlap counts every session running in the range;
 * otherwise a session counts once, at its `start_time` in `[start, end)`.
 */
export const mobileSummariesScopeQuery = ({
  serviceName,
  filters,
  kuery,
  environment,
  start,
  end,
  overlap,
}: MobileSummariesScope): estypes.QueryDslQueryContainer => ({
  bool: {
    filter: [
      ...(serviceName ? [{ term: { 'service.name': serviceName } }] : []),
      ...mobileFilterClauses(filters),
      ...(kuery ? [kuery] : []),
      environmentFilter([ENVIRONMENT_FIELD], environment),
      ...(overlap
        ? sessionOverlapFilters({
            start: new Date(start).toISOString(),
            end: new Date(end).toISOString(),
          })
        : [rangeMs('start_time', { gte: start, lt: end, format: 'epoch_millis' })]),
    ],
  },
});

/** The app's sessions of every time, for the release history: filtered as the views, but not by release. */
export const mobileReleaseHistoryScopeQuery = ({
  serviceName,
  filters = {},
  kuery,
  environment,
}: { serviceName: string } & Pick<
  MobileSummariesScope,
  'filters' | 'kuery' | 'environment'
>): estypes.QueryDslQueryContainer => ({
  bool: {
    filter: [
      { term: { 'service.name': serviceName } },
      ...mobileFilterClauses(omitMobileFilters(filters, ['release'])),
      ...(kuery ? [kuery] : []),
      environmentFilter([ENVIRONMENT_FIELD], environment),
    ],
  },
});

/** The `kind` values of the crash group summaries each Crashes tab kind lists. */
const SUMMARY_KINDS: Readonly<Record<CrashGroupKind, readonly string[]>> = {
  crashes: ['crash'],
  freezes: [FREEZE_KINDS.anr, FREEZE_KINDS.hang],
};

export interface MobileCrashGroupsScope {
  serviceName: string;
  /** The page's filters: the release and OS on the crash's own, the others on its session's. */
  filters?: MobileFilters;
  /** The page's KQL query, on the crash group summaries' fields. */
  kuery?: estypes.QueryDslQueryContainer;
  environment?: string;
  start: number;
  end: number;
  kind: CrashGroupKind;
}

/** The crash group summaries of `kind` with a crash in `[start, end)`. */
export const mobileCrashGroupsScopeQuery = ({
  serviceName,
  filters,
  kuery,
  environment,
  start,
  end,
  kind,
}: MobileCrashGroupsScope): estypes.QueryDslQueryContainer => ({
  bool: {
    filter: [
      { term: { 'service.name': serviceName } },
      { terms: { kind: [...SUMMARY_KINDS[kind]] } },
      ...mobileFilterClauses(filters, CRASH_GROUP_FILTER_FIELDS),
      ...(kuery ? [kuery] : []),
      environmentFilter([ENVIRONMENT_FIELD], environment),
      rangeMs('times', { gte: start, lt: end, format: 'epoch_millis' }),
    ],
  },
});

const col = (name: keyof typeof RESULT_COLUMNS): string => RESULT_COLUMNS[name];

/** Only native crashes crash a session. */
const CRASHED = 'native_crash_count > 0';

/** The `STATS` fields every mobile summaries view counts alike. */
export const MOBILE_SUMMARY_STATS = {
  sessions: `${col('sessions')} = COUNT(*)`,
  users: `${col('users')} = COUNT_DISTINCT(app.installation_id)`,
  exceptions: `${col('exceptions')} = SUM(exception_count)`,
  crashedSessions: `${col('crashedSessions')} = COUNT(*) WHERE ${CRASHED}`,
  frustratedSessions: `${col('frustratedSessions')} = COUNT(*) WHERE ${MOBILE_FRUSTRATED_CONDITION}`,
  toleratingSessions: `${col('toleratingSessions')} = COUNT(*) WHERE ${MOBILE_TOLERATING_CONDITION}`,
} as const;

/** The mean start duration of `type` over the sessions that had one; null without any. */
const averageStart = (type: 'cold' | 'warm', column: 'coldStart' | 'warmStart'): string =>
  `${col(column)} = CASE(SUM(app_start.${type}.count) > 0, TO_DOUBLE(SUM(app_start.${type}.sum_ms)) / SUM(app_start.${type}.count), NULL)`;

/** The average and count of cold and warm starts, as the `AppStartStats` columns. */
const appStartStats = (): string[] => [
  averageStart('cold', 'coldStart'),
  `${col('coldStarts')} = SUM(app_start.cold.count)`,
  averageStart('warm', 'warmStart'),
  `${col('warmStarts')} = SUM(app_start.warm.count)`,
];

/** The share of requests with a known outcome that failed, and the mean duration; null without any. */
const httpRequestStats = (): string[] => [
  `${col('failedHttpRequests')} = CASE(SUM(http_request_count) > 0, TO_DOUBLE(SUM(http_failed_request_count)) / SUM(http_request_count), NULL)`,
  `${col('requestLatency')} = CASE(SUM(http_request_duration.count) > 0, TO_DOUBLE(SUM(http_request_duration.sum_ms)) / SUM(http_request_duration.count), NULL)`,
];

/**
 * The KPIs of `KpiRow` as `STATS` fields over the session summaries: a session is a document, and
 * only the native crashes count as crashes, as the Overview's crash rate reads them.
 */
export const mobileSummaryKpiStats = (): string[] => [
  `${col('docs')} = COUNT(*)`,
  MOBILE_SUMMARY_STATS.sessions,
  MOBILE_SUMMARY_STATS.users,
  MOBILE_SUMMARY_STATS.exceptions,
  MOBILE_SUMMARY_STATS.crashedSessions,
  MOBILE_SUMMARY_STATS.frustratedSessions,
  MOBILE_SUMMARY_STATS.toleratingSessions,
  `${col('crashedUsers')} = COUNT_DISTINCT(app.installation_id) WHERE ${CRASHED}`,
  ...appStartStats(),
  ...httpRequestStats(),
];

/** Releases listed in the release picker. */
export const MAX_RELEASE_ROWS = 1000;

/**
 * The summaries of `pattern`, to pipe a query onto. A pattern that matches no index, as before the
 * summaries are set up or for a user who can't read them, has no columns, so its fields read as
 * null instead of failing the query: it answers as an empty index.
 */
const summariesOf = (pattern: string, metadataFields: string[] = []): ComposerQuery =>
  esql.from(pattern.split(','), metadataFields).addSetCommand('unmapped_fields', 'nullify');

/**
 * The summaries the mobile views read: the index expressions of this cluster and the remote ones
 * the request searches, as the other views read theirs.
 */
export type MobileSummaryIndices = Pick<
  DigitalExperienceIndices,
  'mobileSessions' | 'mobileCrashGroups'
>;

/** The mobile session summaries, to pipe a query onto. */
export const mobileSessionSummaries = ({ mobileSessions }: MobileSummaryIndices): ComposerQuery =>
  summariesOf(mobileSessions);

/** The KPI row of the session summaries, with their count of sessions. */
export const mobileKpiQuery = (indices: MobileSummaryIndices): ComposerQuery =>
  mobileSessionSummaries(indices).pipe(`STATS ${mobileSummaryKpiStats().join(', ')}`);

/** The options each mobile filter lists, at most. */
const FILTER_OPTION_ROWS: Readonly<Record<MobileFilterName, number>> = {
  release: MAX_RELEASE_ROWS,
  os: OS_NAME_ROWS,
  osVersion: OS_VERSION_ROWS,
  device: DEVICE_MODEL_ROWS,
  network: NETWORK_TYPE_ROWS,
  country: COUNTRY_ROWS,
  screen: SCREEN_ROWS,
};

/** The filters whose summary field holds a list, e.g. the screens a session showed. */
const MULTI_VALUED_FILTERS: readonly MobileFilterName[] = ['screen'];

/**
 * The value of a mobile filter a summary has: its OS name and major for the OS version, e.g.
 * `iOS 18`, and none without a numeric major. A major such as `14 Beta 2` would read back as OS
 * `Android 14 Beta` and major `2`, so selecting it would miss the summaries it counted.
 */
const filterOptionValue = (name: MobileFilterName, fields: MobileFilterFields): string => {
  if (name !== 'osVersion') {
    return `\`${fields[name]}\``;
  }
  const major = `MV_FIRST(SPLIT(\`${fields.osVersion}\`, "."))`;
  return `CASE(${major} RLIKE "${OS_MAJOR_PATTERN}", CONCAT(\`${fields.os}\`, " ", ${major}), NULL)`;
};

/**
 * The newest version first, as the `version` type orders them (`1.10` before `1.9`, `2.0.0`
 * before `2.0.0-rc.1`), then the values that aren't versions, highest as text first.
 */
const newestVersionFirst = (query: ComposerQuery): ComposerQuery =>
  query.pipe`SORT CASE(${resultColumn('value')} RLIKE ${VERSION_PATTERN}, TO_VERSION(${resultColumn('value')}), NULL) DESC NULLS LAST, ${resultColumn('value')} DESC`;

/**
 * The values of filter `name` its param takes: not longer than its limit, and an OS version with a
 * numeric major. Left out before the count, so a value the filter can't take never pushes one it
 * can out of the options.
 */
const withSelectableValues = (query: ComposerQuery, name: MobileFilterName): ComposerQuery => {
  const value = resultColumn('value');
  const short = query.pipe`WHERE LENGTH(${value}) <= ${MOBILE_FILTER_MAX_LENGTHS[name]}`;
  return name === 'osVersion'
    ? short.pipe`WHERE ${value} RLIKE ${OS_MAJOR_VERSION_PATTERN}`
    : short;
};

/**
 * The values of filter `name` in the summaries of `source` its param takes, each with its `count`
 * (an aggregation, e.g. `COUNT(*)`): the most counted, the releases then listed newest first and
 * the other filters' most counted first.
 */
export const mobileFilterOptionsQuery = (
  source: ComposerQuery,
  name: MobileFilterName,
  { fields, count }: { fields: MobileFilterFields; count: string }
): ComposerQuery => {
  const evaluated = source.pipe(`EVAL ${col('value')} = ${filterOptionValue(name, fields)}`);
  // A list's values one per row, as a comparison on a list reads null
  const values = (
    MULTI_VALUED_FILTERS.includes(name) ? evaluated.pipe(`MV_EXPAND ${col('value')}`) : evaluated
  ).pipe(`WHERE ${col('value')} IS NOT NULL AND ${col('value')} != ""`);
  const mostCounted = withSelectableValues(values, name)
    .pipe(`STATS ${col('count')} = ${count} BY ${col('value')}`)
    .pipe(`SORT ${col('count')} DESC, ${col('value')} DESC`)
    .pipe(`LIMIT ${FILTER_OPTION_ROWS[name]}`);
  return name === 'release' ? newestVersionFirst(mostCounted) : mostCounted;
};

/** The platforms and frameworks of the session summaries, each as one `VALUES` column. */
export const mobilePlatformsQuery = (indices: MobileSummaryIndices): ComposerQuery =>
  // Not `platform = VALUES(platform)`: aliasing a field to its own name fails while it's unmapped.
  mobileSessionSummaries(indices).pipe(
    `STATS ${col('platforms')} = VALUES(platform), ${col('frameworks')} = VALUES(app.framework)`
  );

/** The summaries of `source` per environment, aliased as the column `toEnvironments` reads. */
export const mobileEnvironmentsQuery = (source: ComposerQuery): ComposerQuery =>
  source
    .pipe(`STATS ${col('docs')} = COUNT(*) BY \`${MOBILE_FIELDS.environment}\` = environment`)
    .pipe(`SORT ${col('docs')} DESC`)
    .pipe(`LIMIT ${MAX_ENVIRONMENTS + 1}`);

/**
 * The newest release of each application over the session summaries the filter narrows to, up to
 * `limit` applications, ordered as `withLatestReleases` does: a release first seen at the start of
 * its first session.
 */
export const mobileLatestReleasesQuery = (
  indices: MobileSummaryIndices,
  limit: number
): ComposerQuery =>
  withLatestReleases(
    mobileSessionSummaries(indices).pipe(`EVAL ${MOBILE_FIELDS.serviceVersion} = app.version`),
    esql.exp`start_time`
  ).pipe(`LIMIT ${limit}`);

/** The crash group summaries, to pipe a query onto, with `metadataFields` of their documents. */
export const mobileCrashGroupSummaries = (
  { mobileCrashGroups }: MobileSummaryIndices,
  metadataFields: string[] = []
): ComposerQuery => summariesOf(mobileCrashGroups, metadataFields);

/** When the crashes a crash group query counts happened: `[start, end)`, in milliseconds. */
export interface CrashRange {
  start: number;
  end: number;
}

/** The crash group summary fields the queries read, but those that identify a summary. */
const CARRIED_FIELDS = [
  '`app.installation_id`',
  'type',
  'release',
  'ios_report',
  '`os.version`',
  '`device.model`',
  '`device.model_name`',
  '`os.name`',
  '`network.connection_type`',
  '`geo.country_iso`',
  'environment',
] as const;

/** The multi-valued carried fields, which the expanded branch keeps whole rather than the latest. */
const CARRIED_LISTS = ['screen_names'] as const;

/**
 * Each crash group summary of `source` with its crashes in `range` only: its `count`, `first_time`
 * and `last_time` are theirs, so a range that ends between two crashes of a session counts one.
 * A `FORK` branch keeps the summaries inside the range as stored, one row per summary, which also
 * counts crashes of the same millisecond that `times` holds once; only the other branch expands the
 * summaries the range cuts through. The `metadataFields` of the source that the rows keep, as the
 * latest summary's own, since the grouping would drop them.
 */
const withCrashesIn = (
  source: ComposerQuery,
  { start, end }: CrashRange,
  metadataFields: readonly string[] = []
): ComposerQuery => {
  const carried = [...CARRIED_FIELDS, ...metadataFields];
  const columns = [
    '`session.id`',
    '`service.name`',
    'fingerprint',
    'kind',
    'count',
    'first_time',
    'last_time',
    ...CARRIED_FIELDS,
    ...CARRIED_LISTS,
    ...metadataFields,
  ].join(', ');
  return source.pipe`EVAL whole = first_time >= TO_DATETIME(${{
    crashes_from: new Date(start).toISOString(),
  }}) AND last_time < TO_DATETIME(${{ crashes_to: new Date(end).toISOString() }})`
    .pipe(
      `FORK (WHERE whole | EVAL count = TO_LONG(count) | KEEP ${columns}) (WHERE NOT whole | MV_EXPAND times | WHERE times >= TO_DATETIME(?crashes_from) AND times < TO_DATETIME(?crashes_to) | STATS ${[
        'expanded = COUNT(*)',
        'first_time = MIN(times)',
        'range_last = MAX(times)',
        ...carried.map((field) => `${field} = LAST(${field}, times)`),
        ...CARRIED_LISTS.map((field) => `${field} = VALUES(${field})`),
      ].join(
        ', '
      )} BY \`session.id\`, \`service.name\`, fingerprint, kind | EVAL count = expanded, last_time = range_last | KEEP ${columns})`
    )
    .pipe('DROP _fork');
};

/**
 * One row per crash group, the most affected users first: a device stuck in a crash loop inflates
 * the events, not the users. Each summary is a session's crashes of the group; the type and the
 * session are the latest crash's, which `crashGroupLabelsQuery` reads the message and frame of.
 */
export const mobileCrashGroupsQuery = (
  indices: MobileSummaryIndices,
  range: CrashRange
): ComposerQuery =>
  withCrashesIn(mobileCrashGroupSummaries(indices), range)
    .pipe(
      `STATS ${[
        `${col('users')} = COUNT_DISTINCT(app.installation_id)`,
        `${col('sessions')} = COUNT(*)`,
        `${col('events')} = SUM(count)`,
        `${col('firstSeen')} = MIN(first_time)`,
        `${col('lastSeen')} = MAX(last_time)`,
        `${col('exceptionType')} = LAST(type, last_time)`,
        `${col('sessionId')} = LAST(\`session.id\`, last_time)`,
        `${col('firstRelease')} = FIRST(release, first_time)`,
        `${col('lastRelease')} = LAST(release, last_time)`,
        `${col('iosReports')} = COUNT(*) WHERE ios_report`,
        `${col('javascriptCrashes')} = COUNT(*) WHERE javascript`,
      ].join(', ')} BY ${col('fingerprint')}`
    )
    .pipe(`SORT ${col('users')} DESC, ${col('events')} DESC`)
    .pipe(`LIMIT ${ERROR_GROUPS_ROWS}`);

/** The releases each of `fingerprints` crashed on, and its first crash. */
export const mobileCrashGroupHistoryQuery = (
  indices: MobileSummaryIndices,
  fingerprints: readonly string[],
  range: CrashRange
): ComposerQuery => {
  const isListed = Builder.expression.func.binary('in', [
    esql.col(col('fingerprint')),
    Builder.expression.list.tuple({
      values: fingerprints.map((value) => Builder.expression.literal.string(value)),
    }),
  ]);
  return withCrashesIn(mobileCrashGroupSummaries(indices).pipe`WHERE ${isListed}`, range)
    .pipe(
      `STATS ${[
        `${col('releases')} = VALUES(release)`,
        `${col('unversioned')} = COUNT(*) WHERE release IS NULL`,
        `${col('iosReports')} = COUNT(*) WHERE ios_report`,
        `${col('firstSeen')} = MIN(first_time)`,
        `${col('firstRelease')} = FIRST(release, first_time)`,
      ].join(', ')} BY ${col('fingerprint')}`
    )
    .pipe(`LIMIT ${fingerprints.length}`);
};

/** The crash group summary field each breakdown of a group counts by. */
const BREAKDOWN_FIELDS: Readonly<Record<CrashBreakdownName, string>> = {
  releases: 'release',
  osVersions: '`os.version`',
  deviceModels: '`device.model_name`',
};

const withFingerprint = (
  indices: MobileSummaryIndices,
  fingerprint: string,
  range: CrashRange,
  metadataFields: string[] = []
): ComposerQuery =>
  withCrashesIn(
    mobileCrashGroupSummaries(indices, metadataFields)
      .pipe`WHERE ${resultColumn('fingerprint')} == ${{ fingerprint }}`,
    range,
    metadataFields
  );

/**
 * A group's crashes per value of a breakdown, most first, each row with the group's crashes in all,
 * so "Other" holds every crash the top values leave out. Crashes without a value have a `null` one,
 * which can take a row: one more than the top values leaves room for it.
 */
export const mobileCrashGroupBreakdownQuery = (
  indices: MobileSummaryIndices,
  fingerprint: string,
  name: CrashBreakdownName,
  range: CrashRange
): ComposerQuery =>
  withFingerprint(indices, fingerprint, range)
    .pipe(`STATS ${col('count')} = SUM(count) BY ${col('value')} = ${BREAKDOWN_FIELDS[name]}`)
    .pipe(`INLINE STATS ${col('total')} = SUM(${col('count')})`)
    .pipe(`SORT ${col('count')} DESC, ${col('value')}`)
    .pipe(`LIMIT ${CRASH_BREAKDOWN_TOP + 1}`);

/**
 * The session and time of a group's latest crash, from its crash group summaries, with the index
 * of the summary: its cluster is the one the session lives on, where its events are read.
 */
export const mobileLatestCrashGroupSummaryQuery = (
  indices: MobileSummaryIndices,
  fingerprint: string,
  range: CrashRange
): ComposerQuery =>
  withFingerprint(indices, fingerprint, range, [SUMMARY_INDEX_FIELD])
    .pipe('SORT last_time DESC')
    .pipe('LIMIT 1')
    .pipe(`EVAL ${col('sessionId')} = \`session.id\`, ${col('lastSeen')} = last_time`)
    .pipe(`KEEP ${col('sessionId')}, ${col('lastSeen')}, ${SUMMARY_INDEX_FIELD}`);

/** The crash group summaries with their crashes in `range` only, as `count`, to pipe a query onto. */
export const mobileCrashesIn = (indices: MobileSummaryIndices, range: CrashRange): ComposerQuery =>
  withCrashesIn(mobileCrashGroupSummaries(indices), range);

/** The `BY` field of a series: each session's bucket of `interval`, in the request's time zone. */
const bucketOf = (interval: HistogramInterval): string =>
  `${col('bucket')} = TBUCKET(${BasicPrettyPrinter.expression(toEsqlDuration(interval))})`;

/** Sessions and crashed sessions per bucket of `interval`, each session at its `start_time`. */
export const mobileCrashRateSeriesQuery = (
  indices: MobileSummaryIndices,
  interval: HistogramInterval
): ComposerQuery =>
  mobileSessionSummaries(indices)
    .pipe('EVAL @timestamp = start_time')
    .pipe(
      `STATS ${MOBILE_SUMMARY_STATS.sessions}, ${MOBILE_SUMMARY_STATS.crashedSessions} BY ${bucketOf(interval)}`
    )
    .pipe(`SORT ${col('bucket')} ASC`)
    .pipe(`LIMIT ${MAX_SERIES_ROWS}`);

/** The cold and warm start averages and counts per bucket of `interval`, each session at its `start_time`. */
export const mobileAppStartSeriesQuery = (
  indices: MobileSummaryIndices,
  interval: HistogramInterval
): ComposerQuery =>
  mobileSessionSummaries(indices)
    .pipe('EVAL @timestamp = start_time')
    .pipe(`STATS ${appStartStats().join(', ')} BY ${bucketOf(interval)}`)
    .pipe(`SORT ${col('bucket')} ASC`)
    .pipe(`LIMIT ${MAX_SERIES_ROWS}`);

/** The ANRs and hangs per bucket of `interval`, each session at its `start_time`. */
export const mobileFreezeSeriesQuery = (
  indices: MobileSummaryIndices,
  interval: HistogramInterval
): ComposerQuery =>
  mobileSessionSummaries(indices)
    .pipe('EVAL @timestamp = start_time')
    .pipe(
      `STATS ${col('anrs')} = SUM(anr_count), ${col('hangs')} = SUM(hang_count) BY ${bucketOf(interval)}`
    )
    .pipe(`SORT ${col('bucket')} ASC`)
    .pipe(`LIMIT ${MAX_SERIES_ROWS}`);

const ANDROID_SESSIONS = `WHERE platform == "${MOBILE_PLATFORM.android}"`;

/** The users, and those with a user-perceived ANR. */
const anrUserStats = (): string =>
  [
    MOBILE_SUMMARY_STATS.users,
    `${col('anrUsers')} = COUNT_DISTINCT(app.installation_id) WHERE perceived_anr_count > 0`,
  ].join(', ');

/** The Android users, and those with a user-perceived ANR, per day when `daily`, or over the range. */
export const mobileAnrRatesQuery = (
  indices: MobileSummaryIndices,
  daily: boolean
): ComposerQuery => {
  const android = mobileSessionSummaries(indices).pipe(ANDROID_SESSIONS);
  if (!daily) {
    return android.pipe(`STATS ${anrUserStats()}`);
  }
  return android
    .pipe('EVAL @timestamp = start_time')
    .pipe(`STATS ${anrUserStats()} BY ${bucketOf(ANR_RATE_INTERVAL)}`)
    .pipe(`SORT ${col('bucket')} ASC`)
    .pipe(`LIMIT ${MAX_SERIES_ROWS}`);
};

/** The iOS users and sessions, and those with a hang. */
export const mobileHangRatesQuery = (indices: MobileSummaryIndices): ComposerQuery =>
  mobileSessionSummaries(indices)
    .pipe(`WHERE platform == "${MOBILE_PLATFORM.ios}"`)
    .pipe(
      `STATS ${[
        MOBILE_SUMMARY_STATS.users,
        MOBILE_SUMMARY_STATS.sessions,
        `${col('hangUsers')} = COUNT_DISTINCT(app.installation_id) WHERE hang_count > 0`,
        `${col('hangSessions')} = COUNT(*) WHERE hang_count > 0`,
      ].join(', ')}`
    );

/** The daily users and ANR users of each device model of `days`, averaged over its days. */
const dailyDeviceAnrRates = (
  android: ComposerQuery,
  { start, end }: CompleteDays
): ComposerQuery => {
  const [users, anrUsers, rate] = [col('users'), col('anrUsers'), col('rate')];
  const [ratedUsers, ratedAnrUsers, model] = [
    col('ratedUsers'),
    col('ratedAnrUsers'),
    col('deviceModel'),
  ];
  const isRated = `WHERE ${rate} IS NOT NULL`;
  return android
    .pipe('EVAL @timestamp = start_time')
    .pipe(`STATS ${anrUserStats()} BY ${bucketOf(ANR_RATE_INTERVAL)}, ${model} = device.model`)
    .pipe(
      `WHERE ${col('bucket')} >= TO_DATETIME("${new Date(start).toISOString()}") AND ${col(
        'bucket'
      )} < TO_DATETIME("${new Date(end).toISOString()}")`
    )
    .pipe(
      `EVAL ${rate} = CASE(${users} >= ${MIN_DAY_USERS}, LEAST(TO_DOUBLE(${anrUsers}) / ${users}, 1.0), NULL)`
    )
    .pipe(
      `STATS ${[
        `${ratedUsers} = AVG(${users}) ${isRated}`,
        `${ratedAnrUsers} = AVG(${anrUsers}) ${isRated}`,
        `${users} = AVG(${users})`,
        `${anrUsers} = AVG(${anrUsers})`,
        `${rate} = AVG(${rate})`,
      ].join(', ')} BY ${model}`
    )
    .pipe(
      `EVAL ${users} = COALESCE(${ratedUsers}, ${users}), ${anrUsers} = COALESCE(${ratedAnrUsers}, ${anrUsers})`
    )
    .pipe(`DROP ${ratedUsers}, ${ratedAnrUsers}`);
};

/**
 * The Android device models with the most users, and their users with a user-perceived ANR: over
 * the range, or per day of `daily` and averaged, as Google Play's per-model rate is a share of
 * daily users.
 */
export const mobileDeviceAnrRatesQuery = (
  indices: MobileSummaryIndices,
  daily?: CompleteDays
): ComposerQuery => {
  const model = col('deviceModel');
  const android = mobileSessionSummaries(indices)
    .pipe(ANDROID_SESSIONS)
    .pipe('WHERE device.model IS NOT NULL');
  const byModel = daily
    ? dailyDeviceAnrRates(android, daily)
    : android.pipe(`STATS ${anrUserStats()} BY ${model} = device.model`);
  return byModel.pipe(`SORT ${col('users')} DESC, ${model} ASC`).pipe(`LIMIT ${TOP_DEVICE_MODELS}`);
};

/** The hangs per duration bin, summed over the sessions, and the thresholds they were reported with. */
export const mobileHangDurationsQuery = (indices: MobileSummaryIndices): ComposerQuery =>
  mobileSessionSummaries(indices).pipe(
    `STATS ${[
      ...HANG_DURATION_BINS.map(
        (bin) => `${hangBinColumn(bin)} = SUM(\`hang_duration_bins.${bin}\`)`
      ),
      `${col('thresholds')} = VALUES(hang_thresholds_ms)`,
    ].join(', ')}`
  );

const NON_EMPTY_RELEASE = 'WHERE app.version IS NOT NULL AND app.version != ""';

/** Rows the release markers read: one per release the application ever had. */
const MAX_RELEASE_FIRST_SEEN_ROWS = 10000;

const releaseIn = (releases: readonly string[]) =>
  Builder.expression.func.binary('in', [
    esql.exp`app.version`,
    Builder.expression.list.tuple({
      values: releases.map((release) => Builder.expression.literal.string(release)),
    }),
  ]);

const releaseStats = (reports: FreezeReports): string =>
  `STATS ${[...mobileSummaryKpiStats(), ...mobileSummaryFreezeStats(reports)].join(', ')}`;

/** The KPIs and freeze sessions of each release, most sessions first, up to `limit`. */
export const mobileReleaseStatsQuery = (
  indices: MobileSummaryIndices,
  limit: number,
  reports: FreezeReports
): ComposerQuery =>
  mobileSessionSummaries(indices)
    .pipe(NON_EMPTY_RELEASE)
    .pipe(`${releaseStats(reports)} BY ${col('release')} = app.version`)
    .pipe(`SORT ${col('sessions')} DESC, ${col('release')} DESC`)
    .pipe(`LIMIT ${limit}`);

/** The KPIs and freeze sessions of every release but `releases` together: the "Other" group. */
export const mobileOtherReleaseStatsQuery = (
  indices: MobileSummaryIndices,
  releases: readonly string[],
  reports: FreezeReports
): ComposerQuery =>
  mobileSessionSummaries(indices).pipe(NON_EMPTY_RELEASE)
    .pipe`WHERE NOT (${releaseIn(releases)})`.pipe(releaseStats(reports));

/** Sessions, exceptions and crashed sessions per bucket and release group, at each session's start. */
export const mobileReleaseSeriesQuery = (
  indices: MobileSummaryIndices,
  releases: readonly string[],
  interval: HistogramInterval
): ComposerQuery =>
  mobileSessionSummaries(indices).pipe(NON_EMPTY_RELEASE).pipe('EVAL @timestamp = start_time')
    .pipe`EVAL ${resultColumn('releaseGroup')} = CASE(${releaseIn(releases)}, app.version, ${OTHER_RELEASE_KEY})`
    .pipe(
      `STATS ${MOBILE_SUMMARY_STATS.sessions}, ${MOBILE_SUMMARY_STATS.exceptions}, ${
        MOBILE_SUMMARY_STATS.crashedSessions
      } BY ${bucketOf(interval)}, ${col('releaseGroup')}`
    )
    .pipe(`SORT ${col('bucket')} ASC`)
    .pipe(`LIMIT ${MAX_SERIES_ROWS}`);

/** The start of each release's first session, and of the application's first, across its summaries. */
export const mobileReleaseFirstSeenQuery = (indices: MobileSummaryIndices): ComposerQuery =>
  mobileSessionSummaries(indices)
    .pipe(`STATS ${col('firstSeen')} = MIN(start_time) BY ${col('release')} = app.version`)
    .pipe(`INLINE STATS ${col('appFirstSeen')} = MIN(${col('firstSeen')})`)
    .pipe(`WHERE ${col('release')} IS NOT NULL AND ${col('release')} != ""`)
    .pipe(`SORT ${col('firstSeen')} ASC`)
    .pipe(`LIMIT ${MAX_RELEASE_FIRST_SEEN_ROWS}`);

/** Per kind of freeze: the platform whose SDK reports it, and the columns of their sessions. */
const FREEZE_STATS = {
  anr: {
    platform: MOBILE_PLATFORM.android,
    platformSessions: 'androidSessions',
    freezeSessions: 'anrSessions',
    count: 'anr_count',
  },
  hang: {
    platform: MOBILE_PLATFORM.ios,
    platformSessions: 'iosSessions',
    freezeSessions: 'hangSessions',
    count: 'hang_count',
  },
} as const satisfies Record<
  FreezeKind,
  {
    platform: string;
    platformSessions: keyof typeof RESULT_COLUMNS;
    freezeSessions: keyof typeof RESULT_COLUMNS;
    count: string;
  }
>;

/**
 * The sessions with each reported kind of freeze, as `STATS` fields, and those of its platform when
 * it's the only kind reported; the row reads with `reportedFreezeSessions`.
 */
export const mobileSummaryFreezeStats = (reports: FreezeReports): string[] => {
  const kinds = Object.values(FREEZE_KINDS).filter((kind) => reports[kind]);
  const [onlyKind] = kinds.length === 1 ? kinds : [];
  return [
    ...(onlyKind
      ? [
          `${col(FREEZE_STATS[onlyKind].platformSessions)} = COUNT(*) WHERE platform == "${
            FREEZE_STATS[onlyKind].platform
          }"`,
        ]
      : []),
    ...kinds.map(
      (kind) =>
        `${col(FREEZE_STATS[kind].freezeSessions)} = COUNT(*) WHERE ${FREEZE_STATS[kind].count} > 0`
    ),
  ];
};

/**
 * Whether the sessions running in the range, or the `FREEZE_REPORTS_LOOKBACK_MS` before `end` if
 * longer, had each kind of freeze: whether the application's SDKs report them at all, of any
 * release or OS.
 */
export const getMobileFreezeReports = async ({
  esClient,
  indices,
  serviceName,
  start,
  end,
  environment,
}: {
  esClient: TracedElasticsearchClient;
  indices: MobileSummaryIndices;
  serviceName: string;
  start: number;
  end: number;
  environment?: string;
}): Promise<FreezeReports> => {
  const query = mobileSessionSummaries(indices).pipe`STATS ${[
    Builder.expression.where([
      esql.exp`${resultColumn('anrs')} = COUNT(*)`,
      esql.exp`anr_count > 0`,
    ]),
    Builder.expression.where([
      esql.exp`${resultColumn('hangs')} = COUNT(*)`,
      esql.exp`hang_count > 0`,
    ]),
  ]}`;
  const [row] = await runEsql<FreezeReportsRow>(
    esClient,
    'get_mobile_summary_freeze_reports',
    query,
    mobileSummariesScopeQuery({
      serviceName,
      environment,
      start: Math.min(start, end - FREEZE_REPORTS_LOOKBACK_MS),
      end,
      overlap: true,
    })
  );
  return {
    anr: (row?.[RESULT_COLUMNS.anrs] ?? 0) > 0,
    hang: (row?.[RESULT_COLUMNS.hangs] ?? 0) > 0,
  };
};

/**
 * Whether a score can be given for a range starting at `start`: only when the summaries are known
 * to start by then (`MobileSummariesCoverage.scoredFrom`), as a score needs every session of it.
 */
export const canScoreMobileRange = (start: number, scoredFrom: number | null): boolean =>
  scoredFrom !== null && start >= scoredFrom;

/**
 * The period of equal length before `[start, end)`, or null when it starts before `summariesFrom`
 * (`SummariesReach.from`), as the summaries can't hold all of its sessions, or there are no
 * summaries: a delta against missing sessions would look like growth.
 */
export const previousPeriodInSummaries = (
  start: number,
  end: number,
  summariesFrom: number | null
): { start: number; end: number } | null => {
  const previous = getPreviousPeriod(start, end);
  return summariesFrom !== null && previous.start >= summariesFrom ? previous : null;
};
