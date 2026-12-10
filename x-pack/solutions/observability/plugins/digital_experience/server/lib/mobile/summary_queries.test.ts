/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { RESULT_COLUMNS } from '../../../common/mobile/fields';
import { FREEZE_REPORTS_LOOKBACK_MS } from '../../../common/mobile/freezes';
import {
  MOBILE_CRASH_GROUPS_READ_PATTERN,
  MOBILE_SESSIONS_READ_PATTERN,
} from '../../../common/sessions';
import {
  MAX_RELEASE_ROWS,
  getMobileFreezeReports,
  mobileCrashGroupsQuery,
  mobileCrashGroupsScopeQuery,
  mobileCrashRateSeriesQuery,
  mobileEnvironmentsQuery,
  mobileKpiQuery,
  mobileLatestCrashGroupSummaryQuery,
  mobileOsNamesQuery,
  mobileReleasesQuery,
  mobileSessionSummaries,
  mobileSummariesScopeQuery,
  mobileSummaryFreezeStats,
  mobileSummaryKpiStats,
  previousPeriodInSummaries,
} from './summary_queries';
import { LOCAL_INDICES, resolveIndices } from '../../../common/indices';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-09T12:00:00Z');
const start = NOW - DAY_MS;
const end = NOW;

const filtersOf = (query: estypes.QueryDslQueryContainer): estypes.QueryDslQueryContainer[] =>
  query && 'bool' in query ? [query.bool?.filter ?? []].flat() : [];

describe('mobileSummaryKpiStats', () => {
  it('names the columns KpiRow reads', () => {
    const names = mobileSummaryKpiStats().map((stat) => stat.split(' = ')[0]);

    expect(names).toEqual([
      RESULT_COLUMNS.docs,
      RESULT_COLUMNS.sessions,
      RESULT_COLUMNS.users,
      RESULT_COLUMNS.exceptions,
      RESULT_COLUMNS.crashedSessions,
      RESULT_COLUMNS.crashedUsers,
      RESULT_COLUMNS.coldStart,
      RESULT_COLUMNS.coldStarts,
      RESULT_COLUMNS.warmStart,
      RESULT_COLUMNS.warmStarts,
    ]);
  });

  it('counts the crashed sessions and users from the native crashes', () => {
    const stats = mobileSummaryKpiStats();

    expect(stats).toContain('crashed_sessions = COUNT(*) WHERE native_crash_count > 0');
    expect(stats).toContain(
      'crashed_users = COUNT_DISTINCT(app.installation_id) WHERE native_crash_count > 0'
    );
  });
});

describe('mobileSummaryFreezeStats', () => {
  it('counts both kinds without platform sessions when both are reported', () => {
    expect(mobileSummaryFreezeStats({ anr: true, hang: true })).toEqual([
      'anr_sessions = COUNT(*) WHERE anr_count > 0',
      'hang_sessions = COUNT(*) WHERE hang_count > 0',
    ]);
  });

  it('counts the platform sessions of the only kind reported', () => {
    expect(mobileSummaryFreezeStats({ anr: true, hang: false })).toEqual([
      'android_sessions = COUNT(*) WHERE platform == "android"',
      'anr_sessions = COUNT(*) WHERE anr_count > 0',
    ]);
    expect(mobileSummaryFreezeStats({ anr: false, hang: true })).toEqual([
      'ios_sessions = COUNT(*) WHERE platform == "ios"',
      'hang_sessions = COUNT(*) WHERE hang_count > 0',
    ]);
  });

  it('counts nothing when no kind is reported', () => {
    expect(mobileSummaryFreezeStats({ anr: false, hang: false })).toEqual([]);
  });
});

