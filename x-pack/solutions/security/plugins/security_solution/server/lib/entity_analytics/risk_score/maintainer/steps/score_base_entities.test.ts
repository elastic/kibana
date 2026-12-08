/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FieldValue } from '@elastic/elasticsearch/lib/api/types';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { EntityUpdateClient } from '@kbn/entity-store/server';
import { EntityType } from '../../../../../../common/entity_analytics/types';
import {
  calculateBaseEntityScores,
  persistZeroBaseScore,
  scoreBaseEntities,
} from './score_base_entities';
import { createPageStepTimings } from '../instrumentation/page_step_timings';
import type { ScopedLogger } from '../utils/with_log_context';
import type { RiskEngineDataWriter } from '../../risk_engine_data_writer';

const buildLogger = (): ScopedLogger =>
  ({
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  }) as unknown as ScopedLogger;

const collectPages = async <T>(generator: AsyncGenerator<T>): Promise<T[]> => {
  const pages: T[] = [];
  for await (const page of generator) {
    pages.push(page);
  }
  return pages;
};

const baseParams = {
  entityType: EntityType.user,
  alertFilters: [],
  alertsIndex: '.alerts-security.alerts-default',
  pageSize: 100,
  sampleSize: 1000,
  now: '2026-01-01T00:00:00.000Z',
  watchlistConfigs: new Map(),
  calculationRunId: 'run-1',
};

// Build a fake ES|QL row in the column order parseEsqlBaseScoreRow expects:
// [alert_count, scores, risk_inputs, source_alert_counts, entity_id]
const esqlRow = (entityId: string, alertCount = 1, sources: string | string[] = '1:okta') =>
  [
    alertCount,
    0.5,
    '{"risk_score":"50","time":"2026-01-01T00:00:00.000Z","id":"a"}',
    sources,
    entityId,
  ] as FieldValue[];

// Composite agg page: pass entityIds as bucket keys, optional after_key for
// the next page (omitted means terminal page).
const mockCompositeAggPage = (
  esClient: ElasticsearchClient,
  entityIds: string[],
  afterKey?: Record<string, string>
) => {
  (esClient.search as jest.Mock).mockImplementationOnce(async () => ({
    aggregations: {
      by_entity_id: {
        buckets: entityIds.map((entity_id) => ({ key: { entity_id } })),
        ...(afterKey ? { after_key: afterKey } : {}),
      },
    },
  }));
};

