/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPageStepTimings } from '../instrumentation/page_step_timings';
import type { ElasticsearchClient } from '@kbn/core/server';
import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { EntityUpdateClient } from '@kbn/entity-store/server';
import { EntityType } from '../../../../../../common/entity_analytics/types';
import type { EntityRiskScoreRecord } from '../../../../../../common/api/entity_analytics/common';
import { EntityRiskLevelsEnum } from '../../../../../../common/api/entity_analytics/common';
import { RiskEngineDataWriter } from '../../risk_engine_data_writer';
import { runResolutionScoringStep } from './run_resolution_scoring_step';
import { calculateResolutionGroupScores } from './resolution_scores';
import type { ScoredEntityPage } from './pipeline_types';
import { zeroResolutionScores } from './zero_resolution_scores';
import { persistScoresToEntityStore, persistScoresToRiskIndex } from './persist_scores';

jest.mock('./resolution_scores');
jest.mock('./zero_resolution_scores');
jest.mock('./persist_scores');

const createRiskScore = (
  overrides: Partial<EntityRiskScoreRecord> = {}
): EntityRiskScoreRecord => ({
  '@timestamp': '2023-02-15T00:15:19.231Z',
  id_field: 'host.name',
  id_value: 'hostname',
  calculated_level: EntityRiskLevelsEnum.High,
  calculated_score: 149,
  calculated_score_norm: 85.332,
  category_1_score: 85,
  category_1_count: 12,
  category_2_count: 0,
  category_2_score: 0,
  criticality_level: 'high_impact',
  criticality_modifier: 2,
  notes: [],
  inputs: [],
  ...overrides,
});

async function* scorePages(
  pages: EntityRiskScoreRecord[][],
  entities: ScoredEntityPage['entities'] = new Map()
): AsyncGenerator<Pick<ScoredEntityPage, 'scores' | 'entities'>, number> {
  for (const scores of pages) {
    yield { scores, entities };
  }
  return pages.length;
}

async function* scoreThenFail(
  page: EntityRiskScoreRecord[],
  failure: Error
): AsyncGenerator<Pick<ScoredEntityPage, 'scores' | 'entities'>, number> {
  yield { scores: page, entities: new Map() };
  throw failure;
}

