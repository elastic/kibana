/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';

import { sharedBulk } from './shared_bulk';

describe('sharedBulk', () => {
  const INDEX = '.workflows-executions';

  const createSetup = () => ({
    esClient: elasticsearchServiceMock.createElasticsearchClient(),
    logger: loggerMock.create(),
  });

  it('returns empty items without calling ES for an empty request', async () => {
    const { esClient, logger } = createSetup();

    const result = await sharedBulk({
      esClient,
      request: { items: [] },
      logger,
      fallbackIndexes: [],
    });

    expect(result.items).toHaveLength(0);
    expect(result.errors).toBe(false);
    expect(esClient.bulk).not.toHaveBeenCalled();
  });

  it('response items length and order match the request (1:1 alignment)', async () => {
    const { esClient, logger } = createSetup();
    esClient.bulk.mockResolvedValue({
      errors: false,
      items: [
        { create: { _id: 'a', _index: INDEX, result: 'created', _seq_no: 0, _primary_term: 1 } },
        { create: { _id: 'b', _index: INDEX, result: 'created', _seq_no: 1, _primary_term: 1 } },
        { create: { _id: 'c', _index: INDEX, result: 'created', _seq_no: 2, _primary_term: 1 } },
      ],
    } as never);

    const result = await sharedBulk<{ id: string }>({
      esClient,
      request: {
        items: [
          { operation: 'create', document: { id: 'a' }, index: INDEX },
          { operation: 'create', document: { id: 'b' }, index: INDEX },
          { operation: 'create', document: { id: 'c' }, index: INDEX },
        ],
      },
      logger,
      fallbackIndexes: [],
    });

    expect(result.items).toHaveLength(3);
    expect(result.items.map((i) => i.id)).toEqual(['a', 'b', 'c']);
  });

  it('surfaces per-item errors in the response without throwing', async () => {
    const { esClient, logger } = createSetup();
    esClient.bulk.mockResolvedValue({
      errors: true,
      items: [
        { create: { _id: 'a', _index: INDEX, result: 'created' } },
        {
          create: {
            _id: 'b',
            _index: INDEX,
            error: { type: 'version_conflict_engine_exception', reason: 'document already exists' },
          },
        },
      ],
    } as never);

    const result = await sharedBulk<{ id: string }>({
      esClient,
      request: {
        items: [
          { operation: 'create', document: { id: 'a' }, index: INDEX },
          { operation: 'create', document: { id: 'b' }, index: INDEX },
        ],
      },
      logger,
      fallbackIndexes: [],
    });

    expect(result.errors).toBe(true);
    expect(result.items).toHaveLength(2);
    expect(result.items[0].error).toBeUndefined();
    expect(result.items[1].error?.type).toBe('version_conflict_engine_exception');
  });

  it('forwards wait_for on every ES bulk including OCC retries', async () => {
    const { esClient, logger } = createSetup();

    esClient.mget
      .mockResolvedValueOnce({
        docs: [
          {
            _id: 'a',
            _index: INDEX,
            found: true,
            _source: { id: 'a', status: 'queued' },
            _seq_no: 0,
            _primary_term: 1,
          },
        ],
      } as never)
      .mockResolvedValueOnce({
        docs: [
          {
            _id: 'a',
            _index: INDEX,
            found: true,
            _source: { id: 'a', status: 'queued' },
            _seq_no: 1,
            _primary_term: 1,
          },
        ],
      } as never);

    esClient.bulk
      .mockResolvedValueOnce({
        errors: true,
        items: [
          {
            update: {
              _id: 'a',
              _index: INDEX,
              error: { type: 'version_conflict_engine_exception', reason: 'version conflict' },
            },
          },
        ],
      } as never)
      .mockResolvedValueOnce({
        errors: false,
        items: [
          {
            update: {
              _id: 'a',
              _index: INDEX,
              result: 'updated',
              _seq_no: 2,
              _primary_term: 1,
            },
          },
        ],
      } as never);

    const result = await sharedBulk<{ id: string; status: string }>({
      esClient,
      request: {
        refresh: 'wait_for',
        items: [
          {
            operation: 'update',
            documentId: 'a',
            sourceFields: ['status'],
            retryOnConflict: 1,
            updater: (current) => (current.status === 'queued' ? { status: 'pending' } : 'noop'),
          },
        ],
      },
      logger,
      fallbackIndexes: [INDEX],
    });

    expect(result.errors).toBe(false);
    expect(result.items[0].result).toBe('updated');
    expect(esClient.bulk).toHaveBeenCalledTimes(2);
    expect(esClient.bulk.mock.calls[0][0].refresh).toBe('wait_for');
    expect(esClient.bulk.mock.calls[1][0].refresh).toBe('wait_for');
    expect(esClient.indices.refresh).not.toHaveBeenCalled();
  });

  it('forwards wait_for on a successful first write', async () => {
    const { esClient, logger } = createSetup();

    esClient.mget.mockResolvedValue({
      docs: [
        {
          _id: 'a',
          _index: INDEX,
          found: true,
          _source: { id: 'a', status: 'queued' },
          _seq_no: 0,
          _primary_term: 1,
        },
      ],
    } as never);

    esClient.bulk.mockResolvedValue({
      errors: false,
      items: [
        {
          update: {
            _id: 'a',
            _index: INDEX,
            result: 'updated',
            _seq_no: 1,
            _primary_term: 1,
          },
        },
      ],
    } as never);

    const result = await sharedBulk<{ id: string; status: string }>({
      esClient,
      request: {
        refresh: 'wait_for',
        items: [
          {
            operation: 'update',
            documentId: 'a',
            sourceFields: ['status'],
            retryOnConflict: 3,
            updater: (current) => (current.status === 'queued' ? { status: 'pending' } : 'noop'),
          },
        ],
      },
      logger,
      fallbackIndexes: [INDEX],
    });

    expect(result.items[0].result).toBe('updated');
    expect(esClient.mget).toHaveBeenCalledWith({
      docs: [
        {
          _id: 'a',
          _index: INDEX,
          _source: { includes: ['status', 'deleted'] },
        },
      ],
    });
    expect(esClient.bulk).toHaveBeenCalledTimes(1);
    expect(esClient.bulk.mock.calls[0][0].refresh).toBe('wait_for');
    expect(esClient.indices.refresh).not.toHaveBeenCalled();
  });

  it('defers refresh: true to one indices.refresh after OCC retries', async () => {
    const { esClient, logger } = createSetup();

    esClient.mget.mockResolvedValue({
      docs: [
        {
          _id: 'a',
          _index: INDEX,
          found: true,
          _source: { id: 'a', status: 'queued' },
          _seq_no: 0,
          _primary_term: 1,
        },
      ],
    } as never);

    esClient.bulk.mockResolvedValue({
      errors: false,
      items: [
        {
          update: {
            _id: 'a',
            _index: INDEX,
            result: 'updated',
            _seq_no: 1,
            _primary_term: 1,
          },
        },
      ],
    } as never);

    const result = await sharedBulk<{ id: string; status: string }>({
      esClient,
      request: {
        refresh: true,
        items: [
          {
            operation: 'update',
            documentId: 'a',
            sourceFields: ['status'],
            retryOnConflict: 3,
            updater: (current) => (current.status === 'queued' ? { status: 'pending' } : 'noop'),
          },
        ],
      },
      logger,
      fallbackIndexes: [INDEX],
    });

    expect(result.items[0].result).toBe('updated');
    expect(esClient.bulk).toHaveBeenCalledTimes(1);
    expect(esClient.bulk.mock.calls[0][0].refresh).toBeUndefined();
    expect(esClient.indices.refresh).toHaveBeenCalledWith({ index: [INDEX] });
  });

  it('sends retry_on_conflict once and does not requeue a plain upsert conflict', async () => {
    const { esClient, logger } = createSetup();
    esClient.bulk.mockResolvedValue({
      errors: true,
      items: [
        {
          update: {
            _id: 'a',
            _index: INDEX,
            error: { type: 'version_conflict_engine_exception', reason: 'version conflict' },
          },
        },
      ],
    } as never);

    const result = await sharedBulk<{ id: string; status: string }>({
      esClient,
      request: {
        items: [
          {
            operation: 'upsert',
            document: { id: 'a', status: 'completed' },
            index: INDEX,
            retryOnConflict: 3,
          },
        ],
      },
      logger,
      fallbackIndexes: [INDEX],
    });

    expect(esClient.bulk).toHaveBeenCalledTimes(1);
    expect(esClient.mget).not.toHaveBeenCalled();
    expect(esClient.bulk.mock.calls[0][0].operations).toEqual([
      { update: { _id: 'a', _index: INDEX, retry_on_conflict: 3 } },
      { doc: { id: 'a', status: 'completed' }, doc_as_upsert: true },
    ]);
    expect(result.errors).toBe(true);
    expect(result.items[0].error?.type).toBe('version_conflict_engine_exception');
  });

  it('stamps id from _id when updater source projection omits it', async () => {
    const { esClient, logger } = createSetup();
    const updater = jest.fn((current: { id: string; status: string }) =>
      current.status === 'queued' ? { status: 'pending' } : 'noop'
    );

    esClient.mget.mockResolvedValue({
      docs: [
        {
          _id: 'a',
          _index: INDEX,
          found: true,
          _source: { status: 'queued' },
          _seq_no: 0,
          _primary_term: 1,
        },
      ],
    } as never);
    esClient.bulk.mockResolvedValue({
      errors: false,
      items: [
        {
          update: {
            _id: 'a',
            _index: INDEX,
            result: 'updated',
            _seq_no: 1,
            _primary_term: 1,
          },
        },
      ],
    } as never);

    await sharedBulk<{ id: string; status: string }>({
      esClient,
      request: {
        items: [
          {
            operation: 'update',
            documentId: 'a',
            sourceFields: ['id', 'status'],
            updater,
          },
        ],
      },
      logger,
      fallbackIndexes: [INDEX],
    });

    expect(updater).toHaveBeenCalledWith({ id: 'a', status: 'queued' });
  });

  it('uses a real-time mget version after the updater search fallback', async () => {
    const { esClient, logger } = createSetup();
    const olderIndex = '.ds-.workflows-executions-000001';
    const updater = jest.fn((current: { id: string; status: string }) =>
      current.status === 'queued' ? { status: 'pending' } : 'noop'
    );

    esClient.mget
      .mockResolvedValueOnce({
        docs: [{ _id: 'a', _index: INDEX, found: false }],
      } as never)
      .mockResolvedValueOnce({
        docs: [
          {
            _id: 'a',
            _index: olderIndex,
            found: true,
            _source: { status: 'queued' },
            _seq_no: 7,
            _primary_term: 2,
          },
        ],
      } as never);
    esClient.search.mockResolvedValue({
      hits: {
        hits: [
          {
            _id: 'a',
            _index: olderIndex,
            _source: { status: 'queued' },
            _seq_no: 1,
            _primary_term: 1,
          },
        ],
      },
    } as never);
    esClient.bulk.mockResolvedValue({
      errors: false,
      items: [
        {
          update: {
            _id: 'a',
            _index: olderIndex,
            result: 'updated',
            _seq_no: 8,
            _primary_term: 2,
          },
        },
      ],
    } as never);

    const result = await sharedBulk<{ id: string; status: string }>({
      esClient,
      request: {
        items: [
          {
            operation: 'update',
            documentId: 'a',
            sourceFields: ['status'],
            updater,
          },
        ],
      },
      logger,
      fallbackIndexes: [INDEX],
      searchFallbackIndexes: [INDEX, olderIndex],
    });

    expect(result.errors).toBe(false);
    expect(updater).toHaveBeenCalledWith({ id: 'a', status: 'queued' });
    expect(esClient.mget).toHaveBeenNthCalledWith(2, {
      docs: [
        {
          _index: olderIndex,
          _id: 'a',
          _source: { includes: ['status', 'deleted'] },
        },
      ],
    });
    expect(esClient.bulk.mock.calls[0][0].operations).toEqual([
      { update: { _id: 'a', _index: olderIndex, if_seq_no: 7, if_primary_term: 2 } },
      { doc: { id: 'a', status: 'pending' } },
    ]);
  });

  it('throws when a response item has no _id', async () => {
    const { esClient, logger } = createSetup();
    esClient.bulk.mockResolvedValue({
      errors: false,
      items: [{ create: { _index: INDEX, result: 'created' } }],
    } as never);

    await expect(
      sharedBulk<{ id: string }>({
        esClient,
        request: { items: [{ operation: 'create', document: { id: 'a' }, index: INDEX }] },
        logger,
        fallbackIndexes: [],
      })
    ).rejects.toThrow('Unexpected bulk response item without _id');
  });

  describe('legacy error: text mapping fallback', () => {
    const legacyTextError = {
      type: 'document_parsing_exception',
      reason:
        "[1:87] failed to parse field [error] of type [text] in document with id 'exec-1'. Preview of field's value: '{type=ConnectorExecutionError, message=boom}'",
      caused_by: {
        type: 'illegal_argument_exception',
        reason: 'Expected text at 1:37 but found START_OBJECT',
      },
    };

    it('retries once with stringified error when a legacy error: text mapping rejects an object error', async () => {
      const { esClient, logger } = createSetup();
      const structuredError = { type: 'ConnectorExecutionError', message: 'boom' };
      const inputDoc = { id: 'exec-1', status: 'failed', error: structuredError };

      esClient.bulk
        .mockResolvedValueOnce({
          errors: true,
          items: [{ update: { _id: 'exec-1', _index: INDEX, error: legacyTextError } }],
        } as never)
        .mockResolvedValueOnce({
          errors: false,
          items: [
            {
              update: {
                _id: 'exec-1',
                _index: INDEX,
                result: 'updated',
                _seq_no: 2,
                _primary_term: 1,
              },
            },
          ],
        } as never);

      const result = await sharedBulk<{ id: string; status: string; error?: unknown }>({
        esClient,
        request: {
          items: [{ operation: 'update', document: inputDoc, index: INDEX }],
        },
        logger,
        fallbackIndexes: [INDEX],
      });

      expect(result.errors).toBe(false);
      expect(result.items).toHaveLength(1);
      expect(result.items[0].result).toBe('updated');
      expect(esClient.bulk).toHaveBeenCalledTimes(2);
      expect(esClient.bulk.mock.calls[1][0].operations).toEqual([
        { update: { _id: 'exec-1', _index: INDEX } },
        { doc: { id: 'exec-1', status: 'failed', error: JSON.stringify(structuredError) } },
      ]);
      // Must not mutate the caller's document object.
      expect(inputDoc.error).toEqual(structuredError);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Legacy text mapping for [error]')
      );
    });

    it('retries only affected items in a mixed batch while preserving result order', async () => {
      const { esClient, logger } = createSetup();
      const structuredError = { type: 'TaskRecoveryError', message: 'interrupted' };

      esClient.bulk
        .mockResolvedValueOnce({
          errors: true,
          items: [
            { update: { _id: 'ok-1', _index: INDEX, result: 'updated' } },
            { update: { _id: 'legacy-1', _index: INDEX, error: legacyTextError } },
          ],
        } as never)
        .mockResolvedValueOnce({
          errors: false,
          items: [{ update: { _id: 'legacy-1', _index: INDEX, result: 'updated' } }],
        } as never);

      const result = await sharedBulk<{ id: string; status: string; error?: unknown }>({
        esClient,
        request: {
          items: [
            { operation: 'upsert', document: { id: 'ok-1', status: 'completed' }, index: INDEX },
            {
              operation: 'upsert',
              document: { id: 'legacy-1', status: 'failed', error: structuredError },
              index: INDEX,
            },
          ],
        },
        logger,
        fallbackIndexes: [INDEX],
      });

      expect(result.errors).toBe(false);
      expect(result.items.map((item) => [item.id, item.result])).toEqual([
        ['ok-1', 'updated'],
        ['legacy-1', 'updated'],
      ]);
      expect(esClient.bulk).toHaveBeenCalledTimes(2);
      expect(esClient.bulk.mock.calls[1][0].operations).toEqual([
        { update: { _id: 'legacy-1', _index: INDEX } },
        {
          doc: { id: 'legacy-1', status: 'failed', error: JSON.stringify(structuredError) },
          doc_as_upsert: true,
        },
      ]);
    });

    it('does not retry document_parsing_exception for unrelated fields', async () => {
      const { esClient, logger } = createSetup();
      const otherParseError = {
        type: 'document_parsing_exception',
        reason:
          "[1:20] failed to parse field [startedAt] of type [date] in document with id 'exec-1'",
      };

      esClient.bulk.mockResolvedValueOnce({
        errors: true,
        items: [{ update: { _id: 'exec-1', _index: INDEX, error: otherParseError } }],
      } as never);

      const result = await sharedBulk<{ id: string; error?: unknown }>({
        esClient,
        request: {
          items: [
            {
              operation: 'update',
              document: { id: 'exec-1', error: { type: 'Error', message: 'boom' } },
              index: INDEX,
            },
          ],
        },
        logger,
        fallbackIndexes: [INDEX],
      });

      expect(result.errors).toBe(true);
      expect(esClient.bulk).toHaveBeenCalledTimes(1);
      expect(result.items[0].error).toEqual(otherParseError);
    });

    it('retries at most once when the stringified retry also fails', async () => {
      const { esClient, logger } = createSetup();

      esClient.bulk
        .mockResolvedValueOnce({
          errors: true,
          items: [{ update: { _id: 'exec-1', _index: INDEX, error: legacyTextError } }],
        } as never)
        .mockResolvedValueOnce({
          errors: true,
          items: [{ update: { _id: 'exec-1', _index: INDEX, error: legacyTextError } }],
        } as never);

      const result = await sharedBulk<{ id: string; error?: unknown }>({
        esClient,
        request: {
          items: [
            {
              operation: 'update',
              document: { id: 'exec-1', error: { type: 'Error', message: 'boom' } },
              index: INDEX,
            },
          ],
        },
        logger,
        fallbackIndexes: [INDEX],
      });

      expect(result.errors).toBe(true);
      expect(esClient.bulk).toHaveBeenCalledTimes(2);
      expect(result.items[0].error).toEqual(legacyTextError);
    });

    it('does not retry when error is already a string', async () => {
      const { esClient, logger } = createSetup();

      esClient.bulk.mockResolvedValueOnce({
        errors: true,
        items: [{ update: { _id: 'exec-1', _index: INDEX, error: legacyTextError } }],
      } as never);

      const result = await sharedBulk<{ id: string; error?: unknown }>({
        esClient,
        request: {
          items: [
            {
              operation: 'update',
              document: { id: 'exec-1', error: 'already string' },
              index: INDEX,
            },
          ],
        },
        logger,
        fallbackIndexes: [INDEX],
      });

      expect(result.errors).toBe(true);
      expect(esClient.bulk).toHaveBeenCalledTimes(1);
    });

    it('also retries legacy keyword mapping failures and Error instances without losing message', async () => {
      const { esClient, logger } = createSetup();
      const legacyKeywordError = {
        type: 'mapper_parsing_exception',
        reason: "failed to parse field [error] of type [keyword] in document with id 'exec-kw'",
      };
      const errInstance = new Error('boom from Error instance');

      esClient.bulk
        .mockResolvedValueOnce({
          errors: true,
          items: [{ update: { _id: 'exec-kw', _index: INDEX, error: legacyKeywordError } }],
        } as never)
        .mockResolvedValueOnce({
          errors: false,
          items: [{ update: { _id: 'exec-kw', _index: INDEX, result: 'updated' } }],
        } as never);

      const result = await sharedBulk<{ id: string; error?: unknown }>({
        esClient,
        request: {
          items: [
            { operation: 'update', document: { id: 'exec-kw', error: errInstance }, index: INDEX },
          ],
        },
        logger,
        fallbackIndexes: [INDEX],
      });

      expect(result.errors).toBe(false);
      expect(esClient.bulk.mock.calls[1][0].operations).toEqual([
        { update: { _id: 'exec-kw', _index: INDEX } },
        {
          doc: {
            id: 'exec-kw',
            error: JSON.stringify({ type: 'Error', message: 'boom from Error instance' }),
          },
        },
      ]);
    });

    it('normalizes legacy string errors for updater sources and preserves stringifyError across OCC retries', async () => {
      const { esClient, logger } = createSetup();
      const existingError = { type: 'StepError', message: 'previous' };
      const nextError = { type: 'TaskRecoveryError', message: 'recovered' };
      const observedErrors: unknown[] = [];

      esClient.mget
        .mockResolvedValueOnce({
          docs: [
            {
              _id: 'exec-occ',
              _index: INDEX,
              found: true,
              _seq_no: 1,
              _primary_term: 1,
              _source: { id: 'exec-occ', status: 'running', error: JSON.stringify(existingError) },
            },
          ],
        } as never)
        .mockResolvedValueOnce({
          docs: [
            {
              _id: 'exec-occ',
              _index: INDEX,
              found: true,
              _seq_no: 1,
              _primary_term: 1,
              _source: { id: 'exec-occ', status: 'running', error: JSON.stringify(existingError) },
            },
          ],
        } as never)
        .mockResolvedValueOnce({
          docs: [
            {
              _id: 'exec-occ',
              _index: INDEX,
              found: true,
              _seq_no: 2,
              _primary_term: 1,
              _source: { id: 'exec-occ', status: 'running', error: JSON.stringify(existingError) },
            },
          ],
        } as never);

      esClient.bulk
        .mockResolvedValueOnce({
          errors: true,
          items: [{ update: { _id: 'exec-occ', _index: INDEX, error: legacyTextError } }],
        } as never)
        .mockResolvedValueOnce({
          errors: true,
          items: [
            {
              update: {
                _id: 'exec-occ',
                _index: INDEX,
                error: { type: 'version_conflict_engine_exception', reason: 'conflict' },
              },
            },
          ],
        } as never)
        .mockResolvedValueOnce({
          errors: false,
          items: [
            {
              update: {
                _id: 'exec-occ',
                _index: INDEX,
                result: 'updated',
                _seq_no: 3,
                _primary_term: 1,
              },
            },
          ],
        } as never);

      const result = await sharedBulk<{ id: string; status: string; error?: unknown }>({
        esClient,
        request: {
          items: [
            {
              operation: 'update',
              documentId: 'exec-occ',
              sourceFields: ['status', 'error'],
              retryOnConflict: 1,
              updater: (source) => {
                observedErrors.push(source.error);
                return { status: 'failed', error: nextError };
              },
            },
          ],
        },
        logger,
        fallbackIndexes: [INDEX],
      });

      expect(result.errors).toBe(false);
      expect(observedErrors).toEqual([existingError, existingError, existingError]);
      expect(esClient.bulk).toHaveBeenCalledTimes(3);
      // Both retry rounds (legacy fallback + subsequent OCC retry) must keep error stringified.
      expect(esClient.bulk.mock.calls[1][0].operations?.[1]).toEqual({
        doc: { id: 'exec-occ', status: 'failed', error: JSON.stringify(nextError) },
      });
      expect(esClient.bulk.mock.calls[2][0].operations?.[1]).toEqual({
        doc: { id: 'exec-occ', status: 'failed', error: JSON.stringify(nextError) },
      });
    });
  });
});