describe('score_base_entities', () => {
  let esClient: ElasticsearchClient;
  let crudClient: EntityUpdateClient;
  let logger: ScopedLogger;

  beforeEach(() => {
    esClient = elasticsearchServiceMock.createScopedClusterClient().asCurrentUser;
    crudClient = {
      listEntities: jest.fn(),
      bulkUpdateEntity: jest.fn().mockResolvedValue([]),
    } as unknown as EntityUpdateClient;
    logger = buildLogger();
    (crudClient.listEntities as jest.Mock).mockResolvedValue({
      entities: [],
      nextSearchAfter: undefined,
    });
    // Some alerts lack a stamped EUID, so pages come from the runtime mapping unless a test says
    // otherwise.
    (esClient.count as jest.Mock).mockResolvedValue({ count: 1 });
  });

  it('terminates after a single page when the composite agg has no after_key', async () => {
    mockCompositeAggPage(esClient, ['user:a@okta']);
    (esClient.esql.query as jest.Mock).mockResolvedValueOnce({
      values: [esqlRow('user:a@okta')],
    });

    await collectPages(
      calculateBaseEntityScores({
        pageTimings: createPageStepTimings(),
        esClient,
        crudClient,
        logger,
        createMissingEntities: false,
        ...baseParams,
      })
    );

    expect(esClient.search as jest.Mock).toHaveBeenCalledTimes(1);
    expect(esClient.esql.query as jest.Mock).toHaveBeenCalledTimes(1);

    const compositeCall = (esClient.search as jest.Mock).mock.calls[0][0];
    expect(compositeCall.index).toBe(baseParams.alertsIndex);
    expect(compositeCall.aggs.by_entity_id.composite.size).toBe(baseParams.pageSize);
    expect(compositeCall.ignore_unavailable).toBe(true);

    const esqlQuery = (esClient.esql.query as jest.Mock).mock.calls[0][0].query as string;
    expect(esqlQuery).toContain('entity_id <= "user:a@okta"');
    expect(esqlQuery).not.toContain('entity_id >');
  });

  it('paginates by composite after_key and applies a half-open EUID range to scoring', async () => {
    mockCompositeAggPage(esClient, ['user:001@okta', 'user:002@okta'], {
      entity_id: 'user:002@okta',
    });
    mockCompositeAggPage(esClient, ['user:003@okta']);

    (esClient.esql.query as jest.Mock)
      .mockResolvedValueOnce({
        values: [esqlRow('user:001@okta'), esqlRow('user:002@okta')],
      })
      .mockResolvedValueOnce({ values: [esqlRow('user:003@okta')] });

    await collectPages(
      calculateBaseEntityScores({
        pageTimings: createPageStepTimings(),
        esClient,
        crudClient,
        logger,
        createMissingEntities: false,
        ...baseParams,
      })
    );

    expect(esClient.search as jest.Mock).toHaveBeenCalledTimes(2);
    const secondCompositeCall = (esClient.search as jest.Mock).mock.calls[1][0];
    expect(secondCompositeCall.aggs.by_entity_id.composite.after).toEqual({
      entity_id: 'user:002@okta',
    });

    const secondEsqlQuery = (esClient.esql.query as jest.Mock).mock.calls[1][0].query as string;
    // Half-open range: previous upper becomes the new exclusive lower.
    expect(secondEsqlQuery).toContain('entity_id > "user:002@okta"');
    expect(secondEsqlQuery).toContain('entity_id <= "user:003@okta"');
  });

  it('does not produce another ES|QL call when the abort signal fires between pages', async () => {
    const controller = new AbortController();
    mockCompositeAggPage(esClient, ['user:a@okta'], { entity_id: 'user:a@okta' });

    (esClient.esql.query as jest.Mock).mockImplementationOnce(async () => {
      controller.abort();
      return { values: [esqlRow('user:a@okta')] };
    });

    await collectPages(
      calculateBaseEntityScores({
        pageTimings: createPageStepTimings(),
        esClient,
        crudClient,
        logger,
        createMissingEntities: false,
        ...baseParams,
        abortSignal: controller.signal,
      })
    );

    expect(esClient.esql.query as jest.Mock).toHaveBeenCalledTimes(1);
  });

  it('fetches modifier entities only for IDs that produced scores', async () => {
    // Composite agg returns three IDs but only two get scored.
    mockCompositeAggPage(esClient, ['user:a@okta', 'user:b@okta', 'user:c@okta']);
    (esClient.esql.query as jest.Mock).mockResolvedValueOnce({
      values: [esqlRow('user:a@okta'), esqlRow('user:b@okta')],
    });

    await collectPages(
      calculateBaseEntityScores({
        pageTimings: createPageStepTimings(),
        esClient,
        crudClient,
        logger,
        createMissingEntities: false,
        ...baseParams,
      })
    );

    expect(crudClient.listEntities as jest.Mock).toHaveBeenCalledTimes(1);
    const fetchArgs = (crudClient.listEntities as jest.Mock).mock.calls[0][0];
    expect(fetchArgs.filter).toEqual({
      terms: { 'entity.id': ['user:a@okta', 'user:b@okta'] },
    });
  });

  it('terminates without scoring when the composite agg returns zero buckets', async () => {
    mockCompositeAggPage(esClient, []);

    await collectPages(
      calculateBaseEntityScores({
        pageTimings: createPageStepTimings(),
        esClient,
        crudClient,
        logger,
        createMissingEntities: false,
        ...baseParams,
      })
    );

    expect(esClient.search as jest.Mock).toHaveBeenCalledTimes(1);
    expect(esClient.esql.query as jest.Mock).not.toHaveBeenCalled();
  });

  describe('when every alert has a stamped EUID', () => {
    beforeEach(() => {
      (esClient.count as jest.Mock).mockResolvedValue({ count: 0 });
    });

    const run = () =>
      collectPages(
        calculateBaseEntityScores({
          pageTimings: createPageStepTimings(),
          esClient,
          crudClient,
          logger,
          createMissingEntities: false,
          ...baseParams,
        })
      );

    it('marks every page as scored from stamped EUIDs', async () => {
      mockCompositeAggPage(esClient, ['user:a@okta']);
      esClient.esql.query = jest.fn().mockResolvedValue({ values: [esqlRow('user:a@okta')] });

      const pages = await run();

      expect(pages.map(({ entityIdSource }) => entityIdSource)).toEqual(['stamped']);
    });

    it('checks for unstamped alerts of the type being scored', async () => {
      mockCompositeAggPage(esClient, []);

      await run();

      const countCall = (esClient.count as jest.Mock).mock.calls[0][0];
      expect(countCall.index).toBe(baseParams.alertsIndex);
      expect(countCall.ignore_unavailable).toBe(true);
      expect(countCall.query.bool.must_not).toEqual([
        { prefix: { 'kibana.alert.entity.id': 'user:' } },
      ]);
    });

    it('pages through the stamped field without a runtime mapping, starting at the type prefix', async () => {
      mockCompositeAggPage(esClient, ['user:a@okta']);
      (esClient.esql.query as jest.Mock).mockResolvedValueOnce({
        values: [esqlRow('user:a@okta')],
      });

      await run();

      const compositeCall = (esClient.search as jest.Mock).mock.calls[0][0];
      expect(compositeCall.runtime_mappings).toBeUndefined();
      expect(compositeCall.ignore_unavailable).toBe(true);
      expect(compositeCall.aggs.by_entity_id.composite.sources).toEqual([
        { entity_id: { terms: { field: 'kibana.alert.entity.id' } } },
      ]);
      expect(compositeCall.aggs.by_entity_id.composite.after).toEqual({ entity_id: 'user:' });
      expect(compositeCall.query.bool.filter).toContainEqual({
        prefix: { 'kibana.alert.entity.id': 'user:' },
      });
    });

    it("limits each scoring query to its page's stamped EUIDs", async () => {
      mockCompositeAggPage(esClient, ['user:001@okta', 'user:002@okta'], {
        entity_id: 'user:002@okta',
      });
      mockCompositeAggPage(esClient, ['user:003@okta']);
      (esClient.esql.query as jest.Mock)
        .mockResolvedValueOnce({ values: [esqlRow('user:001@okta')] })
        .mockResolvedValueOnce({ values: [esqlRow('user:003@okta')] });

      await run();

      const [firstFilter, secondFilter] = (esClient.esql.query as jest.Mock).mock.calls.map(
        ([request]) => request.filter.bool.filter
      );
      // The first page starts at the type prefix so other types' EUIDs that sort before it are
      // left out.
      expect(firstFilter).toContainEqual({
        range: { 'kibana.alert.entity.id': { gte: 'user:', lte: 'user:002@okta' } },
      });
      expect(secondFilter).toContainEqual({
        range: { 'kibana.alert.entity.id': { gt: 'user:002@okta', lte: 'user:003@okta' } },
      });
      // The computed EUID range stays in the query, so the filter only narrows what it reads.
      const secondQuery = (esClient.esql.query as jest.Mock).mock.calls[1][0].query as string;
      expect(secondQuery).toContain('entity_id > "user:002@okta"');
    });

    it("stops at the first EUID of another type, since the stamp holds every type's EUID", async () => {
      // Host alerts often carry a user EUID too, and user EUIDs sort after host ones.
      mockCompositeAggPage(esClient, ['host:a', 'host:b', 'user:x@okta'], {
        entity_id: 'user:x@okta',
      });
      (esClient.esql.query as jest.Mock).mockResolvedValueOnce({
        values: [esqlRow('host:a'), esqlRow('host:b')],
      });

      await collectPages(
        calculateBaseEntityScores({
          pageTimings: createPageStepTimings(),
          esClient,
          crudClient,
          logger,
          createMissingEntities: false,
          ...baseParams,
          entityType: EntityType.host,
        })
      );

      expect(esClient.search as jest.Mock).toHaveBeenCalledTimes(1);
      expect(esClient.esql.query as jest.Mock).toHaveBeenCalledTimes(1);
      const query = (esClient.esql.query as jest.Mock).mock.calls[0][0].query as string;
      expect(query).toContain('entity_id <= "host:b"');
    });

    it('scores nothing when the first stamped EUID belongs to another type', async () => {
      mockCompositeAggPage(esClient, ['user:x@okta']);

      await collectPages(
        calculateBaseEntityScores({
          pageTimings: createPageStepTimings(),
          esClient,
          crudClient,
          logger,
          createMissingEntities: false,
          ...baseParams,
          entityType: EntityType.host,
        })
      );

      expect(esClient.esql.query as jest.Mock).not.toHaveBeenCalled();
    });
  });

  describe('when some alerts have no stamped EUID', () => {
    it('marks every page as scored from derived EUIDs', async () => {
      mockCompositeAggPage(esClient, ['user:a@okta']);
      esClient.esql.query = jest.fn().mockResolvedValue({ values: [esqlRow('user:a@okta')] });

      const pages = await collectPages(
        calculateBaseEntityScores({
          pageTimings: createPageStepTimings(),
          esClient,
          crudClient,
          logger,
          createMissingEntities: false,
          ...baseParams,
        })
      );

      expect(pages.map(({ entityIdSource }) => entityIdSource)).toEqual(['derived']);
    });

    it('derives EUIDs with the runtime mapping and reads every alert in range', async () => {
      mockCompositeAggPage(esClient, ['user:a@okta']);
      (esClient.esql.query as jest.Mock).mockResolvedValueOnce({
        values: [esqlRow('user:a@okta')],
      });

      await collectPages(
        calculateBaseEntityScores({
          pageTimings: createPageStepTimings(),
          esClient,
          crudClient,
          logger,
          createMissingEntities: false,
          ...baseParams,
        })
      );

      const compositeCall = (esClient.search as jest.Mock).mock.calls[0][0];
      expect(compositeCall.runtime_mappings.entity_id).toBeDefined();
      const [{ filter }] = (esClient.esql.query as jest.Mock).mock.calls[0];
      expect(filter).toEqual({ bool: { filter: baseParams.alertFilters } });
    });
  });

  describe('scoreBaseEntities entity store refresh', () => {
    const scoreOnePage = async (entityStoreRefresh?: false) => {
      mockCompositeAggPage(esClient, ['user:a@okta']);
      (esClient.esql.query as jest.Mock).mockResolvedValueOnce({
        values: [esqlRow('user:a@okta')],
      });
      (crudClient.listEntities as jest.Mock).mockResolvedValue({
        entities: [
          {
            entity: {
              id: 'user:a@okta',
              attributes: { watchlists: [] },
              relationships: { resolution: { resolved_to: undefined } },
            },
            asset: { criticality: undefined },
          },
        ],
        nextSearchAfter: undefined,
      });

      await scoreBaseEntities({
        pageTimings: createPageStepTimings(),
        esClient,
        crudClient,
        logger,
        writer: {
          bulk: jest.fn().mockResolvedValue({ errors: [], docs_written: 1, took: 1 }),
        } as unknown as RiskEngineDataWriter,
        idBasedRiskScoringEnabled: true,
        createMissingEntities: false,
        ...(entityStoreRefresh === undefined ? {} : { entityStoreRefresh }),
        ...baseParams,
      });
    };

    it('leaves the entity store refresh to its default, which waits, unless asked otherwise', async () => {
      await scoreOnePage();

      expect(crudClient.bulkUpdateEntity).toHaveBeenCalledTimes(1);
      expect(jest.mocked(crudClient.bulkUpdateEntity).mock.calls[0][0].refresh).toBeUndefined();
    });

    it('forwards the entity store refresh option', async () => {
      await scoreOnePage(false);

      expect(crudClient.bulkUpdateEntity).toHaveBeenCalledWith(
        expect.objectContaining({ refresh: false })
      );
    });
  });

  describe('scoreBaseEntities not_in_store filter', () => {
    const buildWriter = (): RiskEngineDataWriter =>
      ({
        bulk: jest
          .fn<Promise<{ errors: never[]; docs_written: number; took: number }>, [unknown]>()
          .mockImplementation(async (params) => {
            const [scoresArr] = Object.values(params as Record<string, unknown[]>);
            return { errors: [], docs_written: scoresArr.length, took: 1 };
          }),
      }) as unknown as RiskEngineDataWriter;

    const makeStoreEntity = (entityId: string) => ({
      entity: {
        id: entityId,
        attributes: { watchlists: [] },
        relationships: { resolution: { resolved_to: undefined } },
      },
      asset: { criticality: undefined },
    });

    it('retains acknowledged writes when a later page query fails', async () => {
      mockCompositeAggPage(esClient, ['user:a@okta'], { entity_id: 'user:a@okta' });
      mockCompositeAggPage(esClient, ['user:b@okta']);
      const failure = new Error('second page failed');
      jest
        .mocked(esClient.esql.query)
        .mockResolvedValueOnce({ columns: [], values: [esqlRow('user:a@okta')], is_partial: true })
        .mockRejectedValueOnce(failure);
      jest.mocked(crudClient.listEntities).mockResolvedValue({
        entities: [makeStoreEntity('user:a@okta')],
        nextSearchAfter: undefined,
      });
      const writer = buildWriter();
      const pageTimings = createPageStepTimings({ profile: false });
      await expect(
        scoreBaseEntities({
          ...baseParams,
          esClient,
          crudClient,
          logger,
          writer,
          pageTimings,
          idBasedRiskScoringEnabled: false,
          createMissingEntities: false,
        })
      ).rejects.toBe(failure);
      expect(writer.bulk).toHaveBeenCalledTimes(1);
      expect(pageTimings.summary()).toMatchObject({
        counters: { riskDocumentsWritten: 1, partialResponses: 1 },
        laterPages: {
          steps: expect.arrayContaining([
            expect.objectContaining({ tags: ['esql'], calls: 1, failures: 1 }),
          ]),
        },
      });
      expect(jest.mocked(esClient.esql.query).mock.calls[0][0]).not.toHaveProperty('profile');
    });

    it('drops scores whose entity_id is not in the entity store before persistence', async () => {
      // Composite agg + ES|QL produce two scored entities; one is in store, one is not.
      mockCompositeAggPage(esClient, ['user:in-store@okta', 'user:phantom@okta']);
      (esClient.esql.query as jest.Mock).mockResolvedValueOnce({
        values: [esqlRow('user:in-store@okta'), esqlRow('user:phantom@okta')],
      });

      // Entity store knows only `user:in-store@okta`. The phantom is alert-only.
      (crudClient.listEntities as jest.Mock).mockResolvedValue({
        entities: [makeStoreEntity('user:in-store@okta')],
        nextSearchAfter: undefined,
      });

      const writer = buildWriter();

      const summary = await scoreBaseEntities({
        pageTimings: createPageStepTimings(),
        esClient,
        crudClient,
        logger,
        writer,
        idBasedRiskScoringEnabled: false,
        createMissingEntities: false,
        ...baseParams,
      });

      // Only the in-store entity reached the writer.
      expect(writer.bulk).toHaveBeenCalledTimes(1);
      const writtenScores = (writer.bulk as jest.Mock).mock.calls[0][0][EntityType.user];
      expect(writtenScores).toHaveLength(1);
      expect(writtenScores[0].id_value).toBe('user:in-store@okta');

      expect(summary.scoresWrittenRiskIndex).toBe(1);
      expect(summary.scoresWrittenEntityStore).toBe(0);
      expect(summary.scoresCalculated).toBe(2);
      expect(summary.scoresDroppedNotInStore).toBe(1);
      expect(summary.scoresMissingFromStore).toBe(1);
      expect(summary.scoresFailed).toBe(0);
      expect(summary.entitiesCreated).toBe(0);
      expect(summary.entityCreationsSkipped).toBe(0);
      expect(summary.entityCreationsFailed).toBe(0);
    });

    it('counts alerts per source, split by whether the entity is in the store', async () => {
      mockCompositeAggPage(esClient, ['user:a@okta', 'user:b@okta', 'user:phantom@okta']);
      (esClient.esql.query as jest.Mock).mockResolvedValueOnce({
        values: [
          esqlRow('user:a@okta', 3, '3:okta'),
          esqlRow('user:b@okta', 3, ['2:okta', '1:azure']),
          esqlRow('user:phantom@okta', 5, '5:azure'),
        ],
      });
      (crudClient.listEntities as jest.Mock).mockResolvedValue({
        entities: [makeStoreEntity('user:a@okta'), makeStoreEntity('user:b@okta')],
        nextSearchAfter: undefined,
      });

      const summary = await scoreBaseEntities({
        pageTimings: createPageStepTimings(),
        esClient,
        crudClient,
        logger,
        writer: buildWriter(),
        createMissingEntities: false,
        idBasedRiskScoringEnabled: false,
        ...baseParams,
      });

      expect(summary.alertSources).toEqual({
        okta: { scored: 5, unmatched: 0 },
        azure: { scored: 1, unmatched: 5 },
      });
    });

    it('reports no alert sources when there are no alerts', async () => {
      mockCompositeAggPage(esClient, []);

      const summary = await scoreBaseEntities({
        pageTimings: createPageStepTimings(),
        esClient,
        crudClient,
        logger,
        writer: buildWriter(),
        createMissingEntities: false,
        idBasedRiskScoringEnabled: false,
        ...baseParams,
      });

      expect(summary.alertSources).toEqual({});
    });

    // Root cause of https://github.com/elastic/kibana/issues/280414.
    //
    // After an asset criticality change the flyout asks the risk engine to score
    // that one entity, which comes through here. If the entity has no alert in
    // the engine's lookback, the composite agg finds nothing, so no score is
    // written and the old one stays in place with the old criticality on it.
    // `scoresWrittenRiskIndex: 0` is what `recalculateEntityRiskScore` reads to
    // decide it needs `persistZeroBaseScore` instead.
    it('reports a successful run with nothing written when the entity has no alerts in range', async () => {
      mockCompositeAggPage(esClient, []);

      const writer = buildWriter();

      const summary = await scoreBaseEntities({
        pageTimings: createPageStepTimings(),
        esClient,
        crudClient,
        logger,
        writer,
        idBasedRiskScoringEnabled: true,
        createMissingEntities: false,
        ...baseParams,
      });

      expect(esClient.esql.query as jest.Mock).not.toHaveBeenCalled();
      expect(writer.bulk).not.toHaveBeenCalled();
      expect(summary).toEqual(
        expect.objectContaining({
          pagesProcessed: 0,
          scoresCalculated: 0,
          scoresWrittenRiskIndex: 0,
          scoresWrittenEntityStore: 0,
          scoresFailed: 0,
        })
      );
    });

    it('writes no scores when no entity on the page is in the entity store', async () => {
      mockCompositeAggPage(esClient, ['user:phantom-a@okta', 'user:phantom-b@okta']);
      (esClient.esql.query as jest.Mock).mockResolvedValueOnce({
        values: [esqlRow('user:phantom-a@okta'), esqlRow('user:phantom-b@okta')],
      });

      // Entity store has nothing for this page.
      (crudClient.listEntities as jest.Mock).mockResolvedValue({
        entities: [],
        nextSearchAfter: undefined,
      });

      const writer = buildWriter();

      const summary = await scoreBaseEntities({
        pageTimings: createPageStepTimings(),
        esClient,
        crudClient,
        logger,
        writer,
        idBasedRiskScoringEnabled: false,
        createMissingEntities: false,
        ...baseParams,
      });

      const writtenScores = (writer.bulk as jest.Mock).mock.calls[0][0][EntityType.user];
      expect(writtenScores).toHaveLength(0);
      expect(summary.scoresWrittenRiskIndex).toBe(0);
      expect(summary.scoresWrittenEntityStore).toBe(0);
      expect(summary.scoresCalculated).toBe(2);
      expect(summary.scoresDroppedNotInStore).toBe(2);
      expect(summary.scoresMissingFromStore).toBe(2);
      expect(summary.scoresFailed).toBe(0);
      expect(summary.entitiesCreated).toBe(0);
      expect(summary.entityCreationsSkipped).toBe(0);
      expect(summary.entityCreationsFailed).toBe(0);
    });
  });

  describe('scoreBaseEntities create-if-missing path', () => {
    const buildWriter = (): RiskEngineDataWriter =>
      ({
        bulk: jest
          .fn<Promise<{ errors: never[]; docs_written: number; took: number }>, [unknown]>()
          .mockImplementation(async (params) => {
            const [scoresArr] = Object.values(params as Record<string, unknown[]>);
            return { errors: [], docs_written: scoresArr.length, took: 1 };
          }),
      }) as unknown as RiskEngineDataWriter;

    beforeEach(() => {
      crudClient = {
        listEntities: jest.fn(),
        createEntitiesFromSource: jest.fn(),
        bulkUpdateEntity: jest.fn().mockResolvedValue([]),
      } as unknown as EntityUpdateClient;
      (crudClient.listEntities as jest.Mock).mockResolvedValue({
        entities: [],
        nextSearchAfter: undefined,
      });
    });

    it('creates a missing entity and writes its score to the risk index but not the entity store', async () => {
      mockCompositeAggPage(esClient, ['user:new@okta']);
      (esClient.esql.query as jest.Mock).mockResolvedValueOnce({
        values: [esqlRow('user:new@okta')],
      });
      // fetchAlertIdentityDocs's terms+top_hits lookup for the missing EUID.
      (esClient.search as jest.Mock).mockResolvedValueOnce({
        aggregations: {
          by_entity_id: {
            buckets: [
              {
                key: 'user:new@okta',
                latest: { hits: { hits: [{ _source: { user: { name: 'new' } } }] } },
                first_seen: { value_as_string: '2026-01-01T00:00:00.000Z' },
              },
            ],
          },
        },
      });
      (crudClient.createEntitiesFromSource as jest.Mock).mockResolvedValue({
        created: ['user:new@okta'],
        alreadyExists: [],
        skipped: [],
        failed: [],
      });

      const writer = buildWriter();

      const summary = await scoreBaseEntities({
        pageTimings: createPageStepTimings(),
        esClient,
        crudClient,
        logger,
        writer,
        idBasedRiskScoringEnabled: true,
        createMissingEntities: true,
        ...baseParams,
      });

      expect(writer.bulk).toHaveBeenCalledTimes(1);
      const writtenScores = (writer.bulk as jest.Mock).mock.calls[0][0][EntityType.user];
      expect(writtenScores).toHaveLength(1);
      expect(writtenScores[0].id_value).toBe('user:new@okta');

      // Created entities carry entity.risk.* already, so no redundant entity-store update.
      expect(crudClient.bulkUpdateEntity).not.toHaveBeenCalled();

      expect(summary.scoresWrittenRiskIndex).toBe(1);
      expect(summary.scoresMissingFromStore).toBe(1);
      expect(summary.scoresDroppedNotInStore).toBe(0);
      expect(summary.entitiesCreated).toBe(1);
      expect(summary.entityCreationsSkipped).toBe(0);
      expect(summary.entityCreationsFailed).toBe(0);
    });

    describe('representative alert lookup', () => {
      const MISSING_EUID = 'user:new@okta';

      const scoreOneMissingEntity = async (unstampedAlertCount: number) => {
        esClient.count = jest.fn().mockResolvedValue({ count: unstampedAlertCount });
        const search = jest
          .fn()
          .mockResolvedValueOnce({
            aggregations: { by_entity_id: { buckets: [{ key: { entity_id: MISSING_EUID } }] } },
          })
          .mockResolvedValueOnce({
            aggregations: {
              by_entity_id: {
                buckets: [
                  {
                    key: MISSING_EUID,
                    latest: { hits: { hits: [{ _source: { user: { name: 'new' } } }] } },
                    first_seen: { value_as_string: '2026-01-01T00:00:00.000Z' },
                  },
                ],
              },
            },
          });
        esClient.search = search;
        esClient.esql.query = jest.fn().mockResolvedValue({ values: [esqlRow(MISSING_EUID)] });
        crudClient.createEntitiesFromSource = jest.fn().mockResolvedValue({
          created: [MISSING_EUID],
          alreadyExists: [],
          skipped: [],
          failed: [],
        });

        const summary = await scoreBaseEntities({
          pageTimings: createPageStepTimings(),
          esClient,
          crudClient,
          logger,
          writer: buildWriter(),
          idBasedRiskScoringEnabled: true,
          createMissingEntities: true,
          ...baseParams,
        });

        return { search, summary };
      };

      it('looks the alert up by the stored entity ID when base scoring paged by it', async () => {
        const { search, summary } = await scoreOneMissingEntity(0);

        expect(search).toHaveBeenCalledTimes(2);
        expect(search).toHaveBeenNthCalledWith(
          2,
          expect.not.objectContaining({ runtime_mappings: expect.anything() }),
          expect.anything()
        );
        expect(search).toHaveBeenNthCalledWith(
          2,
          expect.objectContaining({
            query: expect.objectContaining({
              bool: expect.objectContaining({
                filter: [{ terms: { 'kibana.alert.entity.id': [MISSING_EUID] } }],
              }),
            }),
            aggs: {
              by_entity_id: expect.objectContaining({
                terms: { field: 'kibana.alert.entity.id', size: 1, include: [MISSING_EUID] },
              }),
            },
          }),
          expect.anything()
        );
        expect(summary.entitiesCreated).toBe(1);
      });

      it('looks the alert up by the derived entity ID when base scoring derived it', async () => {
        const { search, summary } = await scoreOneMissingEntity(1);

        expect(search).toHaveBeenCalledTimes(2);
        expect(search).toHaveBeenNthCalledWith(
          2,
          expect.objectContaining({
            runtime_mappings: { entity_id: expect.objectContaining({ type: 'keyword' }) },
            query: expect.objectContaining({
              bool: expect.objectContaining({
                filter: [{ terms: { entity_id: [MISSING_EUID] } }],
              }),
            }),
            aggs: {
              by_entity_id: expect.objectContaining({
                terms: { field: 'entity_id', size: 1 },
              }),
            },
          }),
          expect.anything()
        );
        expect(summary.entitiesCreated).toBe(1);
      });

      it('does not re-check for unstamped alerts when creating entities', async () => {
        const { search } = await scoreOneMissingEntity(0);

        expect(search).toHaveBeenCalledTimes(2);
        expect(esClient.count).toHaveBeenCalledTimes(1);
      });
    });

    it('routes a 409 race to the entity store update path in addition to the risk index', async () => {
      mockCompositeAggPage(esClient, ['user:raced@okta']);
      (esClient.esql.query as jest.Mock).mockResolvedValueOnce({
        values: [esqlRow('user:raced@okta')],
      });
      (esClient.search as jest.Mock).mockResolvedValueOnce({
        aggregations: {
          by_entity_id: {
            buckets: [
              {
                key: 'user:raced@okta',
                latest: { hits: { hits: [{ _source: { user: { name: 'raced' } } }] } },
                first_seen: { value_as_string: '2026-01-01T00:00:00.000Z' },
              },
            ],
          },
        },
      });
      (crudClient.createEntitiesFromSource as jest.Mock).mockResolvedValue({
        created: [],
        alreadyExists: ['user:raced@okta'],
        skipped: [],
        failed: [],
      });

      const writer = buildWriter();

      const summary = await scoreBaseEntities({
        pageTimings: createPageStepTimings(),
        esClient,
        crudClient,
        logger,
        writer,
        idBasedRiskScoringEnabled: true,
        createMissingEntities: true,
        ...baseParams,
      });

      const writtenScores = (writer.bulk as jest.Mock).mock.calls[0][0][EntityType.user];
      expect(writtenScores).toHaveLength(1);
      expect(crudClient.bulkUpdateEntity).toHaveBeenCalledTimes(1);

      expect(summary.scoresMissingFromStore).toBe(1);
      expect(summary.scoresDroppedNotInStore).toBe(0);
      expect(summary.entitiesCreated).toBe(0);
      expect(summary.entityCreationsSkipped).toBe(0);
      expect(summary.entityCreationsFailed).toBe(0);
    });

    it('drops policy-rejected candidates and counts them, without writing anything for them', async () => {
      mockCompositeAggPage(esClient, ['user:rejected@okta']);
      (esClient.esql.query as jest.Mock).mockResolvedValueOnce({
        values: [esqlRow('user:rejected@okta')],
      });
      (esClient.search as jest.Mock).mockResolvedValueOnce({
        aggregations: {
          by_entity_id: {
            buckets: [
              {
                key: 'user:rejected@okta',
                latest: { hits: { hits: [{ _source: { user: { name: 'rejected' } } }] } },
                first_seen: { value_as_string: '2026-01-01T00:00:00.000Z' },
              },
            ],
          },
        },
      });
      (crudClient.createEntitiesFromSource as jest.Mock).mockResolvedValue({
        created: [],
        alreadyExists: [],
        skipped: [{ euid: 'user:rejected@okta', reason: 'user_not_local_namespace' }],
        failed: [],
      });

      const writer = buildWriter();

      const summary = await scoreBaseEntities({
        pageTimings: createPageStepTimings(),
        esClient,
        crudClient,
        logger,
        writer,
        idBasedRiskScoringEnabled: true,
        createMissingEntities: true,
        ...baseParams,
      });

      const writtenScores = (writer.bulk as jest.Mock).mock.calls[0][0][EntityType.user];
      expect(writtenScores).toHaveLength(0);
      expect(summary.scoresMissingFromStore).toBe(1);
      expect(summary.scoresDroppedNotInStore).toBe(1);
      expect(summary.entitiesCreated).toBe(0);
      expect(summary.entityCreationsSkipped).toBe(1);
      expect(summary.entityCreationsFailed).toBe(0);
    });

    it('counts a write failure (e.g. euid_mismatch) as failed, not skipped', async () => {
      mockCompositeAggPage(esClient, ['user:mismatched@okta']);
      (esClient.esql.query as jest.Mock).mockResolvedValueOnce({
        values: [esqlRow('user:mismatched@okta')],
      });
      (esClient.search as jest.Mock).mockResolvedValueOnce({
        aggregations: {
          by_entity_id: {
            buckets: [
              {
                key: 'user:mismatched@okta',
                latest: { hits: { hits: [{ _source: { user: { name: 'mismatched' } } }] } },
                first_seen: { value_as_string: '2026-01-01T00:00:00.000Z' },
              },
            ],
          },
        },
      });
      (crudClient.createEntitiesFromSource as jest.Mock).mockResolvedValue({
        created: [],
        alreadyExists: [],
        skipped: [],
        failed: [{ euid: 'user:mismatched@okta', reason: 'euid_mismatch' }],
      });

      const writer = buildWriter();

      const summary = await scoreBaseEntities({
        pageTimings: createPageStepTimings(),
        esClient,
        crudClient,
        logger,
        writer,
        idBasedRiskScoringEnabled: true,
        createMissingEntities: true,
        ...baseParams,
      });

      const writtenScores = (writer.bulk as jest.Mock).mock.calls[0][0][EntityType.user];
      expect(writtenScores).toHaveLength(0);
      expect(summary.scoresMissingFromStore).toBe(1);
      expect(summary.scoresDroppedNotInStore).toBe(1);
      expect(summary.entitiesCreated).toBe(0);
      expect(summary.entityCreationsSkipped).toBe(0);
      expect(summary.entityCreationsFailed).toBe(1);
    });

    it('restores the pre-existing drop behaviour when the kill switch is off', async () => {
      mockCompositeAggPage(esClient, ['user:phantom@okta']);
      (esClient.esql.query as jest.Mock).mockResolvedValueOnce({
        values: [esqlRow('user:phantom@okta')],
      });

      const writer = buildWriter();

      const summary = await scoreBaseEntities({
        pageTimings: createPageStepTimings(),
        esClient,
        crudClient,
        logger,
        writer,
        idBasedRiskScoringEnabled: true,
        createMissingEntities: false,
        ...baseParams,
      });

      expect(esClient.search as jest.Mock).toHaveBeenCalledTimes(1); // composite agg page only
      expect(crudClient.createEntitiesFromSource).not.toHaveBeenCalled();
      const writtenScores = (writer.bulk as jest.Mock).mock.calls[0][0][EntityType.user];
      expect(writtenScores).toHaveLength(0);
      expect(summary.scoresMissingFromStore).toBe(1);
      expect(summary.scoresDroppedNotInStore).toBe(1);
      expect(summary.entitiesCreated).toBe(0);
      expect(summary.entityCreationsSkipped).toBe(0);
      expect(summary.entityCreationsFailed).toBe(0);
    });
  });

  // Second half of the fix for https://github.com/elastic/kibana/issues/280414. When the
  // alert-driven pass writes nothing, this puts a fresh score in place so the entity's current
  // criticality lands on it instead of the row keeping the old level.
  describe('persistZeroBaseScore', () => {
    const buildWriter = (): RiskEngineDataWriter =>
      ({
        bulk: jest.fn().mockImplementation(async (params) => {
          const [scoresArr] = Object.values(params as Record<string, unknown[]>);
          return { errors: [], docs_written: scoresArr.length, took: 1 };
        }),
      }) as unknown as RiskEngineDataWriter;

    const zeroScoreParams = {
      entityType: EntityType.user,
      entityId: 'user:a@okta',
      now: baseParams.now,
      watchlistConfigs: baseParams.watchlistConfigs,
      calculationRunId: baseParams.calculationRunId,
      idBasedRiskScoringEnabled: true,
    };

    it('writes a zero score carrying the criticality on the entity record', async () => {
      (crudClient.listEntities as jest.Mock).mockResolvedValue({
        entities: [
          {
            entity: { id: 'user:a@okta', attributes: { watchlists: [] } },
            asset: { criticality: 'extreme_impact' },
          },
        ],
        nextSearchAfter: undefined,
      });

      const writer = buildWriter();

      const written = await persistZeroBaseScore({
        crudClient,
        logger,
        writer,
        ...zeroScoreParams,
      });

      expect(written).toBe(1);
      const [score] = (writer.bulk as jest.Mock).mock.calls[0][0][EntityType.user];
      expect(score.id_field).toBe('entity.id');
      expect(score.id_value).toBe('user:a@okta');
      expect(score.calculated_score_norm).toBe(0);
      expect(score.category_1_count).toBe(0);
      // The current level, with a contribution of 0 because there are no alerts for it to lift.
      expect(score.modifiers).toEqual([
        expect.objectContaining({
          type: 'asset_criticality',
          contribution: 0,
          metadata: expect.objectContaining({ criticality_level: 'extreme_impact' }),
        }),
      ]);
    });

    it('writes nothing when the entity is missing from the store', async () => {
      // Writing here would replace a score that has modifiers with one that has none.
      (crudClient.listEntities as jest.Mock).mockResolvedValue({
        entities: [],
        nextSearchAfter: undefined,
      });

      const writer = buildWriter();

      const written = await persistZeroBaseScore({
        crudClient,
        logger,
        writer,
        ...zeroScoreParams,
      });

      expect(written).toBe(0);
      expect(writer.bulk).not.toHaveBeenCalled();
    });
  });
});
