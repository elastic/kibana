/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { EntityUpdateClient } from '@kbn/entity-store/server';
import { EntityType } from '../../../../../../common/entity_analytics/types';
import { buildLookupIndex } from './build_lookup_index';
import type { ScopedLogger } from '../utils/with_log_context';

const NOW = '2026-01-01T00:00:00.000Z';
const RUN_ID = 'run-123';

const buildLogger = (): ScopedLogger =>
  ({
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  }) as unknown as ScopedLogger;

describe('build_lookup_index', () => {
  let esClient: ElasticsearchClient;
  let crudClient: EntityUpdateClient;
  let logger: ScopedLogger;

  beforeEach(() => {
    esClient = elasticsearchServiceMock.createScopedClusterClient().asCurrentUser;
    (esClient.bulk as jest.Mock).mockResolvedValue({ errors: false, items: [] });
    (esClient.indices.refresh as jest.Mock).mockResolvedValue({});
    logger = buildLogger();
    crudClient = {
      listEntityRiskInputs: jest.fn(),
    } as unknown as EntityUpdateClient;
  });

  it('reads only entities with resolved_to, sorted by entity.id, and writes alias rows', async () => {
    (crudClient.listEntityRiskInputs as jest.Mock).mockResolvedValueOnce({
      entities: [
        {
          entity: {
            id: 'host:1',
            relationships: { resolution: { resolved_to: 'host:target' } },
          },
        },
      ],
      nextSearchAfter: undefined,
    });

    const result = await buildLookupIndex({
      esClient,
      crudClient,
      logger,
      lookupIndex: '.lookup-default',
      entityTypes: [EntityType.host],
      calculationRunId: RUN_ID,
      now: NOW,
    });

    expect(result).toEqual({
      lookupRowsWritten: 2,
      entitiesIterated: 1,
      pagesProcessed: 1,
      bulkBatches: 1,
      lookupRowsFailed: 0,
    });
    expect(crudClient.listEntityRiskInputs).toHaveBeenCalledWith(
      expect.objectContaining({
        filter: [
          { terms: { 'entity.EngineMetadata.Type': [EntityType.host] } },
          { exists: { field: 'entity.relationships.resolution.resolved_to' } },
        ],
        sort: [{ 'entity.id': 'asc' }],
      })
    );
    expect(esClient.bulk).toHaveBeenCalledWith({
      operations: [
        { index: { _index: '.lookup-default', _id: 'host:target' } },
        {
          entity_id: 'host:target',
          resolution_target_id: 'host:target',
          propagation_target_id: null,
          relationship_type: 'self',
          calculation_run_id: RUN_ID,
          '@timestamp': NOW,
        },
        { index: { _index: '.lookup-default', _id: 'host:1' } },
        {
          entity_id: 'host:1',
          resolution_target_id: 'host:target',
          propagation_target_id: null,
          relationship_type: 'entity.relationships.resolution.resolved_to',
          calculation_run_id: RUN_ID,
          '@timestamp': NOW,
        },
      ],
    });
  });

  it('writes one row per resolution target ahead of its alias rows', async () => {
    // Phase 2 keeps joined alerts that have a lookup row, so targets need one too.
    (crudClient.listEntityRiskInputs as jest.Mock).mockResolvedValueOnce({
      entities: [
        {
          entity: {
            id: 'user:alias-1',
            relationships: { resolution: { resolved_to: 'user:target' } },
          },
        },
        {
          entity: {
            id: 'user:alias-2',
            relationships: { resolution: { resolved_to: 'user:target' } },
          },
        },
      ],
      nextSearchAfter: undefined,
    });

    await buildLookupIndex({
      esClient,
      crudClient,
      logger,
      lookupIndex: '.lookup-default',
      entityTypes: [EntityType.user],
      calculationRunId: RUN_ID,
      now: NOW,
    });

    const aliasRow = (entityId: string) => ({
      entity_id: entityId,
      resolution_target_id: 'user:target',
      propagation_target_id: null,
      relationship_type: 'entity.relationships.resolution.resolved_to',
      calculation_run_id: RUN_ID,
      '@timestamp': NOW,
    });
    expect(esClient.bulk).toHaveBeenCalledWith({
      operations: [
        { index: { _index: '.lookup-default', _id: 'user:target' } },
        {
          entity_id: 'user:target',
          resolution_target_id: 'user:target',
          propagation_target_id: null,
          relationship_type: 'self',
          calculation_run_id: RUN_ID,
          '@timestamp': NOW,
        },
        { index: { _index: '.lookup-default', _id: 'user:alias-1' } },
        aliasRow('user:alias-1'),
        { index: { _index: '.lookup-default', _id: 'user:alias-2' } },
        aliasRow('user:alias-2'),
      ],
    });
  });

  it('returns early when aborted between pages', async () => {
    const abortController = new AbortController();
    (crudClient.listEntityRiskInputs as jest.Mock).mockImplementationOnce(() => {
      abortController.abort();
      return Promise.resolve({
        entities: [{ entity: { id: 'host:1' } }],
        nextSearchAfter: ['cursor-1'],
      });
    });

    const result = await buildLookupIndex({
      esClient,
      crudClient,
      logger,
      lookupIndex: '.lookup-default',
      entityTypes: [EntityType.host],
      calculationRunId: RUN_ID,
      now: NOW,
      abortSignal: abortController.signal,
    });

    expect(result).toEqual({
      lookupRowsWritten: 1,
      entitiesIterated: 1,
      pagesProcessed: 1,
      bulkBatches: 1,
      lookupRowsFailed: 0,
    });
    expect(esClient.indices.refresh).not.toHaveBeenCalled();
  });

  it('keeps paging after a page whose hits were all dropped and ends on the missing cursor', async () => {
    (crudClient.listEntityRiskInputs as jest.Mock)
      .mockResolvedValueOnce({ entities: [], nextSearchAfter: ['host:0'] })
      .mockResolvedValueOnce({
        entities: [{ entity: { id: 'host:1' } }],
        nextSearchAfter: undefined,
      });

    const result = await buildLookupIndex({
      esClient,
      crudClient,
      logger,
      lookupIndex: '.lookup-default',
      entityTypes: [EntityType.host],
      calculationRunId: RUN_ID,
      now: NOW,
    });

    expect(crudClient.listEntityRiskInputs).toHaveBeenCalledTimes(2);
    expect(crudClient.listEntityRiskInputs).toHaveBeenLastCalledWith(
      expect.objectContaining({ searchAfter: ['host:0'] })
    );
    expect(result).toEqual(expect.objectContaining({ pagesProcessed: 2, lookupRowsWritten: 1 }));
  });

  it('skips bulk and still refreshes once for an empty entity store', async () => {
    (crudClient.listEntityRiskInputs as jest.Mock).mockResolvedValueOnce({
      entities: [],
      nextSearchAfter: undefined,
    });

    await buildLookupIndex({
      esClient,
      crudClient,
      logger,
      lookupIndex: '.lookup-default',
      entityTypes: [EntityType.host],
      calculationRunId: RUN_ID,
      now: NOW,
    });

    expect(esClient.bulk).not.toHaveBeenCalled();
    expect(esClient.indices.refresh).toHaveBeenCalledTimes(1);
  });

  it('accumulates mixed bulk failures across pages and throws once at the end', async () => {
    (crudClient.listEntityRiskInputs as jest.Mock)
      .mockResolvedValueOnce({
        entities: [{ entity: { id: 'host:1' } }, { entity: { id: 'host:2' } }],
        nextSearchAfter: ['cursor-1'],
      })
      .mockResolvedValueOnce({
        entities: [{ entity: { id: 'host:3' } }, { entity: { id: 'host:4' } }],
        nextSearchAfter: undefined,
      });
    (esClient.bulk as jest.Mock)
      .mockResolvedValueOnce({
        errors: true,
        items: [
          { index: { _id: 'host:1', status: 201 } },
          { index: { _id: 'host:2', status: 400, error: { reason: 'failed reason A' } } },
        ],
      })
      .mockResolvedValueOnce({
        errors: true,
        items: [
          { index: { _id: 'host:3', status: 201 } },
          { index: { _id: 'host:4', status: 409, error: { reason: 'failed reason B' } } },
        ],
      });

    await expect(
      buildLookupIndex({
        esClient,
        crudClient,
        logger,
        lookupIndex: '.lookup-default',
        entityTypes: [EntityType.host],
        calculationRunId: RUN_ID,
        now: NOW,
      })
    ).rejects.toThrow(
      'Phase 0 lookup build had 2 failed item(s) across 4 iterated entities; reasons: 1x failed reason A; 1x failed reason B'
    );
    expect(esClient.indices.refresh).not.toHaveBeenCalled();
  });

  // Covers the bulk-summary path where ES reports `errors: true` but echoes
  // no `items`. We must charge the entire batch as failed under the catch-all
  // reason instead of silently treating the page as a no-op.
  it('charges all items as failed when bulk reports errors with no item details', async () => {
    (crudClient.listEntityRiskInputs as jest.Mock).mockResolvedValueOnce({
      entities: [{ entity: { id: 'host:1' } }, { entity: { id: 'host:2' } }],
      nextSearchAfter: undefined,
    });
    (esClient.bulk as jest.Mock).mockResolvedValueOnce({ errors: true, items: [] });

    await expect(
      buildLookupIndex({
        esClient,
        crudClient,
        logger,
        lookupIndex: '.lookup-default',
        entityTypes: [EntityType.host],
        calculationRunId: RUN_ID,
        now: NOW,
      })
    ).rejects.toThrow(
      'Phase 0 lookup build had 2 failed item(s) across 2 iterated entities; reasons: 2x unknown_bulk_error'
    );
  });
});
