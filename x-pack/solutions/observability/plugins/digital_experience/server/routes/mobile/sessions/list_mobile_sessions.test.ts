/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import type { ExperienceRating } from '../../../../common/experience_rating';
import { translateKuery } from '../../../../common/kuery';
import { LOCAL_INDICES, resolveIndices } from '../../../../common/indices';
import { mobileExperienceQuery } from '../../../lib/helpers/experience_rating';
import { getMobileSessionFilterOptions } from '../get_mobile_filter_options';
import {
  buildListMobileSessionsRequest,
  buildMobileSessionsHistogramRequest,
  listMobileSessions,
  toMobileSessionSummary,
  type StoredMobileSessionDocument,
  withFreeTextTerms,
  type ListMobileSessionsParams,
} from './list_mobile_sessions';

jest.mock('../get_mobile_filter_options', () => ({
  getMobileSessionFilterOptions: jest.fn().mockResolvedValue({
    releases: [{ value: '2.3.0', count: 4 }],
    os: [{ value: 'iOS', count: 4 }],
    osVersions: [{ value: 'iOS 18', count: 4 }],
    devices: [{ value: 'iPhone15,2', count: 4 }],
    networks: [{ value: 'wifi', count: 4 }],
    countries: [{ value: 'NL', count: 4 }],
    screens: [{ value: 'Checkout', count: 4 }],
  }),
}));

const BASE_PARAMS: ListMobileSessionsParams = {
  serviceName: 'shop-ios',
  start: Date.parse('2026-11-10T10:00:00.000Z'),
  end: Date.parse('2026-11-10T11:00:00.000Z'),
  sortField: 'start_time',
  sortDirection: 'desc',
  page: 0,
  perPage: 25,
  indices: LOCAL_INDICES,
};

describe('buildListMobileSessionsRequest', () => {
  it('excludes background-only sessions by default and computes distinct users by app.installation_id', () => {
    const req = buildListMobileSessionsRequest(BASE_PARAMS);

    expect(req.index).toBe(LOCAL_INDICES.mobileSessions);
    expect(req.post_filter).toEqual({
      bool: {
        filter: [{ bool: { must_not: [{ term: { background_only: true } }] } }],
      },
    });
    expect(req.aggs?.kpis).toEqual(
      expect.objectContaining({
        aggs: expect.objectContaining({
          total_users: { cardinality: { field: 'app.installation_id' } },
        }),
      })
    );
    expect(req.aggs?.background_only_hidden).toBeDefined();
  });

  it('lists only the sessions with the rating asked for, and counts every rating apart from it', () => {
    const req = buildListMobileSessionsRequest({
      ...BASE_PARAMS,
      issueFilters: { experience: 'frustrated' },
    });

    expect(req.post_filter).toEqual({
      bool: { filter: expect.arrayContaining([mobileExperienceQuery('frustrated')]) },
    });
    // The counts of the ratings stay what the scope has, as the tiles do while an issue is picked.
    expect(JSON.stringify(req.aggs?.kpis)).toContain('"experience":{"filters"');
    expect(JSON.stringify((req.aggs?.kpis as { filter: unknown }).filter)).not.toContain(
      'native_crash_count'
    );
  });

  it('includes background-only sessions when includeBackground is true', () => {
    const req = buildListMobileSessionsRequest({
      ...BASE_PARAMS,
      issueFilters: { includeBackground: true, withCrashes: true, withFreezes: true },
    });

    expect(req.post_filter).toEqual({
      bool: {
        filter: [
          { range: { crash_count: { gt: 0 } } },
          {
            bool: {
              should: [{ range: { anr_count: { gt: 0 } } }, { range: { hang_count: { gt: 0 } } }],
              minimum_should_match: 1,
            },
          },
        ],
      },
    });
  });

  it('applies the KQL query, with its field-less terms searched across the identifying values, and the mobile filters', () => {
    const translation = translateKuery('Inst-42 and crash_count >= 1');
    if ('issue' in translation) {
      throw new Error(translation.issue);
    }
    const req = buildListMobileSessionsRequest({
      ...BASE_PARAMS,
      kuery: translation.query,
      filters: { release: [{ value: '2.3.0', exclude: false }] },
    });

    const filters = (req.query as { bool: { filter: unknown[] } }).bool.filter;
    expect(filters).toContainEqual({
      bool: {
        filter: [
          {
            bool: {
              should: [
                { wildcard: { search: { value: '*inst-42*' } } },
                {
                  wildcard: {
                    'app.installation_id': { value: '*inst-42*', case_insensitive: true },
                  },
                },
              ],
              minimum_should_match: 1,
            },
          },
          {
            bool: { should: [{ range: { crash_count: { gte: '1' } } }], minimum_should_match: 1 },
          },
        ],
      },
    });
    expect(filters).toContainEqual({ terms: { 'app.version': ['2.3.0'] } });
  });
});

