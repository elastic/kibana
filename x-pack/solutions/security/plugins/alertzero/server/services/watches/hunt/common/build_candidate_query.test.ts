/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { HUNT_USABLE_FILTER } from '@kbn/alertzero-common';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { SearchResponse, SearchHit } from '@elastic/elasticsearch/lib/api/types';
import { loggingSystemMock, elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { buildCandidateQuery } from './build_candidate_query';
import { NOTHING_TO_HUNT_FILTER } from './nothing_to_hunt_filter';
import { buildHuntInvestigationConversationId } from './hunt_investigation_id';
import { buildHuntSpaceFilterTerms } from './space_filter';
import {
  CURRENT_TECHNOLOGY_GATE_VERSION,
  TECHNOLOGY_GATE_SKIP_TTL_DAYS,
} from './technology_gate_version';
import { HUNT_REPORTS_INDEX } from '../../../../../common/constants';

const logger = loggingSystemMock.createLogger();

const searchBodyOf = (esClient: ElasticsearchClient, page = 0) =>
  (esClient.search as jest.Mock).mock.calls[page][0];

/** Builds a minimal, fully-typed SearchResponse from just the hit ids the test cares about. */
const searchResponseOf = (ids: string[], total?: number): SearchResponse<unknown, unknown> => ({
  took: 0,
  timed_out: false,
  _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
  hits: {
    hits: ids.map((id): SearchHit<unknown> => ({ _index: 'reports', _id: id })),
    total: { value: total ?? ids.length, relation: 'eq' },
  },
});

/**
 * Serves `pool` in rank order across pages, honouring both `size` and the id
 * exclusion the way Elasticsearch does, so a test that pages really pages.
 */
const servePool = (pool: string[]) => async (request: unknown) => {
  const { size, query } = request as {
    size: number;
    query: { bool: { must_not?: Array<{ ids: { values: string[] } }> } };
  };
  const excluded = new Set(query.bool.must_not?.[0]?.ids.values ?? []);
  const remaining = pool.filter((id) => !excluded.has(id));
  return searchResponseOf(remaining.slice(0, size), remaining.length);
};

/** A response whose hits carry the per-space ledger flag the sweep reads. */
const searchResponseWithCoverage = (
  hits: Array<{ id: string; spaceId: string; coveragePending: boolean }>
): SearchResponse<unknown, unknown> => ({
  ...searchResponseOf(hits.map(({ id }) => id)),
  hits: {
    hits: hits.map(({ id, spaceId, coveragePending }): SearchHit<unknown> => ({
      _index: 'reports',
      _id: id,
      _source: { evidence: [{ space_id: spaceId, coverage_pending: coveragePending }] },
    })),
    total: { value: hits.length, relation: 'eq' },
  },
});

describe('buildCandidateQuery', () => {
  it('returns empty ids when no reports exist', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockResolvedValue(searchResponseOf([]));
    const result = await buildCandidateQuery(esClient, logger, {
      trigger: 'scheduled',
      spaceId: 'default',
    });
    expect(result.ids).toHaveLength(0);
  });

  it('throws when the reports search fails so callers do not treat it as an empty pool', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockRejectedValue(new Error('index_not_found_exception'));
    await expect(
      buildCandidateQuery(esClient, logger, {
        trigger: 'scheduled',
        spaceId: 'default',
      })
    ).rejects.toThrow('index_not_found_exception');
  });

  describe('a partial answer is not an empty pool', () => {
    it('refuses to select from a timed-out search', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue({
        ...searchResponseOf(['rpt-1']),
        timed_out: true,
      });

      await expect(
        buildCandidateQuery(esClient, logger, { trigger: 'scheduled', spaceId: 'default' })
      ).rejects.toThrow('timed out');
    });

    it('refuses to select when shards failed, rather than reading a shrunken pool', async () => {
      // The hit page *is* the eligible pool here, so a lost shard removes reports with
      // no sign that it did: the paging loop reads the short page as a spent pool.
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue({
        ...searchResponseOf(['rpt-1']),
        _shards: { total: 5, successful: 4, skipped: 0, failed: 1 },
      });

      await expect(
        buildCandidateQuery(esClient, logger, { trigger: 'scheduled', spaceId: 'default' })
      ).rejects.toThrow('1 of 5 shards failed');
    });

    it('refuses a named-id lookup on a partial answer instead of reporting not_found', async () => {
      // `not_found` is a statement about the report; a failed shard is a statement about
      // the cluster, and the caller cannot tell them apart from the result alone.
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue({
        ...searchResponseOf([]),
        _shards: { total: 3, successful: 2, skipped: 0, failed: 1 },
      });

      await expect(
        buildCandidateQuery(esClient, logger, {
          trigger: 'manual',
          spaceId: 'default',
          report_ids: ['rpt-1'],
        })
      ).rejects.toThrow('shards failed');
    });

    it('checks every page, not only the first', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      const pool = Array.from({ length: 200 }, (_, i) => `rpt-${i}`);
      const serve = servePool(pool);
      esClient.search
        .mockImplementationOnce(serve)
        .mockResolvedValue({ ...searchResponseOf([]), timed_out: true });

      await expect(
        buildCandidateQuery(
          esClient,
          logger,
          { trigger: 'scheduled', spaceId: 'default', limit: 100 },
          async () =>
            new Set(
              pool.map((reportId) =>
                buildHuntInvestigationConversationId({ spaceId: 'default', reportId })
              )
            )
        )
      ).rejects.toThrow('timed out');
    });
  });

  it('does not ignore a missing reports index, so an outage cannot read as an empty pool', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockResolvedValue(searchResponseOf([]));

    await buildCandidateQuery(esClient, logger, { trigger: 'scheduled', spaceId: 'default' });

    expect(searchBodyOf(esClient).ignore_unavailable).toBe(false);
  });

  it('returns ids for scheduled trigger (hunt-once gate)', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockResolvedValue(searchResponseOf(['rpt-1', 'rpt-2']));
    const result = await buildCandidateQuery(esClient, logger, {
      trigger: 'scheduled',
      spaceId: 'default',
    });
    expect(result.ids).toEqual(['rpt-1', 'rpt-2']);
  });

  it('uses ids filter for manual trigger with explicit report_ids', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockResolvedValue(searchResponseOf(['rpt-abc']));
    const result = await buildCandidateQuery(esClient, logger, {
      trigger: 'manual',
      report_ids: ['rpt-abc'],
      spaceId: 'default',
    });
    expect(result.ids).toContain('rpt-abc');
  });

  describe('manually named ids', () => {
    it('searches every named id rather than only the first `limit` of them', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue(searchResponseOf(['rpt-a', 'rpt-b']));

      await buildCandidateQuery(esClient, logger, {
        trigger: 'manual',
        report_ids: ['rpt-a', 'rpt-b'],
        spaceId: 'default',
        limit: 1,
      });

      expect(searchBodyOf(esClient).size).toBe(2);
    });

    it('does not claim a named report is missing just because it fell outside `limit`', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      // Honours `size` the way Elasticsearch does, so asking for too few really
      // does hide the remaining ids from the `not_found` comparison below.
      esClient.search.mockImplementation(async (request) =>
        searchResponseOf(['rpt-a', 'rpt-b'].slice(0, (request as { size: number }).size), 2)
      );

      const result = await buildCandidateQuery(esClient, logger, {
        trigger: 'manual',
        report_ids: ['rpt-a', 'rpt-b'],
        spaceId: 'default',
        limit: 1,
      });

      expect(result.skipped).toEqual([]);
      expect(result.ids).toEqual(['rpt-a']);
      expect(result.truncated).toBe(true);
    });

    it('still reports a named id that genuinely matched nothing', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue(searchResponseOf(['rpt-a']));

      const result = await buildCandidateQuery(esClient, logger, {
        trigger: 'manual',
        report_ids: ['rpt-a', 'rpt-gone'],
        spaceId: 'default',
      });

      expect(result.skipped).toEqual([{ id: 'rpt-gone', reason: 'not_found' }]);
    });
  });

  it('lifts the hunt-once gate for a manually named report', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockResolvedValue(searchResponseOf(['rpt-abc']));
    await buildCandidateQuery(esClient, logger, {
      trigger: 'manual',
      report_ids: ['rpt-abc'],
      spaceId: 'default',
    });
    expect(JSON.stringify(searchBodyOf(esClient).query)).not.toContain('last_hunted_at');
  });

  describe('the publish-date lookback', () => {
    const lookbackFilter = (range: string) => ({
      bool: {
        minimum_should_match: 1,
        should: [
          { range: { 'content.published_at': { gte: range } } },
          {
            bool: {
              filter: [{ range: { '@timestamp': { gte: range } } }],
              must_not: [{ exists: { field: 'content.published_at' } }],
            },
          },
        ],
      },
    });

    const filtersFor = async (params: Partial<Parameters<typeof buildCandidateQuery>[2]>) => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue(searchResponseOf([]));
      await buildCandidateQuery(esClient, logger, {
        trigger: 'scheduled',
        spaceId: 'default',
        ...params,
      });
      return JSON.stringify(searchBodyOf(esClient).query.bool.filter);
    };

    it('defaults a scheduled sweep to 30 days', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue(searchResponseOf([]));
      await buildCandidateQuery(esClient, logger, { trigger: 'scheduled', spaceId: 'default' });
      expect(searchBodyOf(esClient).query.bool.filter).toContainEqual(lookbackFilter('now-30d'));
    });

    it('uses the requested lookbackDays', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue(searchResponseOf([]));
      await buildCandidateQuery(esClient, logger, {
        trigger: 'scheduled',
        spaceId: 'default',
        lookbackDays: 14,
      });
      expect(searchBodyOf(esClient).query.bool.filter).toContainEqual(lookbackFilter('now-14d'));
    });

    it('does not age-gate a request that names report ids', async () => {
      const filters = await filtersFor({
        trigger: 'manual',
        report_ids: ['rpt-old'],
        lookbackDays: 14,
      });
      expect(filters).not.toContain('content.published_at');
      expect(filters).not.toContain('@timestamp');
    });

    it('treats a manual trigger with empty report_ids as a sweep', async () => {
      const filters = await filtersFor({ trigger: 'manual', report_ids: [] });
      expect(filters).toContain('now-30d');
    });
  });

  describe('the hunt-once gate', () => {
    // The report mapping is `dynamic: strict` and has no top-level `feedback`
    // field: hunt outcomes live in the per-space nested `evidence[]` array. A flat
    // `exists` on `feedback.last_hunted_at` therefore matches nothing, the
    // `must_not` always passes, and every sweep re-hunts the whole pool. These two
    // assertions are the regression guard for exactly that.
    const anySkipStamp = { term: { 'evidence.last_hunt_status': 'not_applicable' } };
    const staleSkipStamp = {
      bool: {
        filter: [anySkipStamp],
        should: [
          { range: { 'evidence.hunt_skip_version': { lt: CURRENT_TECHNOLOGY_GATE_VERSION } } },
          { range: { 'evidence.last_hunted_at': { lt: `now-${TECHNOLOGY_GATE_SKIP_TTL_DAYS}d` } } },
        ],
        minimum_should_match: 1,
      },
    };

    it.each([
      ['omitted', 'a stale skip stamp', undefined, staleSkipStamp],
      ['on', 'a stale skip stamp', true, staleSkipStamp],
      ['off', 'any skip stamp', false, anySkipStamp],
    ])(
      'excludes reports already hunted in this space via a nested evidence query (setting %s: %s counts as unhunted)',
      async (_setting, _unhunted, technologyGateEnabled, skipStamp) => {
        const esClient = elasticsearchServiceMock.createElasticsearchClient();
        esClient.search.mockResolvedValue(searchResponseOf([]));
        await buildCandidateQuery(esClient, logger, {
          trigger: 'scheduled',
          spaceId: 'hunt-a',
          technologyGateEnabled,
        });
        expect(searchBodyOf(esClient).query.bool.filter).toContainEqual({
          bool: {
            must_not: [
              {
                nested: {
                  path: 'evidence',
                  query: {
                    bool: {
                      filter: [
                        { term: { 'evidence.space_id': 'hunt-a' } },
                        { exists: { field: 'evidence.last_hunted_at' } },
                      ],
                      must_not: [{ term: { 'evidence.coverage_pending': true } }, skipStamp],
                    },
                  },
                },
              },
            ],
          },
        });
      }
    );

    it('lets a hunted report back in when an earlier run left its coverage pending', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue(searchResponseOf([]));
      await buildCandidateQuery(esClient, logger, {
        trigger: 'scheduled',
        spaceId: 'hunt-a',
      });
      // The gate excludes a hunted report only when its flag is not set, so a report without the
      // flag, including every one hunted before the flag existed, stays retired.
      expect(JSON.stringify(searchBodyOf(esClient).query)).toContain(
        '"must_not":[{"term":{"evidence.coverage_pending":true}},'
      );
    });

    it('asks for the per-space ledger flag, and nothing else, from each hit', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue(searchResponseOf([]));
      await buildCandidateQuery(esClient, logger, { trigger: 'scheduled', spaceId: 'hunt-a' });
      expect(searchBodyOf(esClient)._source).toEqual([
        'evidence.space_id',
        'evidence.coverage_pending',
      ]);
    });

    it('never gates on the unmapped flat feedback field', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue(searchResponseOf([]));
      await buildCandidateQuery(esClient, logger, {
        trigger: 'scheduled',
        spaceId: 'hunt-a',
      });
      expect(JSON.stringify(searchBodyOf(esClient).query)).not.toContain('feedback.last_hunted_at');
    });

    it('sorts corroborated_rank_score as a nested field scoped to this space', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue(searchResponseOf([]));
      await buildCandidateQuery(esClient, logger, {
        trigger: 'scheduled',
        spaceId: 'hunt-a',
      });
      expect(searchBodyOf(esClient).sort[1]).toEqual({
        'evidence.corroborated_rank_score': {
          order: 'desc',
          missing: 0,
          nested: { path: 'evidence', filter: { term: { 'evidence.space_id': 'hunt-a' } } },
        },
      });
    });

    it('sorts reports by this space retry count before rank, so a retry never displaces a new report', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue(searchResponseOf([]));
      await buildCandidateQuery(esClient, logger, {
        trigger: 'scheduled',
        spaceId: 'hunt-a',
      });
      expect(searchBodyOf(esClient).sort[0]).toEqual({
        'evidence.hunt_retry_count': {
          order: 'asc',
          missing: 0,
          unmapped_type: 'integer',
          nested: { path: 'evidence', filter: { term: { 'evidence.space_id': 'hunt-a' } } },
        },
      });
    });
  });

  describe('the open-proposal guard', () => {
    const hunted = 'rpt-open';
    const free = 'rpt-free';
    const readOpenProposals = async () =>
      new Set([buildHuntInvestigationConversationId({ spaceId: 'default', reportId: hunted })]);

    it("does not skip a report because another space's Hunt Proposal is open", async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue(searchResponseOf([hunted, free]));
      const result = await buildCandidateQuery(
        esClient,
        logger,
        { trigger: 'scheduled', spaceId: 'default' },
        async () =>
          new Set([buildHuntInvestigationConversationId({ spaceId: 'hunt-b', reportId: hunted })])
      );
      expect(result.ids).toEqual([hunted, free]);
    });

    it('drops a report whose Hunt Proposal is still open', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue(searchResponseOf([hunted, free]));
      const result = await buildCandidateQuery(
        esClient,
        logger,
        { trigger: 'scheduled', spaceId: 'default' },
        readOpenProposals
      );
      expect(result.ids).toEqual([free]);
    });

    it('does not park a report with pending coverage behind its open Proposal', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue(
        searchResponseWithCoverage([
          { id: hunted, spaceId: 'default', coveragePending: true },
          { id: free, spaceId: 'default', coveragePending: false },
        ])
      );
      const result = await buildCandidateQuery(
        esClient,
        logger,
        { trigger: 'scheduled', spaceId: 'default' },
        readOpenProposals
      );
      expect(result.ids).toEqual([hunted, free]);
      expect(result.skipped).toEqual([]);
    });

    it('still parks a report whose pending flag belongs to another space', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue(
        searchResponseWithCoverage([{ id: hunted, spaceId: 'hunt-b', coveragePending: true }])
      );
      const result = await buildCandidateQuery(
        esClient,
        logger,
        { trigger: 'scheduled', spaceId: 'default' },
        readOpenProposals
      );
      expect(result.ids).toEqual([]);
      expect(result.skipped).toEqual([{ id: hunted, reason: 'open_proposal' }]);
    });

    it('still parks a report with an open Proposal whose coverage is not pending', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue(
        searchResponseWithCoverage([{ id: hunted, spaceId: 'default', coveragePending: false }])
      );
      const result = await buildCandidateQuery(
        esClient,
        logger,
        { trigger: 'scheduled', spaceId: 'default' },
        readOpenProposals
      );
      expect(result.skipped).toEqual([{ id: hunted, reason: 'open_proposal' }]);
    });

    it('reports the dropped report under skipped with reason open_proposal', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue(searchResponseOf([hunted, free]));
      const result = await buildCandidateQuery(
        esClient,
        logger,
        { trigger: 'scheduled', spaceId: 'default' },
        readOpenProposals
      );
      expect(result.skipped).toContainEqual({ id: hunted, reason: 'open_proposal' });
    });

    it('applies to a manually named report too, so replay cannot bypass a parked gate', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue(searchResponseOf([hunted]));
      const result = await buildCandidateQuery(
        esClient,
        logger,
        { trigger: 'manual', report_ids: [hunted], spaceId: 'default' },
        readOpenProposals
      );
      expect(result.ids).toEqual([]);
    });

    it('throws when the proposal store cannot be read so callers do not treat it as an empty pool', async () => {
      // Failing open would re-hunt a report whose containment is parked at a gate, and an
      // empty page would hide the broken store behind "nothing to hunt".
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue(searchResponseOf([free]));
      await expect(
        buildCandidateQuery(
          esClient,
          logger,
          { trigger: 'scheduled', spaceId: 'default' },
          async () => {
            throw new Error('proposals index unavailable');
          }
        )
      ).rejects.toThrow('proposals index unavailable');
    });
  });

  describe('paging past parked reports', () => {
    // The guard runs after the search, so a run of top-ranked reports with open
    // Proposals used to consume the whole first page and return nothing. Every
    // later sweep read the same page and returned nothing again, which put eligible
    // reports behind that run permanently out of reach.
    const parkedIds = (count: number) => Array.from({ length: count }, (_, i) => `rpt-parked-${i}`);
    const readOpenProposals = (parked: string[]) => async () =>
      new Set(
        parked.map((id) =>
          buildHuntInvestigationConversationId({ spaceId: 'default', reportId: id })
        )
      );

    it('selects reports ranked behind a full page of open Proposals', async () => {
      const parked = parkedIds(30);
      const free = Array.from({ length: 10 }, (_, i) => `rpt-free-${i}`);
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockImplementation(servePool([...parked, ...free]));

      const result = await buildCandidateQuery(
        esClient,
        logger,
        { trigger: 'scheduled', spaceId: 'default' },
        readOpenProposals(parked)
      );

      expect(result.ids).toEqual(free);
    });

    it('excludes the examined prefix by id rather than paging with `from`', async () => {
      // `corroborated_rank_score` and `rank_score` have no writer yet, so reports tie
      // at `missing: 0` and the sort is unstable between requests. `from` would let a
      // report come back twice or be stepped over; excluding by id cannot.
      const parked = parkedIds(30);
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockImplementation(servePool([...parked, 'rpt-free']));

      await buildCandidateQuery(
        esClient,
        logger,
        { trigger: 'scheduled', spaceId: 'default' },
        readOpenProposals(parked)
      );

      const secondPage = searchBodyOf(esClient, 1);
      expect(secondPage.query.bool.must_not).toEqual([{ ids: { values: parked } }]);
      expect(secondPage.from).toBeUndefined();
    });

    it('stops at the page cap and says so rather than reporting a quiet empty page', async () => {
      const cappedLogger = loggingSystemMock.createLogger();
      const parked = parkedIds(500);
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockImplementation(servePool(parked));

      const result = await buildCandidateQuery(
        esClient,
        cappedLogger,
        { trigger: 'scheduled', spaceId: 'default' },
        readOpenProposals(parked)
      );

      expect(esClient.search).toHaveBeenCalledTimes(5);
      expect(result.ids).toEqual([]);
      expect(result.truncated).toBe(true);
      expect(cappedLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('stopped after 5 pages having examined 150 reports')
      );
    });

    it('does not report truncated when every report in the pool was examined', async () => {
      // Everything really does carry an open Proposal, so there is nothing further to
      // reach and the caller should not be told to come back for more.
      const quietLogger = loggingSystemMock.createLogger();
      const parked = parkedIds(40);
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockImplementation(servePool(parked));

      const result = await buildCandidateQuery(
        esClient,
        quietLogger,
        { trigger: 'scheduled', spaceId: 'default' },
        readOpenProposals(parked)
      );

      expect(result.skipped).toHaveLength(40);
      expect(result.truncated).toBe(false);
      expect(quietLogger.warn).not.toHaveBeenCalled();
    });

    it('does not page a manually named request, whose page already holds every named id', async () => {
      const parked = parkedIds(2);
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockImplementation(servePool(parked));

      await buildCandidateQuery(
        esClient,
        logger,
        { trigger: 'manual', report_ids: parked, spaceId: 'default', limit: 10 },
        readOpenProposals(parked)
      );

      expect(esClient.search).toHaveBeenCalledTimes(1);
    });
  });

  it('reports a manually named report that matched nothing as not_found', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockResolvedValue(searchResponseOf([]));
    const result = await buildCandidateQuery(esClient, logger, {
      trigger: 'manual',
      report_ids: ['rpt-missing'],
      spaceId: 'default',
    });
    expect(result.skipped).toContainEqual({ id: 'rpt-missing', reason: 'not_found' });
  });

  it('caps returned ids at 10 however many the caller asks for', async () => {
    const ids = Array.from({ length: 30 }, (_, i) => `rpt-${i}`);
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockResolvedValue(searchResponseOf(ids, 30));
    const result = await buildCandidateQuery(esClient, logger, {
      trigger: 'scheduled',
      spaceId: 'default',
      limit: 50,
    });
    expect(result.ids).toHaveLength(10);
  });

  it('over-fetches on the scheduled path so post-search exclusions still fill the page', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockResolvedValue(searchResponseOf([]));
    await buildCandidateQuery(esClient, logger, {
      trigger: 'scheduled',
      spaceId: 'default',
      limit: 5,
    });
    expect(searchBodyOf(esClient).size).toBe(15);
  });

  it('asks for exactly the named ids on the manual path', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockResolvedValue(searchResponseOf([]));
    await buildCandidateQuery(esClient, logger, {
      trigger: 'manual',
      report_ids: ['a', 'b'],
      spaceId: 'default',
      limit: 5,
    });
    expect(searchBodyOf(esClient).size).toBe(2);
  });

  it('sets truncated when total exceeds what was returned', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockResolvedValue(searchResponseOf(['r1', 'r2'], 20));
    const result = await buildCandidateQuery(esClient, logger, {
      trigger: 'scheduled',
      spaceId: 'default',
      limit: 2,
    });
    expect(result.truncated).toBe(true);
  });

  describe('truncated only counts skips of reports the search actually returned', () => {
    it('reports truncated when limit cuts the selection, even with a not_found named id', async () => {
      // 'rpt-b' matched but was pushed out by `limit`; it is examined yet unrecorded in
      // `skipped`. 'rpt-missing' never matched at all, so it was never in `total` to
      // begin with. Subtracting it anyway (the old bug) cancels out the cut and
      // reports `truncated: false` although 'rpt-b' was left unselected.
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue(searchResponseOf(['rpt-a', 'rpt-b'], 2));
      const result = await buildCandidateQuery(esClient, logger, {
        trigger: 'manual',
        report_ids: ['rpt-a', 'rpt-missing', 'rpt-b'],
        spaceId: 'default',
        limit: 1,
      });
      expect(result.ids).toEqual(['rpt-a']);
      expect(result.skipped).toEqual([{ id: 'rpt-missing', reason: 'not_found' }]);
      expect(result.truncated).toBe(true);
    });

    it('still reports truncated: false when an open_proposal skip accounts for the gap', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue(searchResponseOf(['rpt-open', 'rpt-free'], 2));
      const result = await buildCandidateQuery(
        esClient,
        logger,
        { trigger: 'scheduled', spaceId: 'default' },
        async () =>
          new Set([
            buildHuntInvestigationConversationId({ spaceId: 'default', reportId: 'rpt-open' }),
          ])
      );
      expect(result.ids).toEqual(['rpt-free']);
      expect(result.skipped).toEqual([{ id: 'rpt-open', reason: 'open_proposal' }]);
      expect(result.truncated).toBe(false);
    });
  });

  describe('the hunt-usable bar', () => {
    /** First search answers with `usable`, the ids-only lookup with `existing`. */
    const serveNamed = (usable: string[], existing: string[]) => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search
        .mockResolvedValueOnce(searchResponseOf(usable))
        .mockResolvedValueOnce(searchResponseOf(existing));
      return esClient;
    };

    it('applies to the scheduled request', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue(searchResponseOf([]));
      await buildCandidateQuery(esClient, logger, { trigger: 'scheduled', spaceId: 'default' });
      expect(searchBodyOf(esClient).query.bool.filter).toContain(HUNT_USABLE_FILTER);
    });

    it('applies to the manual request alongside the ids clause', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue(searchResponseOf(['rpt-1']));
      await buildCandidateQuery(esClient, logger, {
        trigger: 'manual',
        report_ids: ['rpt-1'],
        spaceId: 'default',
      });
      const { filter } = searchBodyOf(esClient).query.bool;
      expect(filter).toContain(HUNT_USABLE_FILTER);
      expect(filter).toContainEqual({ ids: { values: ['rpt-1'] } });
    });

    it('skips a named report that exists but is filtered out as not_usable', async () => {
      const esClient = serveNamed(['rpt-ok'], ['rpt-pending']);
      const result = await buildCandidateQuery(esClient, logger, {
        trigger: 'manual',
        report_ids: ['rpt-ok', 'rpt-pending'],
        spaceId: 'default',
      });
      expect(result.ids).toEqual(['rpt-ok']);
      expect(result.skipped).toEqual([{ id: 'rpt-pending', reason: 'not_usable' }]);
    });

    it('looks up only the missing ids, in the same space, without source or totals', async () => {
      const esClient = serveNamed(['rpt-ok'], ['rpt-pending']);
      await buildCandidateQuery(esClient, logger, {
        trigger: 'manual',
        report_ids: ['rpt-ok', 'rpt-pending'],
        spaceId: 'default',
      });
      expect(searchBodyOf(esClient, 1)).toEqual({
        index: HUNT_REPORTS_INDEX,
        size: 1,
        ignore_unavailable: false,
        track_total_hits: false,
        _source: false,
        query: {
          bool: {
            filter: [buildHuntSpaceFilterTerms('default'), { ids: { values: ['rpt-pending'] } }],
          },
        },
      });
    });

    it('keeps a named id that neither search returns as not_found', async () => {
      const esClient = serveNamed([], []);
      const result = await buildCandidateQuery(esClient, logger, {
        trigger: 'manual',
        report_ids: ['rpt-ghost'],
        spaceId: 'default',
      });
      expect(result.skipped).toEqual([{ id: 'rpt-ghost', reason: 'not_found' }]);
    });

    it('issues no second search when every named id came back', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue(searchResponseOf(['rpt-1', 'rpt-2']));
      await buildCandidateQuery(esClient, logger, {
        trigger: 'manual',
        report_ids: ['rpt-1', 'rpt-2'],
        spaceId: 'default',
      });
      expect(esClient.search).toHaveBeenCalledTimes(1);
    });

    it('fails closed when the lookup throws', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search
        .mockResolvedValueOnce(searchResponseOf([]))
        .mockRejectedValueOnce(new Error('lookup boom'));
      await expect(
        buildCandidateQuery(esClient, logger, {
          trigger: 'manual',
          report_ids: ['rpt-1'],
          spaceId: 'default',
        })
      ).rejects.toThrow('lookup boom');
    });

    it.each([
      ['timed out', { timed_out: true }, 'named report lookup timed out'],
      [
        'lost a shard',
        { _shards: { total: 3, successful: 2, skipped: 0, failed: 1 } },
        'shards failed on the named report lookup',
      ],
    ])('fails closed when the lookup %s', async (_label, partial, message) => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search
        .mockResolvedValueOnce(searchResponseOf([]))
        .mockResolvedValueOnce({ ...searchResponseOf(['rpt-1']), ...partial });
      await expect(
        buildCandidateQuery(esClient, logger, {
          trigger: 'manual',
          report_ids: ['rpt-1'],
          spaceId: 'default',
        })
      ).rejects.toThrow(message);
    });

    it('reports a named report that is unusable and has an open proposal as not_usable only', async () => {
      const esClient = serveNamed([], ['rpt-both']);
      const result = await buildCandidateQuery(
        esClient,
        logger,
        { trigger: 'manual', report_ids: ['rpt-both'], spaceId: 'default' },
        async () =>
          new Set([
            buildHuntInvestigationConversationId({ spaceId: 'default', reportId: 'rpt-both' }),
          ])
      );
      expect(result.skipped).toEqual([{ id: 'rpt-both', reason: 'not_usable' }]);
    });
  });

  describe('the nothing-to-hunt gate', () => {
    const pendingInSpace = (spaceId: string) => ({
      nested: {
        path: 'evidence',
        query: {
          bool: {
            filter: [
              { term: { 'evidence.space_id': spaceId } },
              { term: { 'evidence.coverage_pending': true } },
            ],
          },
        },
      },
    });
    const gateBody = (spaceId: string) => ({
      bool: { filter: [NOTHING_TO_HUNT_FILTER], must_not: [pendingInSpace(spaceId)] },
    });

    const mockCount = (
      esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>,
      count: number
    ) =>
      esClient.count.mockResolvedValue({
        count,
        _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      });

    const runScheduled = async (
      params: Partial<Parameters<typeof buildCandidateQuery>[2]> = {},
      scopedLogger = loggingSystemMock.createLogger()
    ) => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue(searchResponseOf([]));
      mockCount(esClient, 4);
      await buildCandidateQuery(esClient, scopedLogger, {
        trigger: 'scheduled',
        spaceId: 'hunt-a',
        ...params,
      });
      return { esClient, scopedLogger };
    };

    it('holds back nothing-to-hunt reports on a scheduled sweep, except ones pending in this space', async () => {
      const { esClient } = await runScheduled();
      expect(searchBodyOf(esClient).query.bool.filter).toContainEqual({
        bool: { must_not: [gateBody('hunt-a')] },
      });
    });

    it('applies to a manual trigger with empty or absent report_ids, which is a sweep', async () => {
      const empty = await runScheduled({ trigger: 'manual', report_ids: [] });
      const absent = await runScheduled({ trigger: 'manual' });
      expect(JSON.stringify(searchBodyOf(empty.esClient).query)).toContain('extracted.relevance');
      expect(JSON.stringify(searchBodyOf(absent.esClient).query)).toContain('extracted.relevance');
    });

    it('does not apply to named ids', async () => {
      const { esClient } = await runScheduled({ trigger: 'manual', report_ids: ['rpt-1'] });
      expect(JSON.stringify(searchBodyOf(esClient).query)).not.toContain('extracted.relevance');
    });

    it('cuts strictly below 0.5', async () => {
      const { esClient } = await runScheduled();
      const query = JSON.stringify(searchBodyOf(esClient).query);
      expect(query).toContain('"lt":0.5');
      expect(query).not.toContain('"lte"');
    });

    describe('the held-back count', () => {
      it('counts usable, unhunted, in-lookback reports that match the gate', async () => {
        const { esClient } = await runScheduled({ lookbackDays: 14 });
        expect(esClient.count).toHaveBeenCalledTimes(1);
        const [request] = esClient.count.mock.calls[0];
        expect(request?.index).toBe(HUNT_REPORTS_INDEX);
        expect(request?.ignore_unavailable).toBe(false);
        const filter = (request?.query?.bool?.filter ?? []) as unknown[];
        expect(filter).toContain(HUNT_USABLE_FILTER);
        expect(filter).toContainEqual(gateBody('hunt-a'));
        // the gate is matched here, not excluded
        expect(filter).not.toContainEqual({ bool: { must_not: [gateBody('hunt-a')] } });
        // the same hunted and lookback clauses the selection used
        const selected = searchBodyOf(esClient).query.bool.filter;
        const clausesNotInCount = selected.filter(
          (clause: unknown) =>
            !filter.some((c: unknown) => JSON.stringify(c) === JSON.stringify(clause))
        );
        expect(clausesNotInCount).toEqual([{ bool: { must_not: [gateBody('hunt-a')] } }]);
      });

      it('logs the count at info', async () => {
        const { scopedLogger } = await runScheduled();
        expect(scopedLogger.info).toHaveBeenCalledWith(
          expect.stringContaining(
            '4 report(s) held back: nothing to hunt (relevance below 0.5, no indicators, no techniques)'
          )
        );
      });

      it('says nothing at info when the gate held nothing back', async () => {
        const scopedLogger = loggingSystemMock.createLogger();
        const esClient = elasticsearchServiceMock.createElasticsearchClient();
        esClient.search.mockResolvedValue(searchResponseOf([]));
        mockCount(esClient, 0);

        await buildCandidateQuery(esClient, scopedLogger, {
          trigger: 'scheduled',
          spaceId: 'hunt-a',
        });

        expect(scopedLogger.info).not.toHaveBeenCalled();
        expect(scopedLogger.warn).not.toHaveBeenCalled();
        expect(scopedLogger.debug).toHaveBeenCalledWith(
          expect.stringContaining('0 report(s) held back')
        );
      });

      it('gets one short attempt, so a stalled count cannot hold the selection', async () => {
        const { esClient } = await runScheduled();
        const [, options] = esClient.count.mock.calls[0];
        expect(options).toEqual({ requestTimeout: 5_000, maxRetries: 0 });
      });

      it('warns instead of logging a partial count when a shard failed', async () => {
        const scopedLogger = loggingSystemMock.createLogger();
        const esClient = elasticsearchServiceMock.createElasticsearchClient();
        esClient.search.mockResolvedValue(searchResponseOf(['rpt-1']));
        esClient.count.mockResolvedValue({
          count: 2,
          _shards: { total: 3, successful: 2, skipped: 0, failed: 1 },
        });

        const result = await buildCandidateQuery(esClient, scopedLogger, {
          trigger: 'scheduled',
          spaceId: 'hunt-a',
        });

        expect(result.ids).toEqual(['rpt-1']);
        expect(scopedLogger.warn).toHaveBeenCalledWith(
          expect.stringContaining('1 of 3 shards failed on the count')
        );
        expect(scopedLogger.info).not.toHaveBeenCalled();
      });

      it('is not issued for named ids', async () => {
        const { esClient, scopedLogger } = await runScheduled({
          trigger: 'manual',
          report_ids: ['rpt-1'],
        });
        expect(esClient.count).not.toHaveBeenCalled();
        expect(scopedLogger.info).not.toHaveBeenCalled();
      });

      it('never fails the sweep: a count error is a warning and the selection stands', async () => {
        const scopedLogger = loggingSystemMock.createLogger();
        const esClient = elasticsearchServiceMock.createElasticsearchClient();
        esClient.search.mockResolvedValue(searchResponseOf(['rpt-1']));
        esClient.count.mockRejectedValue(new Error('count boom'));

        const result = await buildCandidateQuery(esClient, scopedLogger, {
          trigger: 'scheduled',
          spaceId: 'hunt-a',
        });

        expect(result.ids).toEqual(['rpt-1']);
        expect(scopedLogger.warn).toHaveBeenCalledWith(expect.stringContaining('count boom'));
        expect(scopedLogger.info).not.toHaveBeenCalled();
      });
    });
  });
});
