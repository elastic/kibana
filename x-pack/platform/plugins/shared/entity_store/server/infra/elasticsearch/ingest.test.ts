/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock, type MockedLogger } from '@kbn/logging-mocks';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import type { ESQLSearchResponse } from '@kbn/es-types';
import { ingestEntities } from './ingest';

const TARGET_INDEX = '.entities.v2.latest.default';

const makeEsqlResponse = (rowCount: number): ESQLSearchResponse => ({
  columns: [{ name: 'entity.id', type: 'keyword' }],
  values: Array.from({ length: rowCount }, (_, i) => [`entity-${i}`]),
});

describe('ingestEntities', () => {
  let esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;
  let logger: MockedLogger;

  beforeEach(() => {
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    logger = loggerMock.create();
  });

  // Drains the helper `datasource` (so the mock counts docs), reports `results` through
  // `onSuccess` and invokes `onDrop` once per simulated drop before resolving.
  const mockHelpersBulk = (
    drops: Array<{ status: number; error?: { type?: string; reason?: string } }> = [],
    results: Array<'created' | 'updated' | 'noop'> = []
  ) => {
    const impl = jest.fn().mockImplementation(async (opts: any) => {
      let total = 0;
      for await (const _ of opts.datasource) total++;
      for (const result of results) {
        opts.onSuccess({ result: { update: { _index: TARGET_INDEX, status: 200, result } } });
      }
      for (const drop of drops) {
        opts.onDrop({ ...drop, document: {}, operation: { create: {} }, retried: false });
      }
      const failed = drops.length;
      return { total, failed, successful: total - failed };
    });
    esClient.helpers.bulk = impl as unknown as typeof esClient.helpers.bulk;
    return impl;
  };

  it('splits bulk outcomes into created, updated and noop', async () => {
    mockHelpersBulk([], ['created', 'created', 'updated', 'noop']);

    const outcome = await ingestEntities({
      esClient,
      esqlResponse: makeEsqlResponse(4),
      targetIndex: TARGET_INDEX,
      logger,
      refresh: false,
    });

    expect(outcome).toEqual({
      created: 2,
      updated: 1,
      noop: 1,
      timestampUpdated: 0,
      timestampUpdateMissing: 0,
    });
  });

  it('accounts for every row sent: created + updated + noop + dropped', async () => {
    const onDropped = jest.fn();
    const rowCount = 5;
    mockHelpersBulk(
      [{ status: 403, error: { type: 'security_exception', reason: 'unauthorized' } }],
      ['created', 'updated', 'updated', 'noop']
    );

    const { created, updated, noop } = await ingestEntities({
      esClient,
      esqlResponse: makeEsqlResponse(rowCount),
      targetIndex: TARGET_INDEX,
      logger,
      refresh: false,
      onDropped,
    });

    // The invariant the old single `upserted` counter could not express: it counted rows sent,
    // including ones the bulk API later rejected.
    expect(created + updated + noop + onDropped.mock.calls.length).toBe(rowCount);
  });

  it('reports zeroed counts without calling the bulk API when there is nothing to ingest', async () => {
    const impl = mockHelpersBulk();

    const outcome = await ingestEntities({
      esClient,
      esqlResponse: makeEsqlResponse(0),
      targetIndex: TARGET_INDEX,
      logger,
      refresh: false,
    });

    expect(outcome).toEqual({
      created: 0,
      updated: 0,
      noop: 0,
      timestampUpdated: 0,
      timestampUpdateMissing: 0,
    });
    expect(impl).not.toHaveBeenCalled();
  });

  it('does not log when nothing is dropped', async () => {
    mockHelpersBulk();
    await ingestEntities({
      esClient,
      esqlResponse: makeEsqlResponse(2),
      targetIndex: TARGET_INDEX,
      logger,
      refresh: false,
    });
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('logs a single aggregated error line instead of one per dropped doc', async () => {
    mockHelpersBulk([
      { status: 403, error: { type: 'security_exception', reason: 'unauthorized' } },
      { status: 403, error: { type: 'security_exception', reason: 'unauthorized' } },
      { status: 403, error: { type: 'security_exception', reason: 'unauthorized' } },
    ]);
    await ingestEntities({
      esClient,
      esqlResponse: makeEsqlResponse(3),
      targetIndex: TARGET_INDEX,
      logger,
      refresh: false,
    });
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('security_exception (3, status 403): unauthorized')
    );
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining(TARGET_INDEX));
  });

  it('still invokes onDropped once per dropped doc (metric callback unaffected by log aggregation)', async () => {
    mockHelpersBulk([
      { status: 403, error: { type: 'security_exception', reason: 'unauthorized' } },
      { status: 400, error: { type: 'mapper_parsing_exception', reason: 'bad field' } },
    ]);
    const onDropped = jest.fn();
    await ingestEntities({
      esClient,
      esqlResponse: makeEsqlResponse(2),
      targetIndex: TARGET_INDEX,
      logger,
      refresh: false,
      onDropped,
    });
    expect(onDropped).toHaveBeenCalledTimes(2);
  });

  it('does not call onDropped when nothing is dropped', async () => {
    mockHelpersBulk();
    const onDropped = jest.fn();
    await ingestEntities({
      esClient,
      esqlResponse: makeEsqlResponse(2),
      targetIndex: TARGET_INDEX,
      logger,
      refresh: false,
      onDropped,
    });
    expect(onDropped).not.toHaveBeenCalled();
  });

  it('groups drops by error type, collapsing repeats but keeping distinct types separate', async () => {
    mockHelpersBulk([
      { status: 403, error: { type: 'security_exception', reason: 'unauthorized' } },
      { status: 403, error: { type: 'security_exception', reason: 'unauthorized' } },
      { status: 400, error: { type: 'mapper_parsing_exception', reason: 'bad field' } },
    ]);
    await ingestEntities({
      esClient,
      esqlResponse: makeEsqlResponse(3),
      targetIndex: TARGET_INDEX,
      logger,
      refresh: false,
    });
    expect(logger.error).toHaveBeenCalledTimes(1);
    const [message] = logger.error.mock.calls[0];
    expect(message).toContain('security_exception (2, status 403): unauthorized');
    expect(message).toContain('mapper_parsing_exception (1, status 400): bad field');
  });

  it('does nothing (no bulk call, no log) when the ESQL response has no rows', async () => {
    mockHelpersBulk();
    await ingestEntities({
      esClient,
      esqlResponse: makeEsqlResponse(0),
      targetIndex: TARGET_INDEX,
      logger,
      refresh: false,
    });
    expect(esClient.helpers.bulk).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  describe('timestamp-only updates', () => {
    const T = '2026-01-01T10:00:00.000Z';

    const driveBulk = (
      answer: (operation: Record<string, any>) => {
        result?: string;
        status?: number;
        type?: string;
      }
    ) => {
      const operations: Array<[Record<string, any>, Record<string, any>]> = [];
      esClient.helpers.bulk = jest.fn().mockImplementation(async (opts: any) => {
        for await (const document of opts.datasource) {
          const operation = opts.onDocument(document);
          operations.push(operation);
          const { result, status, type } = answer(operation[0]);
          if (type) {
            opts.onDrop({
              status: status ?? 500,
              error: { type, reason: 'failed' },
              document,
              operation: operation[0],
              retried: false,
            });
          } else {
            opts.onSuccess({ result: { update: { result } }, document });
          }
        }
      }) as unknown as typeof esClient.helpers.bulk;
      return operations;
    };

    const ingest = (
      timestampUpdates: Array<{ id: string; timestamp: string; lastSeen: string }>,
      rows = 1
    ) =>
      ingestEntities({
        esClient,
        esqlResponse: makeEsqlResponse(rows),
        esIdField: 'entity.id',
        targetIndex: TARGET_INDEX,
        logger,
        refresh: false,
        timestampUpdates,
      });

    it('sends the timestamp updates in the same bulk as the rows, as partial updates that never create a document', async () => {
      const operations = driveBulk((operation) =>
        operation.update._id === 'entity-0' ? { result: 'created' } : { result: 'updated' }
      );

      const outcome = await ingest([{ id: 'updated-entity', timestamp: T, lastSeen: T }]);

      expect(operations).toHaveLength(2);
      const [rowOperation, updateOperation] = operations;
      expect(rowOperation[1]).toMatchObject({ doc_as_upsert: true });
      expect(updateOperation[0].update).toMatchObject({
        _id: 'updated-entity',
        retry_on_conflict: 3,
      });
      expect(updateOperation[1]).toEqual({
        doc: { '@timestamp': T, entity: { lifecycle: { last_seen: T } } },
      });
      expect(outcome).toMatchObject({
        created: 1,
        updated: 0,
        timestampUpdated: 1,
        timestampUpdateMissing: 0,
      });
    });

    it('sends timestamp updates even when no row needs a full write', async () => {
      const operations = driveBulk(() => ({ result: 'updated' }));

      const outcome = await ingest([{ id: 'updated-entity', timestamp: T, lastSeen: T }], 0);

      expect(operations).toHaveLength(1);
      expect(outcome).toMatchObject({ timestampUpdated: 1 });
    });

    it('counts a timestamp update for a deleted entity without dropping, logging or recreating it', async () => {
      driveBulk((operation) =>
        operation.update._id === 'gone'
          ? { type: 'document_missing_exception', status: 404 }
          : { result: 'updated' }
      );
      const onDropped = jest.fn();

      const outcome = await ingestEntities({
        esClient,
        esqlResponse: makeEsqlResponse(0),
        esIdField: 'entity.id',
        targetIndex: TARGET_INDEX,
        logger,
        refresh: false,
        onDropped,
        timestampUpdates: [
          { id: 'gone', timestamp: T, lastSeen: T },
          { id: 'here', timestamp: T, lastSeen: T },
        ],
      });

      expect(outcome).toMatchObject({ timestampUpdated: 1, timestampUpdateMissing: 1 });
      expect(onDropped).not.toHaveBeenCalled();
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('drops a timestamp update that fails for another reason, like any other document', async () => {
      driveBulk(() => ({ type: 'version_conflict_engine_exception', status: 409 }));
      const onDropped = jest.fn();

      const outcome = await ingestEntities({
        esClient,
        esqlResponse: makeEsqlResponse(0),
        esIdField: 'entity.id',
        targetIndex: TARGET_INDEX,
        logger,
        refresh: false,
        onDropped,
        timestampUpdates: [{ id: 'a', timestamp: T, lastSeen: T }],
      });

      expect(outcome).toMatchObject({ timestampUpdated: 0, timestampUpdateMissing: 0 });
      expect(onDropped).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledTimes(1);
    });
  });
});
