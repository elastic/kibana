/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { Builder, esql } from '@elastic/esql';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { MOBILE_PLATFORM } from '../../../common/application_source';
import type { CrashGroupKind } from '../../../common/mobile/crash_groups';
import { FREEZE_KINDS, RESULT_COLUMNS, resultColumn } from '../../../common/mobile/fields';
import type { FreezeKind } from '../../../common/mobile/fields';
import {
  FREEZE_REPORTS_LOOKBACK_MS,
  type FreezeReports,
  type FreezeReportsRow,
} from '../../../common/mobile/freezes';
import { getPreviousPeriod } from '../../../common/mobile/kpis';
import {
  MOBILE_SESSIONS_INDEX_PATTERN,
  SESSIONS_LOOKBACK_DAYS,
  isWithinSessionsRetention,
} from '../../../common/sessions';
import { sessionOverlapFilters } from '../../routes/sessions/list_sessions';
import { runEsql } from '../esql';
import { environmentFilter } from '../helpers/environment';

const ENVIRONMENT_FIELD = 'environment';

const rangeMs = (field: string, range: estypes.QueryDslRangeQuery) => ({
  range: { [field]: range },
});

export interface MobileSummariesScope {
  serviceName?: string;
  osName?: string;
  release?: string;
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
  osName,
  release,
  environment,
  start,
  end,
  overlap,
}: MobileSummariesScope): estypes.QueryDslQueryContainer => ({
  bool: {
    filter: [
      ...(serviceName ? [{ term: { 'service.name': serviceName } }] : []),
      ...(osName ? [{ term: { 'os.name': osName } }] : []),
      ...(release ? [{ term: { 'app.version': release } }] : []),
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

/** The `kind` values of the crash group summaries each Crashes tab kind lists. */
const SUMMARY_KINDS: Readonly<Record<CrashGroupKind, readonly string[]>> = {
  crashes: ['crash'],
  freezes: [FREEZE_KINDS.anr, FREEZE_KINDS.hang],
};

export interface MobileCrashGroupsScope {
  serviceName: string;
  /** The crash's own OS and release, not the session's. */
  osName?: string;
  release?: string;
  environment?: string;
  start: number;
  end: number;
  kind: CrashGroupKind;
}

/** The crash group summaries of `kind` with a crash in `[start, end)`. */
export const mobileCrashGroupsScopeQuery = ({
  serviceName,
  osName,
  release,
  environment,
  start,
  end,
  kind,
}: MobileCrashGroupsScope): estypes.QueryDslQueryContainer => ({
  bool: {
    filter: [
      { term: { 'service.name': serviceName } },
      { terms: { kind: [...SUMMARY_KINDS[kind]] } },
      ...(osName ? [{ term: { 'os.name': osName } }] : []),
      ...(release ? [{ term: { release } }] : []),
      environmentFilter([ENVIRONMENT_FIELD], environment),
      rangeMs('last_time', { gte: start, format: 'epoch_millis' }),
      rangeMs('first_time', { lt: end, format: 'epoch_millis' }),
    ],
  },
});

const col = (name: keyof typeof RESULT_COLUMNS): string => RESULT_COLUMNS[name];

/** The mean start duration of `type` over the sessions that had one; null without any. */
const averageStart = (type: 'cold' | 'warm', column: 'coldStart' | 'warmStart'): string =>
  `${col(column)} = CASE(SUM(app_start.${type}.count) > 0, TO_DOUBLE(SUM(app_start.${type}.sum_ms)) / SUM(app_start.${type}.count), NULL)`;

/**
 * The KPIs of `KpiRow` as `STATS` fields over the session summaries: a session is a document, and
 * only the native crashes count as crashes, as the Overview's crash rate reads them.
 */
export const mobileSummaryKpiStats = (): string[] => [
  `${col('docs')} = COUNT(*)`,
  `${col('sessions')} = COUNT(*)`,
  `${col('users')} = COUNT_DISTINCT(app.installation_id)`,
  `${col('exceptions')} = SUM(exception_count)`,
  `${col('crashedSessions')} = COUNT(*) WHERE native_crash_count > 0`,
  `${col('crashedUsers')} = COUNT_DISTINCT(app.installation_id) WHERE native_crash_count > 0`,
  averageStart('cold', 'coldStart'),
  `${col('coldStarts')} = SUM(app_start.cold.count)`,
  averageStart('warm', 'warmStart'),
  `${col('warmStarts')} = SUM(app_start.warm.count)`,
];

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
 * Whether the sessions running in the `FREEZE_REPORTS_LOOKBACK_MS` before `end` had each kind of
 * freeze: whether the application's SDKs report them at all, of any release or OS.
 */
export const getMobileFreezeReports = async ({
  esClient,
  serviceName,
  end,
  environment,
}: {
  esClient: TracedElasticsearchClient;
  serviceName: string;
  end: number;
  environment?: string;
}): Promise<FreezeReports> => {
  const query = esql.from(MOBILE_SESSIONS_INDEX_PATTERN).pipe`STATS ${[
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
      start: end - FREEZE_REPORTS_LOOKBACK_MS,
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
 * The period of equal length before `[start, end)`, or null when it starts before the summaries'
 * retention, which holds no sessions to compare against.
 */
export const previousPeriodInRetention = (
  start: number,
  end: number,
  now: number = Date.now()
): { start: number; end: number } | null => {
  const previous = getPreviousPeriod(start, end);
  return isWithinSessionsRetention(previous.start, SESSIONS_LOOKBACK_DAYS, now) ? previous : null;
};
