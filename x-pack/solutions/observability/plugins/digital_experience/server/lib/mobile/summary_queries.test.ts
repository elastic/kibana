/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { BasicPrettyPrinter, Parser, type ComposerQuery } from '@elastic/esql';
import type { ESQLAstCommand, ESQLAstExpression, ESQLAstForkCommand } from '@elastic/esql/types';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { RESULT_COLUMNS } from '../../../common/mobile/fields';
import { FREEZE_REPORTS_LOOKBACK_MS } from '../../../common/mobile/freezes';
import {
  MOBILE_CRASH_GROUPS_READ_PATTERN,
  MOBILE_SESSIONS_READ_PATTERN,
} from '../../../common/sessions';
import {
  CRASH_GROUP_FILTER_FIELDS,
  MAX_RELEASE_ROWS,
  MOBILE_SUMMARY_STATS,
  SESSION_FILTER_FIELDS,
  getMobileFreezeReports,
  mobileCrashGroupBreakdownQuery,
  mobileCrashGroupHistoryQuery,
  mobileCrashGroupsQuery,
  mobileCrashGroupsScopeQuery,
  mobileCrashRateSeriesQuery,
  mobileCrashesIn,
  mobileEnvironmentsQuery,
  mobileFilterClauses,
  mobileFilterOptionsQuery,
  mobileKpiQuery,
  mobileLatestCrashGroupSummaryQuery,
  mobilePlatformsQuery,
  mobileReleaseFirstSeenQuery,
  mobileReleaseHistoryScopeQuery,
  mobileSessionSummaries,
  mobileSummariesScopeQuery,
  mobileSummaryFreezeStats,
  mobileSummaryKpiStats,
  previousPeriodInSummaries,
} from './summary_queries';
import { VERSION_PATTERN } from './queries';
import {
  MOBILE_FRUSTRATED_CONDITION,
  MOBILE_TOLERATING_CONDITION,
} from '../helpers/experience_rating';
import {
  MOBILE_FILTER_MAX_LENGTHS,
  OS_MAJOR_PATTERN,
  OS_MAJOR_VERSION_PATTERN,
} from '../../../common/mobile/mobile_filters';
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
      RESULT_COLUMNS.frustratedSessions,
      RESULT_COLUMNS.toleratingSessions,
      RESULT_COLUMNS.crashedUsers,
      RESULT_COLUMNS.coldStart,
      RESULT_COLUMNS.coldStarts,
      RESULT_COLUMNS.warmStart,
      RESULT_COLUMNS.warmStarts,
      RESULT_COLUMNS.failedHttpRequests,
      RESULT_COLUMNS.requestLatency,
    ]);
  });

  it('divides the failed requests by the requests, and the duration by the timed requests', () => {
    const stats = mobileSummaryKpiStats();

    expect(stats).toContain(
      'failed_http_requests = CASE(SUM(http_request_count) > 0, TO_DOUBLE(SUM(http_failed_request_count)) / SUM(http_request_count), NULL)'
    );
    expect(stats).toContain(
      'request_latency = CASE(SUM(http_request_duration.count) > 0, TO_DOUBLE(SUM(http_request_duration.sum_ms)) / SUM(http_request_duration.count), NULL)'
    );
  });

  it('counts the crashed sessions and users from the native crashes', () => {
    const stats = mobileSummaryKpiStats();

    expect(stats).toContain('crashed_sessions = COUNT(*) WHERE native_crash_count > 0');
    expect(stats).toContain(
      'crashed_users = COUNT_DISTINCT(app.installation_id) WHERE native_crash_count > 0'
    );
  });
});

