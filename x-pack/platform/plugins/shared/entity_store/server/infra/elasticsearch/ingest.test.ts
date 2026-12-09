/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock, type MockedLogger } from '@kbn/logging-mocks';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import type { ESQLSearchResponse } from '@kbn/es-types';
import {
  DEFAULT_INGEST_CONCURRENCY,
  DEFAULT_INGEST_FLUSH_BYTES,
  ingestEntities,
} from './ingest';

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

    expect(outcome).toEqual({ created: 2, updated: 1, noop: 1 });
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

    expect(outcome).toEqual({ created: 0, updated: 0, noop: 0 });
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
  describe('bulk chunking', () => {
    const run = (extra: { concurrency?: number; flushBytes?: number } = {}) =>
      ingestEntities({
        esClient,
        esqlResponse: makeEsqlResponse(3),
        targetIndex: TARGET_INDEX,
        logger,
        refresh: false,
        ...extra,
      });

    it('keeps the production behaviour when no options are given: one chunk at a time, 5 MB chunks', async () => {
      const bulk = mockHelpersBulk();

      await run();

      expect(bulk).toHaveBeenCalledWith(
        expect.objectContaining({ concurrency: 1, flushBytes: 5 * 1024 * 1024 }),
        expect.anything()
      );
      expect(DEFAULT_INGEST_CONCURRENCY).toBe(1);
      expect(DEFAULT_INGEST_FLUSH_BYTES).toBe(5 * 1024 * 1024);
    });

    it('lets the caller raise the concurrency and shrink the chunks', async () => {
      const bulk = mockHelpersBulk();

      await run({ concurrency: 4, flushBytes: 1024 * 1024 });

      expect(bulk).toHaveBeenCalledWith(
        expect.objectContaining({ concurrency: 4, flushBytes: 1024 * 1024 }),
        expect.anything()
      );
    });

    it.each([0, -1, 1.5, NaN])(
      'rejects concurrency %p before sending anything',
      async (concurrency) => {
        const bulk = mockHelpersBulk();

        await expect(run({ concurrency })).rejects.toThrow('concurrency');
        expect(bulk).not.toHaveBeenCalled();
      }
    );

    it.each([0, -5, NaN])('rejects flushBytes %p before sending anything', async (flushBytes) => {
      const bulk = mockHelpersBulk();

      await expect(run({ flushBytes })).rejects.toThrow('flushBytes');
      expect(bulk).not.toHaveBeenCalled();
    });
  });
});