describe('buildMobileSessionsHistogramRequest', () => {
  it('highlights all mobile issue types when no issue filter is active', () => {
    const req = buildMobileSessionsHistogramRequest(BASE_PARAMS);
    const aggs = req.aggs as {
      already_active: { aggs: { with_issues: { filter: { bool: { should: unknown[] } } } } };
    };
    expect(aggs.already_active.aggs.with_issues.filter.bool.should).toHaveLength(4);
  });

  it('narrows the chart to the rating asked for, as the list does', () => {
    const req = buildMobileSessionsHistogramRequest({
      ...BASE_PARAMS,
      issueFilters: { experience: 'good' },
    });

    expect(req.query).toEqual({
      bool: { filter: expect.arrayContaining([mobileExperienceQuery('good')]) },
    });
  });

  it('does not narrow the chart by rating when none is picked', () => {
    const req = buildMobileSessionsHistogramRequest(BASE_PARAMS);

    expect(JSON.stringify(req.query)).not.toContain('native_crash_count');
  });
});

describe('toMobileSessionSummary', () => {
  it('extracts averages, cluster alias, and backgroundOnly flag', () => {
    const summary = toMobileSessionSummary(
      {
        session: { id: 'sess-1' },
        service: { name: 'shop-ios' },
        start_time: '2026-11-10T10:00:00.000Z',
        end_time: '2026-11-10T10:05:00.000Z',
        duration_ms: 300_000,
        event_count: 20,
        crash_count: 1,
        native_crash_count: 1,
        exception_count: 2,
        anr_count: 0,
        perceived_anr_count: 0,
        hang_count: 1,
        app_start: { cold: { sum_ms: 1200, count: 2 }, warm: { sum_ms: 0, count: 0 } },
        screen_view_count: 4,
        screen_names: ['Home', 'Checkout'],
        tap_count: 7,
        http_request_count: 5,
        http_failed_request_count: 1,
        http_request_duration: { sum_ms: 500, count: 2 },
        background_only: false,
        platform: 'ios',
        environment: 'production',
        user: { key: 'ana@example.com' },
        app: {
          version: '2.3.0',
          build_id: '230',
          installation_id: 'install-1',
          framework: null,
        },
        device: { model: 'iPhone15,2', manufacturer: 'Apple' },
        os: { name: 'iOS', version: '18.1' },
        network: { connection_type: 'wifi' },
        geo: { country_iso: 'NL', region: 'NH', city: 'Amsterdam' },
      },
      'eu-west:digital-experience-sessions-mobile-1-2026-w46'
    );

    expect(summary.cluster).toBe('eu-west');
    expect(summary.coldStartAvgMs).toBe(600);
    expect(summary.warmStartAvgMs).toBeNull();
    expect(summary.httpRequestAvgMs).toBe(250);
    expect(summary.installationId).toBe('install-1');
    expect(summary.backgroundOnly).toBe(false);
    // A native crash and a hang.
    expect(summary.experience).toBe('frustrated');
  });

  it.each<[string, StoredMobileSessionDocument, ExperienceRating]>([
    ['a failed request', { http_failed_request_count: 1 }, 'tolerating'],
    ['an exception with no crash', { exception_count: 1, native_crash_count: 0 }, 'tolerating'],
    [
      'a cold start above 5 s on average',
      { app_start: { cold: { sum_ms: 12_000, count: 2 }, warm: { sum_ms: 0, count: 0 } } },
      'tolerating',
    ],
    [
      'a cold start of 5 s on average',
      { app_start: { cold: { sum_ms: 10_000, count: 2 }, warm: { sum_ms: 0, count: 0 } } },
      'good',
    ],
    ['nothing wrong', {}, 'good'],
  ])('rates a session with %s %s', (_, fields, experience) => {
    expect(
      toMobileSessionSummary({
        session: { id: 'sess-2' },
        service: { name: 'shop-ios' },
        ...fields,
      }).experience
    ).toBe(experience);
  });
});