describe('the frustrated and tolerating sessions stats', () => {
  it('count the sessions of each rating, with the guarded cold-start division', () => {
    const stats = mobileSummaryKpiStats();

    expect(stats).toContain(
      `frustrated_sessions = COUNT(*) WHERE ${MOBILE_FRUSTRATED_CONDITION}`
    );
    expect(stats).toContain(`tolerating_sessions = COUNT(*) WHERE ${MOBILE_TOLERATING_CONDITION}`);
    expect(MOBILE_SUMMARY_STATS.toleratingSessions).toContain(
      'app_start.cold.count > 0 AND app_start.cold.sum_ms / app_start.cold.count > 5000'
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

describe('mobileFilterClauses', () => {
  it('has no clause without filters', () => {
    expect(mobileFilterClauses()).toEqual([]);
    expect(mobileFilterClauses({})).toEqual([]);
  });

  it('keeps any included value of a filter and none of its excluded ones', () => {
    expect(
      mobileFilterClauses({
        device: [
          { value: 'iPhone15,2', exclude: false },
          { value: 'Pixel 8', exclude: false },
          { value: 'SM-G991B', exclude: true },
        ],
      })
    ).toEqual([
      { terms: { 'device.model': ['iPhone15,2', 'Pixel 8'] } },
      { bool: { must_not: [{ terms: { 'device.model': ['SM-G991B'] } }] } },
    ]);
  });

  it('reads the release that crashed on the crash group summaries', () => {
    expect(
      mobileFilterClauses(
        { release: [{ value: '2.0', exclude: false }] },
        CRASH_GROUP_FILTER_FIELDS
      )
    ).toEqual([{ terms: { release: ['2.0'] } }]);
  });

  it('matches an OS version on its OS name and any version of its major', () => {
    expect(mobileFilterClauses({ osVersion: [{ value: 'iOS 18', exclude: false }] })).toEqual([
      {
        bool: {
          should: [
            {
              bool: {
                filter: [
                  { term: { 'os.name': 'iOS' } },
                  {
                    bool: {
                      should: [
                        { term: { 'os.version': '18' } },
                        { prefix: { 'os.version': '18.' } },
                      ],
                      minimum_should_match: 1,
                    },
                  },
                ],
              },
            },
          ],
          minimum_should_match: 1,
        },
      },
    ]);
  });

  it('matches nothing for an OS version without a numeric major, and excludes nothing for it', () => {
    const [included] = mobileFilterClauses({ osVersion: [{ value: 'iOS', exclude: false }] });
    const [excluded] = mobileFilterClauses({ osVersion: [{ value: 'iOS', exclude: true }] });

    expect(JSON.stringify(included)).toContain('match_none');
    expect(excluded).toEqual({
      bool: {
        must_not: [{ bool: { should: [{ match_none: {} }], minimum_should_match: 1 } }],
      },
    });
  });
});

describe('mobileSummariesScopeQuery', () => {
  it('applies the KQL query, translated, only when set', () => {
    const kuery = { match_phrase: { 'device.model': 'Pixel 8' } };

    expect(
      filtersOf(mobileSummariesScopeQuery({ kuery, start, end, overlap: false }))
    ).toContainEqual(kuery);
    expect(
      filtersOf(
        mobileCrashGroupsScopeQuery({ serviceName: 'shop', kuery, start, end, kind: 'crashes' })
      )
    ).toContainEqual(kuery);
    expect(
      filtersOf(mobileReleaseHistoryScopeQuery({ serviceName: 'shop', kuery }))
    ).toContainEqual(kuery);
    expect(JSON.stringify(mobileSummariesScopeQuery({ start, end, overlap: false }))).not.toMatch(
      /Pixel/
    );
  });

  it('applies the terms only when set', () => {
    const bare = filtersOf(mobileSummariesScopeQuery({ start, end, overlap: false }));
    const full = filtersOf(
      mobileSummariesScopeQuery({
        serviceName: 'shop',
        filters: {
          os: [{ value: 'Android', exclude: false }],
          release: [{ value: '1.2.0', exclude: false }],
        },
        start,
        end,
        overlap: false,
      })
    );

    expect(JSON.stringify(bare)).not.toMatch(/service\.name|os\.name|app\.version/);
    expect(full).toEqual(
      expect.arrayContaining([
        { term: { 'service.name': 'shop' } },
        { terms: { 'os.name': ['Android'] } },
        { terms: { 'app.version': ['1.2.0'] } },
      ])
    );
  });

  it('keeps the sessions that showed an included screen, and those that never showed an excluded one', () => {
    const screen = [
      { value: 'Checkout', exclude: false },
      { value: 'Splash', exclude: true },
    ];
    const clauses = [
      { terms: { screen_names: ['Checkout'] } },
      { bool: { must_not: [{ terms: { screen_names: ['Splash'] } }] } },
    ];

    expect(
      filtersOf(mobileSummariesScopeQuery({ filters: { screen }, start, end, overlap: false }))
    ).toEqual(expect.arrayContaining(clauses));
    expect(
      filtersOf(
        mobileCrashGroupsScopeQuery({
          serviceName: 'shop',
          filters: { screen },
          start,
          end,
          kind: 'crashes',
        })
      )
    ).toEqual(expect.arrayContaining(clauses));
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

  it('applies the filters only when set, the release on the one that crashed', () => {
    const bare = JSON.stringify(mobileCrashGroupsScopeQuery({ ...base, kind: 'crashes' }));
    const full = filtersOf(
      mobileCrashGroupsScopeQuery({
        ...base,
        filters: {
          os: [{ value: 'iOS', exclude: false }],
          release: [{ value: '2.0', exclude: false }],
          country: [{ value: 'FR', exclude: true }],
        },
        kind: 'crashes',
      })
    );

    expect(bare).not.toMatch(/os\.name|"release"|geo\.country_iso/);
    expect(full).toEqual(
      expect.arrayContaining([
        { terms: { 'os.name': ['iOS'] } },
        { terms: { release: ['2.0'] } },
        { bool: { must_not: [{ terms: { 'geo.country_iso': ['FR'] } }] } },
      ])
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
    [
      'filter options',
      mobileFilterOptionsQuery(mobileSessionSummaries(LOCAL_INDICES), 'release', {
        fields: SESSION_FILTER_FIELDS,
        count: 'COUNT(*)',
      }),
    ],
    ['platforms', mobilePlatformsQuery(LOCAL_INDICES)],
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

    // Both branches of the grouping drop any column they do not carry, and the final KEEP needs it
    expect(query).toMatch(/FROM [^|]+ METADATA _index/);
    expect(query).toContain('_index = LAST(_index, times)');
    expect(query.match(/KEEP [^)|]*, _index\)/g)).toHaveLength(2);
  });

  it('counts the sessions per release, most first, up to MAX_RELEASE_ROWS', () => {
    const { query } = mobileFilterOptionsQuery(mobileSessionSummaries(LOCAL_INDICES), 'release', {
      fields: SESSION_FILTER_FIELDS,
      count: 'COUNT(*)',
    }).toRequest();

    expect(query).toContain('EVAL value = `app.version`');
    expect(query).toContain('WHERE value IS NOT NULL AND value != ""');
    expect(query).toContain('STATS count = COUNT(*) BY value');
    expect(query).toContain('SORT count DESC, value DESC');
    expect(query).toContain(`LIMIT ${MAX_RELEASE_ROWS}`);
  });

  it('lists the most used releases newest first as versions, then the other values as text', () => {
    const { query } = mobileFilterOptionsQuery(mobileSessionSummaries(LOCAL_INDICES), 'release', {
      fields: SESSION_FILTER_FIELDS,
      count: 'COUNT(*)',
    }).toRequest();

    expect(query).toContain(
      `LIMIT ${MAX_RELEASE_ROWS} | SORT CASE(value RLIKE "${VERSION_PATTERN}", TO_VERSION(value), NULL) DESC NULLS LAST, value DESC`
    );
  });

  it('counts each screen of a session, one row per screen it showed', () => {
    const { query } = mobileFilterOptionsQuery(mobileSessionSummaries(LOCAL_INDICES), 'screen', {
      fields: SESSION_FILTER_FIELDS,
      count: 'COUNT(*)',
    }).toRequest();

    expect(query).toContain(
      'EVAL value = screen_names | MV_EXPAND value | WHERE value IS NOT NULL AND value != ""'
    );
    expect(
      mobileFilterOptionsQuery(mobileSessionSummaries(LOCAL_INDICES), 'device', {
        fields: SESSION_FILTER_FIELDS,
        count: 'COUNT(*)',
      }).toRequest().query
    ).not.toContain('MV_EXPAND');
  });

  it('leaves out the values the filter cannot take before counting, so none pushes one out', () => {
    const queryOf = (name: 'device' | 'osVersion') =>
      mobileFilterOptionsQuery(mobileSessionSummaries(LOCAL_INDICES), name, {
        fields: SESSION_FILTER_FIELDS,
        count: 'COUNT(*)',
      }).toRequest().query;

    expect(queryOf('device')).toContain(
      `WHERE LENGTH(value) <= ${MOBILE_FILTER_MAX_LENGTHS.device} | STATS count`
    );
    expect(queryOf('device')).not.toContain('RLIKE');
    expect(queryOf('osVersion')).toContain(
      `WHERE LENGTH(value) <= ${MOBILE_FILTER_MAX_LENGTHS.osVersion} | WHERE value RLIKE "${OS_MAJOR_VERSION_PATTERN}" | STATS count`
    );
  });

  it('lists the options of the other filters most counted first', () => {
    const { query } = mobileFilterOptionsQuery(mobileSessionSummaries(LOCAL_INDICES), 'device', {
      fields: SESSION_FILTER_FIELDS,
      count: 'COUNT(*)',
    }).toRequest();

    expect(query).not.toContain('TO_VERSION');
    expect(query).toMatch(/SORT count DESC, value DESC \| LIMIT \d+$/);
  });

  it('groups the OS versions by OS name and major, as the OS version filter reads them', () => {
    const { query } = mobileFilterOptionsQuery(mobileSessionSummaries(LOCAL_INDICES), 'osVersion', {
      fields: SESSION_FILTER_FIELDS,
      count: 'COUNT(*)',
    }).toRequest();

    expect(query).toContain('CONCAT(`os.name`, " ", MV_FIRST(SPLIT(`os.version`, ".")))');
  });

  it('lists no OS version without a numeric major, which would read back as another OS name', () => {
    const { query } = mobileFilterOptionsQuery(mobileSessionSummaries(LOCAL_INDICES), 'osVersion', {
      fields: SESSION_FILTER_FIELDS,
      count: 'COUNT(*)',
    }).toRequest();

    expect(query).toContain(
      `EVAL value = CASE(MV_FIRST(SPLIT(\`os.version\`, ".")) RLIKE "${OS_MAJOR_PATTERN}", CONCAT(\`os.name\`, " ", MV_FIRST(SPLIT(\`os.version\`, "."))), NULL)`
    );
  });

  it('counts the crashes per value of the crash group summaries, the release the one that crashed', () => {
    const { query } = mobileFilterOptionsQuery(
      mobileCrashesIn(LOCAL_INDICES, { start, end }),
      'release',
      { fields: CRASH_GROUP_FILTER_FIELDS, count: 'SUM(count)' }
    ).toRequest();

    expect(query).toContain('EVAL value = release |');
    expect(query).toContain('STATS count = SUM(count) BY value');
  });

  it('reads the platforms as one VALUES column', () => {
    expect(mobilePlatformsQuery(LOCAL_INDICES).toRequest().query).toContain(
      'STATS platforms = VALUES(platform)'
    );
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

describe('withCrashesIn', () => {
  const range = { start, end };

  /** The query's commands around its FORK and those of each branch, as the parser reads them. */
  const forkOf = (query: ComposerQuery) => {
    const { root, errors } = Parser.parse(query.toRequest().query);
    const { commands } = root;
    const index = commands.findIndex(({ name }) => name === 'fork');
    const fork = commands[index] as ESQLAstForkCommand;
    const [whole, cutThrough] = fork.args.map(({ child }) => child.commands);
    return {
      errors,
      before: commands[index - 1],
      after: commands[index + 1],
      names: commands.map(({ name }) => name),
      whole,
      cutThrough,
    };
  };
  const printed = (commands: readonly ESQLAstCommand[]) =>
    commands.map((command) => BasicPrettyPrinter.command(command));
  const keptOf = (commands: readonly ESQLAstCommand[]) => {
    const keep = commands.find(({ name }) => name === 'keep');
    return keep?.args.map((column) => BasicPrettyPrinter.expression(column as ESQLAstExpression));
  };

  it.each([
    ['crash groups', mobileCrashGroupsQuery(LOCAL_INDICES, range)],
    ['crash group history', mobileCrashGroupHistoryQuery(LOCAL_INDICES, ['abc'], range)],
    [
      'crash group breakdown',
      mobileCrashGroupBreakdownQuery(LOCAL_INDICES, 'abc', 'releases', range),
    ],
    ["crash group's latest crash", mobileLatestCrashGroupSummaryQuery(LOCAL_INDICES, 'abc', range)],
    [
      'crash filter options',
      mobileFilterOptionsQuery(mobileCrashesIn(LOCAL_INDICES, range), 'network', {
        fields: CRASH_GROUP_FILTER_FIELDS,
        count: 'SUM(count)',
      }),
    ],
  ])(
    'splits the summaries of the %s query in one FORK, then drops its branch column',
    (_name, query) => {
      const { errors, before, after, names } = forkOf(query);

      expect(errors).toEqual([]);
      expect(names.filter((name) => name === 'fork')).toHaveLength(1);
      expect(names).not.toContain('mv_expand');
      expect(BasicPrettyPrinter.command(before)).toBe(
        'EVAL whole = (first_time >= TO_DATETIME(?crashes_from) AND last_time < TO_DATETIME(?crashes_to))'
      );
      expect(BasicPrettyPrinter.command(after)).toBe('DROP _fork');
    }
  );

  it('keeps the summaries inside the range as stored, one row each', () => {
    const { whole } = forkOf(mobileCrashGroupsQuery(LOCAL_INDICES, range));

    expect(printed(whole)).toEqual([
      'WHERE whole',
      'EVAL count = TO_LONG(count)',
      expect.stringMatching(/^KEEP /),
    ]);
  });

  it('counts and dates the summaries the range cuts through from their crashes in it', () => {
    const { cutThrough } = forkOf(mobileCrashGroupsQuery(LOCAL_INDICES, range));

    expect(cutThrough.map(({ name }) => name)).toEqual([
      'where',
      'mv_expand',
      'where',
      'stats',
      'eval',
      'keep',
    ]);
    expect(printed(cutThrough.slice(0, 3))).toEqual([
      'WHERE NOT whole',
      'MV_EXPAND times',
      'WHERE times >= TO_DATETIME(?crashes_from) AND times < TO_DATETIME(?crashes_to)',
    ]);
    expect(BasicPrettyPrinter.command(cutThrough[3])).toMatch(
      /^STATS expanded = COUNT\(\*\), first_time = MIN\(times\), range_last = MAX\(times\), .* BY `session\.id`, `service\.name`, fingerprint, kind$/
    );
    expect(BasicPrettyPrinter.command(cutThrough[4])).toBe(
      'EVAL count = expanded, last_time = range_last'
    );
  });

  // FORK fails on branches whose columns differ, and the queries after it read all of these.
  it('keeps the same columns in both branches, in the same order', () => {
    const { whole, cutThrough } = forkOf(mobileCrashGroupsQuery(LOCAL_INDICES, range));

    expect(keptOf(whole)).toEqual([
      '`session.id`',
      '`service.name`',
      'fingerprint',
      'kind',
      'count',
      'first_time',
      'last_time',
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
      'screen_names',
    ]);
    expect(keptOf(cutThrough)).toEqual(keptOf(whole));
    // A list keeps every crash's screens, which LAST would cut to one of them
    expect(BasicPrettyPrinter.command(cutThrough[3])).toContain(
      'screen_names = VALUES(screen_names)'
    );
  });
});

describe('mobileCrashGroupBreakdownQuery', () => {
  it('totals the grouped values before sorting and limiting them', () => {
    const { query } = mobileCrashGroupBreakdownQuery(LOCAL_INDICES, 'abc', 'releases', {
      start,
      end,
    }).toRequest();
    const stats = query.indexOf('| STATS');
    const inlineStats = query.indexOf('| INLINE STATS');
    const sort = query.indexOf('| SORT');
    const limit = query.indexOf('| LIMIT');

    expect(stats).toBeGreaterThan(-1);
    expect(inlineStats).toBeGreaterThan(stats);
    expect(sort).toBeGreaterThan(inlineStats);
    expect(limit).toBeGreaterThan(sort);
  });

  it('breaks the devices down by the name shown, not the identifier the device filter matches', () => {
    const { query } = mobileCrashGroupBreakdownQuery(LOCAL_INDICES, 'abc', 'deviceModels', {
      start,
      end,
    }).toRequest();

    expect(query).toContain('| STATS count = SUM(count) BY value = `device.model_name`');
  });
});

describe('mobileReleaseFirstSeenQuery', () => {
  it('groups by release before taking the application first session, then drops empty releases', () => {
    const { query } = mobileReleaseFirstSeenQuery(LOCAL_INDICES).toRequest();
    const stats = query.indexOf('| STATS first_seen = MIN(start_time) BY release = app.version');
    const inlineStats = query.indexOf('| INLINE STATS app_first_seen = MIN(first_seen)');
    const filter = query.indexOf('| WHERE release IS NOT NULL AND release != ""');

    expect(stats).toBeGreaterThan(-1);
    expect(inlineStats).toBeGreaterThan(stats);
    expect(filter).toBeGreaterThan(inlineStats);
    expect(query.indexOf('| SORT first_seen ASC')).toBeGreaterThan(filter);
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