describe('mobileSummariesScopeQuery', () => {
  it('applies the terms only when set', () => {
    const bare = filtersOf(mobileSummariesScopeQuery({ start, end, overlap: false }));
    const full = filtersOf(
      mobileSummariesScopeQuery({
        serviceName: 'shop',
        osName: 'Android',
        release: '1.2.0',
        start,
        end,
        overlap: false,
      })
    );

    expect(JSON.stringify(bare)).not.toMatch(/service\.name|os\.name|app\.version/);
    expect(full).toEqual(
      expect.arrayContaining([
        { term: { 'service.name': 'shop' } },
        { term: { 'os.name': 'Android' } },
        { term: { 'app.version': '1.2.0' } },
      ])
    );
  });

  it('filters the environment on the summaries field', () => {
    const filters = filtersOf(
      mobileSummariesScopeQuery({ environment: 'production', start, end, overlap: false })
    );

    expect(filters).toContainEqual({
      bool: { should: [{ term: { environment: 'production' } }], minimum_should_match: 1 },
    });
  });

  it('reads the sessions that start in the range', () => {
    const filters = filtersOf(mobileSummariesScopeQuery({ start, end, overlap: false }));

    expect(filters).toContainEqual({
      range: { start_time: { gte: start, lt: end, format: 'epoch_millis' } },
    });
  });

  it('reads the sessions that overlap the range', () => {
    const filters = filtersOf(mobileSummariesScopeQuery({ start, end, overlap: true }));

    expect(filters).toEqual(
      expect.arrayContaining([
        { range: { start_time: { lte: new Date(end).toISOString() } } },
        { range: { end_time: { gte: new Date(start).toISOString() } } },
      ])
    );
    expect(JSON.stringify(filters)).not.toContain('"lt"');
  });
});

describe('mobileCrashGroupsScopeQuery', () => {
  const base = { serviceName: 'shop', start, end };

  it('applies the release and OS only when set', () => {
    const bare = JSON.stringify(mobileCrashGroupsScopeQuery({ ...base, kind: 'crashes' }));
    const full = filtersOf(
      mobileCrashGroupsScopeQuery({ ...base, osName: 'iOS', release: '2.0', kind: 'crashes' })
    );

    expect(bare).not.toMatch(/os\.name|"release"/);
    expect(full).toEqual(
      expect.arrayContaining([{ term: { 'os.name': 'iOS' } }, { term: { release: '2.0' } }])
    );
  });

  it('maps the Crashes tab kinds to the summary kinds', () => {
    expect(filtersOf(mobileCrashGroupsScopeQuery({ ...base, kind: 'crashes' }))).toContainEqual({
      terms: { kind: ['crash'] },
    });
    expect(filtersOf(mobileCrashGroupsScopeQuery({ ...base, kind: 'freezes' }))).toContainEqual({
      terms: { kind: ['anr', 'hang'] },
    });
  });

  it('keeps the groups with a crash in the range, not those whose crashes only span it', () => {
    const filters = filtersOf(mobileCrashGroupsScopeQuery({ ...base, kind: 'crashes' }));

    expect(filters).toContainEqual({
      range: { times: { gte: start, lt: end, format: 'epoch_millis' } },
    });
  });
});

describe('mobile summaries queries', () => {
  it.each([
    ['KPIs', mobileKpiQuery(LOCAL_INDICES)],
    ['releases', mobileReleasesQuery(LOCAL_INDICES)],
    ['OS names', mobileOsNamesQuery(LOCAL_INDICES)],
    ['environments', mobileEnvironmentsQuery(mobileSessionSummaries(LOCAL_INDICES))],
    ['crash rate series', mobileCrashRateSeriesQuery(LOCAL_INDICES, { value: 300, unit: 's' })],
  ])('reads the %s from the session summaries, their unmapped fields as null', (_name, query) => {
    expect(query.toRequest().query).toMatch(
      new RegExp(`^SET unmapped_fields = "nullify"; FROM ${MOBILE_SESSIONS_READ_PATTERN}\\b`)
    );
  });

  it('reads the summaries of the remote clusters the request searches too', () => {
    const indices = resolveIndices(['eu-west']);

    expect(mobileKpiQuery(indices).toRequest().query).toContain(
      `FROM ${MOBILE_SESSIONS_READ_PATTERN}, eu-west:${MOBILE_SESSIONS_READ_PATTERN}`
    );
    expect(mobileCrashGroupsQuery(indices, { start, end }).toRequest().query).toContain(
      `FROM ${MOBILE_CRASH_GROUPS_READ_PATTERN}, eu-west:${MOBILE_CRASH_GROUPS_READ_PATTERN}`
    );
  });

  it('reads the crash group summaries with their unmapped fields as null', () => {
    expect(mobileCrashGroupsQuery(LOCAL_INDICES, { start, end }).toRequest().query).toMatch(
      new RegExp(`^SET unmapped_fields = "nullify"; FROM ${MOBILE_CRASH_GROUPS_READ_PATTERN}\\b`)
    );
  });

  it("keeps the index of the latest crash group summary through the crashes' grouping", () => {
    const { query } = mobileLatestCrashGroupSummaryQuery(LOCAL_INDICES, 'fp', {
      start,
      end,
    }).toRequest();

    // The grouping drops any column it does not carry, and the KEEP after it needs `_index`
    expect(query).toMatch(/FROM [^|]+ METADATA _index/);
    expect(query).toContain('_index = LAST(_index, times)');
    expect(query.indexOf('_index = LAST(_index, times)')).toBeLessThan(query.indexOf('KEEP'));
  });

  it('counts the sessions per release, most first, up to MAX_RELEASE_ROWS', () => {
    const { query } = mobileReleasesQuery(LOCAL_INDICES).toRequest();

    expect(query).toContain('STATS sessions = COUNT(*) BY release = app.version');
    expect(query).toContain('SORT sessions DESC, release DESC');
    expect(query).toContain(`LIMIT ${MAX_RELEASE_ROWS}`);
  });

  it('buckets the sessions and crashed sessions by their start time', () => {
    const { query } = mobileCrashRateSeriesQuery(LOCAL_INDICES, {
      value: 300,
      unit: 's',
    }).toRequest();

    expect(query).toContain('EVAL @timestamp = start_time');
    expect(query).toContain(
      'crashed_sessions = COUNT(*) WHERE native_crash_count > 0 BY bucket = TBUCKET(300 seconds)'
    );
    expect(query).toContain('SORT bucket ASC');
  });
});