describe('listMobileSessions', () => {
  it('returns sessions, KPIs, backgroundOnlyHidden, and previous-period comparison', async () => {
    const search = jest
      .fn()
      .mockResolvedValueOnce({
        hits: {
          total: { value: 1 },
          hits: [
            {
              _index: 'digital-experience-sessions-mobile-1-2026-w46',
              _source: {
                session: { id: 'sess-1' },
                service: { name: 'shop-ios' },
                start_time: '2026-11-10T10:00:00.000Z',
                end_time: '2026-11-10T10:05:00.000Z',
                crash_count: 1,
              },
            },
          ],
        },
        aggregations: {
          environments: { buckets: [{ key: 'production', doc_count: 1 }] },
          kpis: {
            doc_count: 10,
            total_users: { value: 7 },
            with_crashes: { doc_count: 2 },
            with_freezes: { doc_count: 1 },
            with_errors: { doc_count: 3 },
            with_failed_requests: { doc_count: 4 },
            experience: {
              buckets: {
                good: { doc_count: 6 },
                tolerating: { doc_count: 1 },
                frustrated: { doc_count: 3 },
              },
            },
          },
          background_only_hidden: { doc_count: 3 },
        },
      })
      .mockResolvedValueOnce({
        hits: { total: { value: 8 }, hits: [] },
        aggregations: {
          total_users: { value: 6 },
          with_crashes: { doc_count: 1 },
          with_freezes: { doc_count: 0 },
          with_errors: { doc_count: 2 },
          with_failed_requests: { doc_count: 2 },
        },
      });

    const client = { search } as unknown as ElasticsearchClient;
    const esClient = {} as unknown as TracedElasticsearchClient;
    const result = await listMobileSessions(client, esClient, {
      ...BASE_PARAMS,
      indices: resolveIndices([]),
      summariesFrom: Date.parse('2026-11-10T00:00:00.000Z'),
      isPartial: false,
    });

    expect(result.sessions).toHaveLength(1);
    expect(result.kpis.totalSessions).toBe(10);
    expect(result.kpis.totalUsers).toBe(7);
    expect(result.kpis.backgroundOnlyHidden).toBe(3);
    expect(result.kpis.experienceCounts).toEqual({ good: 6, tolerating: 1, frustrated: 3 });
    expect(result.kpis.previous).toEqual({
      totalSessions: 8,
      totalUsers: 6,
      sessionsWithCrashes: 1,
      sessionsWithFreezes: 0,
      sessionsWithErrors: 2,
      sessionsWithFailedRequests: 2,
    });
  });

  it('computes the facets from the same free-text match as the rows', async () => {
    const translation = translateKuery('maya');
    if ('issue' in translation) {
      throw new Error(translation.issue);
    }
    const search = jest.fn().mockResolvedValue({
      hits: { total: { value: 0 }, hits: [] },
      aggregations: {
        environments: { buckets: [] },
        kpis: { doc_count: 0, total_users: { value: 0 } },
        background_only_hidden: { doc_count: 0 },
      },
    });

    await listMobileSessions(
      { search } as unknown as ElasticsearchClient,
      {} as unknown as TracedElasticsearchClient,
      {
        ...BASE_PARAMS,
        kuery: translation.query,
        indices: resolveIndices([]),
        summariesFrom: Date.parse('2026-11-10T00:00:00.000Z'),
        isPartial: false,
      }
    );

    const { filters } = jest.mocked(getMobileSessionFilterOptions).mock.lastCall?.[0] ?? {};
    expect(filters?.kuery).toEqual(withFreeTextTerms(translation.query));
    expect(JSON.stringify(filters?.kuery)).not.toContain('multi_match');
  });
});

describe('withFreeTextTerms', () => {
  const translate = (kuery: string) => {
    const translation = translateKuery(kuery);
    if ('issue' in translation) {
      throw new Error(translation.issue);
    }
    return translation.query;
  };

  const searching = (value: string) => ({
    bool: {
      should: [
        { wildcard: { search: { value } } },
        { wildcard: { 'app.installation_id': { value, case_insensitive: true } } },
      ],
      minimum_should_match: 1,
    },
  });

  it.each([
    ['a part of a value', 'maya', '*maya*'],
    ['any case', 'MAYA', '*maya*'],
    ['a whole address', 'maya.chen@example.com', '*maya.chen@example.com*'],
    ['a quoted phrase', '"iPhone 15"', '*iphone 15*'],
  ])('searches a term with no field for %s', (_, kuery, pattern) => {
    expect(withFreeTextTerms(translate(kuery))).toEqual(searching(pattern));
  });

  it('escapes the wildcard characters of a term', () => {
    expect(withFreeTextTerms(translate('"a*b"'))).toEqual(searching('*a\\*b*'));
  });

  it('searches the terms with no field inside and and not', () => {
    expect(withFreeTextTerms(translate('maya and os.name : iOS'))).toEqual({
      bool: {
        filter: [
          searching('*maya*'),
          { bool: { should: [{ match: { 'os.name': 'iOS' } }], minimum_should_match: 1 } },
        ],
      },
    });
    expect(withFreeTextTerms(translate('not iphone'))).toEqual({
      bool: { must_not: searching('*iphone*') },
    });
  });

  it('leaves a term that names a field, a wildcard and a range as translated', () => {
    for (const kuery of [
      'user.key : maya',
      'user.key : *maya*',
      'search : *maya*',
      'maya*',
      'crash_count > 1',
      'not user.key : *',
    ]) {
      expect(withFreeTextTerms(translate(kuery))).toEqual(translate(kuery));
    }
  });
});
