/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { CRUDClient } from '@kbn/entity-store/server/domain/crud/crud_client';
import type { StaleEntity } from './soft_delete';
import {
  applyBulkRemoveSource,
  bulkRemoveSourceOperationsFactory,
  REMOVE_SOURCE_SCRIPT,
} from './soft_delete';

jest.mock('../sync/entity_store_sync');

const { removeWatchlistAttributeFromStore } = jest.requireMock('../sync/entity_store_sync') as {
  removeWatchlistAttributeFromStore: jest.Mock;
};

const logger = loggingSystemMock.createLogger();

describe('bulkRemoveSourceOperationsFactory', () => {
  const buildOps = bulkRemoveSourceOperationsFactory(logger);
  const targetIndex = '.entity_analytics.watchlists.test-watchlist-default';

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('generates update operations with the remove-source script', () => {
    const staleEntities: StaleEntity[] = [
      { docId: 'doc-1', sourceId: 'source-1' },
      { docId: 'doc-2', sourceId: 'source-1' },
    ];

    const ops = buildOps({ staleEntities, sourceType: 'index', targetIndex });

    expect(ops).toHaveLength(4);

    expect(ops[0]).toEqual({
      update: { _index: targetIndex, _id: 'doc-1', retry_on_conflict: 3 },
    });
    expect(ops[1]).toEqual(
      expect.objectContaining({
        script: expect.objectContaining({
          source: REMOVE_SOURCE_SCRIPT,
          params: expect.objectContaining({
            source_id: 'source-1',
            source_type: 'index',
          }),
        }),
      })
    );

    expect(ops[2]).toEqual({
      update: { _index: targetIndex, _id: 'doc-2', retry_on_conflict: 3 },
    });
    expect(ops[3]).toEqual(
      expect.objectContaining({
        script: expect.objectContaining({
          source: REMOVE_SOURCE_SCRIPT,
          params: expect.objectContaining({
            source_id: 'source-1',
            source_type: 'index',
          }),
        }),
      })
    );
  });

  it('returns an empty array when no stale entities are provided', () => {
    const ops = buildOps({ staleEntities: [], sourceType: 'index', targetIndex });
    expect(ops).toHaveLength(0);
  });

  it('includes a valid ISO timestamp in params.now', () => {
    const staleEntities: StaleEntity[] = [{ docId: 'doc-1', sourceId: 'source-1' }];

    const ops = buildOps({ staleEntities, sourceType: 'index', targetIndex });
    const scriptBody = ops[1] as { script: { params: { now: string } } };

    expect(scriptBody.script.params.now).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
  });
});

describe('REMOVE_SOURCE_SCRIPT', () => {
  // The script runs in Elasticsearch (Painless), so Jest can only assert its contract. The
  // behaviour is covered by the watchlist lifecycle API integration test.
  it('skips documents that do not carry the source type before it touches source_ids', () => {
    const guardIndex = REMOVE_SOURCE_SCRIPT.indexOf("ctx.op = 'noop'");
    const removeSourceIdIndex = REMOVE_SOURCE_SCRIPT.indexOf('source_ids.removeIf');

    expect(guardIndex).toBeGreaterThan(-1);
    expect(guardIndex).toBeLessThan(removeSourceIdIndex);
    expect(REMOVE_SOURCE_SCRIPT).toContain('!sources.contains(params.source_type)');
  });

  it('still hard-deletes a document once no source type remains', () => {
    expect(REMOVE_SOURCE_SCRIPT).toContain("ctx.op = 'delete'");
  });
});

describe('applyBulkRemoveSource', () => {
  const watchlist = { id: 'wl-1', name: 'watchlist', index: '.entity_analytics.watchlists.test' };
  const crudClient = {} as CRUDClient;
  const staleEntities: StaleEntity[] = [
    { docId: 'wl-1:user:alice@unknown', sourceId: 'source-1' },
    { docId: 'wl-1:user:bob@unknown', sourceId: 'source-1' },
  ];

  const run = async (items: Array<{ result: string }>) => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.bulk.mockResolvedValue({
      errors: false,
      took: 1,
      items: items.map((item) => ({ update: { _index: watchlist.index, status: 200, ...item } })),
    } as never);

    await applyBulkRemoveSource({
      esClient,
      crudClient,
      logger,
      staleEntities,
      sourceType: 'store',
      watchlistsByEuid: new Map(),
      watchlist,
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('removes the watchlist attribute only for documents that were hard-deleted', async () => {
    await run([{ result: 'deleted' }, { result: 'noop' }]);

    expect(removeWatchlistAttributeFromStore).toHaveBeenCalledTimes(1);
    expect(removeWatchlistAttributeFromStore).toHaveBeenCalledWith(
      expect.objectContaining({
        watchlistId: 'wl-1',
        entityRefs: [expect.objectContaining({ euid: 'user:alice@unknown', type: 'user' })],
      })
    );
  });

  it('does not touch the entity store when every document was skipped', async () => {
    await run([{ result: 'noop' }, { result: 'noop' }]);

    expect(removeWatchlistAttributeFromStore).not.toHaveBeenCalled();
  });
});