describe('runResolutionScoringStep', () => {
  let esClient: ElasticsearchClient;
  let crudClient: EntityUpdateClient;
  const logger = loggingSystemMock.createLogger();

  beforeEach(() => {
    esClient = elasticsearchServiceMock.createScopedClusterClient().asCurrentUser;
    crudClient = {} as EntityUpdateClient;
    (persistScoresToRiskIndex as jest.Mock).mockResolvedValue(0);
    (persistScoresToEntityStore as jest.Mock).mockResolvedValue({
      docsWritten: 0,
      errorsCount: 0,
    });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('does not report no_alias_groups when aborted before first page is processed', async () => {
    const abortController = new AbortController();
    abortController.abort();
    (calculateResolutionGroupScores as jest.Mock).mockReturnValue(scorePages([[]]));

    const result = await runResolutionScoringStep({
      pageTimings: createPageStepTimings(),
      esClient,
      crudClient,
      logger,
      entityType: EntityType.host,
      alertsIndex: '.alerts-security.alerts-default',
      pageSize: 1000,
      sampleSize: 1000,
      now: '2026-01-01T00:00:00.000Z',
      calculationRunId: 'run-1',
      abortSignal: abortController.signal,
      watchlistConfigs: new Map(),
      writer: {} as unknown as RiskEngineDataWriter,
      alertFilters: [],
    });

    expect(result).toEqual({
      scoresWrittenRiskIndex: 0,
      scoresWrittenEntityStore: 0,
      scoresFailed: 0,
      pagesProcessed: 0,
      skippedReason: undefined,
      scores: {},
      scoresUnchangedInStore: 0,
    });
  });

  it('reports no_alias_groups when no pages are returned', async () => {
    (calculateResolutionGroupScores as jest.Mock).mockReturnValue(scorePages([]));

    const result = await runResolutionScoringStep({
      pageTimings: createPageStepTimings(),
      esClient,
      crudClient,
      logger,
      entityType: EntityType.host,
      alertsIndex: '.alerts-security.alerts-default',
      pageSize: 1000,
      sampleSize: 1000,
      now: '2026-01-01T00:00:00.000Z',
      calculationRunId: 'run-1',
      watchlistConfigs: new Map(),
      writer: {} as unknown as RiskEngineDataWriter,
      alertFilters: [],
    });

    expect(result).toEqual({
      scoresWrittenRiskIndex: 0,
      scoresWrittenEntityStore: 0,
      scoresFailed: 0,
      pagesProcessed: 0,
      skippedReason: 'no_alias_groups',
      scores: {},
      scoresUnchangedInStore: 0,
    });
  });

  describe('entity store refresh', () => {
    const run = (entityStoreRefresh?: false) =>
      runResolutionScoringStep({
        pageTimings: createPageStepTimings(),
        esClient,
        crudClient,
        logger,
        entityType: EntityType.host,
        alertsIndex: '.alerts-security.alerts-default',
        pageSize: 1000,
        sampleSize: 1000,
        now: '2026-01-01T00:00:00.000Z',
        calculationRunId: 'run-1',
        watchlistConfigs: new Map(),
        writer: {} as unknown as RiskEngineDataWriter,
        alertFilters: [],
        ...(entityStoreRefresh === undefined ? {} : { entityStoreRefresh }),
      });

    beforeEach(() => {
      jest
        .mocked(calculateResolutionGroupScores)
        .mockReturnValue(scorePages([[createRiskScore()]]));
    });

    it('leaves the entity store refresh to its default unless asked otherwise', async () => {
      await run();

      expect(persistScoresToEntityStore).toHaveBeenCalledTimes(1);
      expect(jest.mocked(persistScoresToEntityStore).mock.calls[0][0].refresh).toBeUndefined();
    });

    it('forwards the entity store refresh option', async () => {
      await run(false);

      expect(persistScoresToEntityStore).toHaveBeenCalledWith(
        expect.objectContaining({ refresh: false })
      );
    });
  });

  describe('unchanged scores', () => {
    const changed = createRiskScore({ id_value: 'host:changed' });
    const unchanged = createRiskScore({ id_value: 'host:unchanged' });
    const stored = {
      calculated_level: unchanged.calculated_level,
      calculated_score: Math.fround(unchanged.calculated_score),
      calculated_score_norm: Math.fround(unchanged.calculated_score_norm),
    };
    const entities: ScoredEntityPage['entities'] = new Map([
      ['host:unchanged', { entity: { relationships: { resolution: { risk: stored } } } }],
    ]);

    const run = (pageTimings = createPageStepTimings()) =>
      runResolutionScoringStep({
        pageTimings,
        esClient,
        crudClient,
        logger,
        entityType: EntityType.host,
        alertsIndex: '.alerts-security.alerts-default',
        pageSize: 1000,
        sampleSize: 1000,
        now: '2026-01-01T00:00:00.000Z',
        calculationRunId: 'run-1',
        watchlistConfigs: new Map(),
        writer: {} as unknown as RiskEngineDataWriter,
        alertFilters: [],
      });

    beforeEach(() => {
      jest
        .mocked(calculateResolutionGroupScores)
        .mockReturnValue(scorePages([[changed, unchanged]], entities));
      jest.mocked(persistScoresToRiskIndex).mockResolvedValue(2);
    });

    it('leaves unchanged scores out of the entity store write but not the risk index, and counts them', async () => {
      const pageTimings = createPageStepTimings();

      const result = await run(pageTimings);

      expect(persistScoresToRiskIndex).toHaveBeenCalledWith(
        expect.objectContaining({ scores: [changed, unchanged] })
      );
      expect(persistScoresToEntityStore).toHaveBeenCalledWith(
        expect.objectContaining({ scores: [changed] })
      );
      expect(result.scoresUnchangedInStore).toBe(1);
      expect(pageTimings.summary().counters.scoresUnchangedInStore).toBe(1);
    });
  });

  describe('zero resolution scores', () => {
    const TARGET_ID = 'host:target-1';
    const OTHER_TARGET_ID = 'host:target-2';
    const zeroScore = createRiskScore({
      id_value: TARGET_ID,
      calculated_score: 0,
      calculated_score_norm: 0,
    });

    const run = (overrides: Partial<Parameters<typeof runResolutionScoringStep>[0]> = {}) =>
      runResolutionScoringStep({
        pageTimings: createPageStepTimings(),
        esClient,
        crudClient,
        logger,
        entityType: EntityType.host,
        alertsIndex: '.alerts-security.alerts-default',
        pageSize: 1000,
        sampleSize: 1000,
        now: '2026-01-01T00:00:00.000Z',
        calculationRunId: 'run-1',
        watchlistConfigs: new Map(),
        writer: new RiskEngineDataWriter({
          esClient,
          index: 'risk-score.risk-score-default',
          namespace: 'default',
          logger,
        }),
        targetEntityIds: [TARGET_ID],
        alertFilters: [],
        refresh: 'wait_for',
        collectScores: true,
        ...overrides,
      });

    beforeEach(() => {
      jest.mocked(zeroResolutionScores).mockResolvedValue([zeroScore]);
    });

    it('writes a zero for a target whose group had nothing to score', async () => {
      jest.mocked(calculateResolutionGroupScores).mockReturnValue(scorePages([[]]));
      jest.mocked(persistScoresToRiskIndex).mockResolvedValue(1);

      const result = await run();

      expect(zeroResolutionScores).toHaveBeenCalledWith(expect.anything(), [TARGET_ID]);
      expect(persistScoresToRiskIndex).toHaveBeenCalledWith(
        expect.objectContaining({ scores: [zeroScore], refresh: 'wait_for' })
      );
      expect(persistScoresToEntityStore).toHaveBeenCalledWith(
        expect.objectContaining({ scores: [zeroScore] })
      );
      // The zero has no related entities, so the API reports no resolution score, as before.
      expect(result).toEqual(expect.objectContaining({ scoresWrittenRiskIndex: 1, scores: {} }));
    });

    it('asks for zeros only for the targets that got no score', async () => {
      jest
        .mocked(calculateResolutionGroupScores)
        .mockReturnValue(scorePages([[createRiskScore({ id_value: TARGET_ID })]]));

      await run({ targetEntityIds: [TARGET_ID, OTHER_TARGET_ID] });

      expect(zeroResolutionScores).toHaveBeenCalledWith(expect.anything(), [OTHER_TARGET_ID]);
    });

    it('writes no zero when the target scored but the write failed', async () => {
      // Zeroing here would drop the score of a group that does have alerts.
      jest
        .mocked(calculateResolutionGroupScores)
        .mockReturnValue(scorePages([[createRiskScore({ id_value: TARGET_ID })]]));
      jest.mocked(persistScoresToRiskIndex).mockResolvedValue(0);

      await run();

      expect(zeroResolutionScores).not.toHaveBeenCalled();
    });

    it('writes no zero in a full run, which leaves stale scores to resetToZero', async () => {
      jest.mocked(calculateResolutionGroupScores).mockReturnValue(scorePages([[]]));

      await run({ targetEntityIds: undefined });

      expect(zeroResolutionScores).not.toHaveBeenCalled();
    });

    it('rejects with the failure of a page and keeps the pages written before it', async () => {
      const failure = new Error('verification_exception: Unknown index');
      jest
        .mocked(calculateResolutionGroupScores)
        .mockReturnValue(scoreThenFail([createRiskScore({ id_value: TARGET_ID })], failure));
      jest.mocked(persistScoresToRiskIndex).mockResolvedValue(1);

      await expect(run()).rejects.toBe(failure);

      expect(persistScoresToRiskIndex).toHaveBeenCalledTimes(1);
      expect(persistScoresToEntityStore).toHaveBeenCalledTimes(1);
      expect(zeroResolutionScores).not.toHaveBeenCalled();
    });

    it('writes no zero when the store holds no group for the target', async () => {
      jest.mocked(calculateResolutionGroupScores).mockReturnValue(scorePages([]));

      await run();

      expect(zeroResolutionScores).not.toHaveBeenCalled();
    });

    it('writes no zero when the run is aborted', async () => {
      const abortController = new AbortController();
      abortController.abort();
      jest.mocked(calculateResolutionGroupScores).mockReturnValue(scorePages([[]]));

      await run({ abortSignal: abortController.signal });

      expect(zeroResolutionScores).not.toHaveBeenCalled();
    });

    it('keeps the previous score when building the zero fails', async () => {
      jest.mocked(calculateResolutionGroupScores).mockReturnValue(scorePages([[]]));
      jest.mocked(zeroResolutionScores).mockRejectedValue(new Error('entity store unavailable'));

      const result = await run();

      expect(persistScoresToRiskIndex).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('entity store unavailable'));
      expect(result).toEqual(
        expect.objectContaining({ scoresWrittenRiskIndex: 0, pagesProcessed: 1 })
      );
    });
  });
});