describe('previousPeriodInSummaries', () => {
  it('is the period before a 24 hour range', () => {
    expect(previousPeriodInSummaries(start, end, NOW - 30 * DAY_MS)).toEqual({
      start: start - DAY_MS,
      end: start,
    });
  });

  it('is null when the period before a 20 day range starts before the summaries', () => {
    expect(previousPeriodInSummaries(NOW - 20 * DAY_MS, end, NOW - 30 * DAY_MS)).toBeNull();
  });

  it('is null when the summaries cover less than the previous period, as 8 days do for a 7 day range', () => {
    expect(previousPeriodInSummaries(NOW - 7 * DAY_MS, NOW, NOW - 8 * DAY_MS)).toBeNull();
  });

  it('is null without summaries', () => {
    expect(previousPeriodInSummaries(start, end, null)).toBeNull();
  });
});

describe('getMobileFreezeReports', () => {
  const setup = (row: Record<string, number> | undefined) => {
    const esql = jest.fn().mockResolvedValue({ hits: row ? [row] : [] });
    const esClient = { esql } as unknown as TracedElasticsearchClient;
    return { esql, esClient };
  };

  it('reads the session summaries of the lookback before the end', async () => {
    const { esql, esClient } = setup({ anrs: 3, hangs: 0 });

    const reports = await getMobileFreezeReports({
      esClient,
      indices: LOCAL_INDICES,
      serviceName: 'shop',
      start: end,
      end,
    });

    expect(reports).toEqual({ anr: true, hang: false });
    const [, request] = esql.mock.calls[0];
    expect(request.query).toContain(`FROM ${MOBILE_SESSIONS_READ_PATTERN}`);
    expect(request.query).toContain('anr_count > 0');
    expect(request.query).toContain('hang_count > 0');
    expect(JSON.stringify(request.filter)).toContain(
      JSON.stringify({
        range: { end_time: { gte: new Date(end - FREEZE_REPORTS_LOOKBACK_MS).toISOString() } },
      })
    );
  });

  // Or a range longer than the lookback would show freezes that its freeze rates say none of.
  it('reads the whole range when it is longer than the lookback', async () => {
    const { esql, esClient } = setup({ anrs: 0, hangs: 1 });
    const longStart = end - 2 * FREEZE_REPORTS_LOOKBACK_MS;

    await getMobileFreezeReports({
      esClient,
      indices: LOCAL_INDICES,
      serviceName: 'shop',
      start: longStart,
      end,
    });

    const [, request] = esql.mock.calls[0];
    expect(JSON.stringify(request.filter)).toContain(
      JSON.stringify({ range: { end_time: { gte: new Date(longStart).toISOString() } } })
    );
  });

  it('reports no freezes without sessions', async () => {
    const { esClient } = setup(undefined);

    expect(
      await getMobileFreezeReports({
        esClient,
        indices: LOCAL_INDICES,
        serviceName: 'shop',
        start: end,
        end,
      })
    ).toEqual({
      anr: false,
      hang: false,
    });
  });
});
