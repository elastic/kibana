/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import {
  makeCase,
  makeObservablePreviewResponse,
  stubExistingCaseMirrors,
} from '../__test_helpers__';
import { runReconciliation } from '../reconciliation/runner';
import { sendByteBoundedBulk } from './byte_bounded_bulk';
import { CasesAnalyticsV2Writer } from '.';

const success = { took: 1, errors: false, items: [] };
const ndjsonBytes = <T>(lines: readonly T[]) =>
  Buffer.byteLength(lines.map((line) => `${JSON.stringify(line)}\n`).join(''));

const entry = (id: string, value: string) => ({
  header: { index: { _index: 'cases', _id: id } },
  document: { value },
});
const lines = ({ header, document }: ReturnType<typeof entry>) => [header, document];

describe('sendByteBoundedBulk', () => {
  it.each([0, -1])('enforces the exact UTF-8 NDJSON boundary (offset %i byte)', async (offset) => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.bulk.mockResponse(success);
    const entries = ['α', 'β', 'γ'].map((id) => entry(id, '🙂"\n'));
    const targetBytes = ndjsonBytes(entries.slice(0, 2).flatMap(lines)) + offset;
    const onResponse = jest.fn();

    await sendByteBoundedBulk({
      esClient,
      entries,
      targetBytes,
      onResponse,
      onDocumentTooLarge: jest.fn(),
    });

    const groups = offset === 0 ? [entries.slice(0, 2), entries.slice(2)] : entries.map((e) => [e]);
    expect(esClient.bulk.mock.calls.map(([request]) => request?.operations)).toEqual(
      groups.map((group) => group.flatMap(lines))
    );
    expect(onResponse.mock.calls).toEqual(
      groups.map((group) => [group.map(({ header }) => header.index._id), success])
    );
  });

  it('submits a document larger than the batching target alone, without truncating it', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.bulk.mockResponse(success);
    const entries = [entry('a', 'fits'), entry('b', '🙂'.repeat(128)), entry('c', 'fits')];
    const onDocumentTooLarge = jest.fn();

    await sendByteBoundedBulk({
      esClient,
      entries,
      targetBytes: 128,
      onResponse: jest.fn(),
      onDocumentTooLarge,
    });

    expect(esClient.bulk.mock.calls.map(([request]) => request?.operations)).toEqual(
      entries.map(lines)
    );
    expect(onDocumentTooLarge).not.toHaveBeenCalled();
  });

  it('propagates transport failures other than 413 without splitting or skipping documents', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    const error = Object.assign(new Error('unavailable'), { statusCode: 503 });
    esClient.bulk.mockRejectedValue(error);
    const onDocumentTooLarge = jest.fn();

    await expect(
      sendByteBoundedBulk({
        esClient,
        entries: [entry('a', 'one'), entry('b', 'two')],
        onResponse: jest.fn(),
        onDocumentTooLarge,
      })
    ).rejects.toBe(error);
    expect(esClient.bulk).toHaveBeenCalledTimes(1);
    expect(onDocumentTooLarge).not.toHaveBeenCalled();
  });
});

describe('case bulk write progress', () => {
  const setup = () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    const savedObjectsClient = savedObjectsClientMock.create();
    stubExistingCaseMirrors(esClient, savedObjectsClient);
    const logger = loggerMock.create();
    logger.get.mockReturnValue(logger);
    const writer = new CasesAnalyticsV2Writer({
      esClient,
      savedObjectsClient,
      logger,
      maxRetries: 1,
      retryInitialDelayMs: 1,
    });
    return { esClient, savedObjectsClient, logger, writer };
  };

  it('advances reconciliation past an oversized standalone import and writes its neighbors', async () => {
    const { esClient, savedObjectsClient, logger, writer } = setup();
    const ids = ['before', 'oversized', 'after'];
    const secretValue = 'private imported value'.repeat(256);
    savedObjectsClient.search.mockResolvedValue(
      makeObservablePreviewResponse([{ oversized: [secretValue] }])
    );
    const pageClient = savedObjectsClientMock.create();
    pageClient.search.mockResolvedValue({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      hits: {
        hits: ids.map((id) => {
          const { type, attributes, namespaces, references } = makeCase(id);
          return {
            _index: 'source',
            _id: `${type}:${id}`,
            _seq_no: 1,
            _primary_term: 1,
            _source: { type, cases: attributes, namespaces, references },
          };
        }),
      },
    });
    const accepted = jest.fn();
    esClient.bulk.mockResponseImplementation((request) => {
      const operations = request?.operations ?? [];
      if (ndjsonBytes(operations) > 4096) {
        throw Object.assign(new Error('payload too large'), { meta: { statusCode: 413 } });
      }
      accepted(operations);
      return { body: success };
    });

    const lastRunAt = '2026-01-01T00:00:00.000Z';
    const { newLastRunAt, processed } = await runReconciliation({
      savedObjectsClient: pageClient,
      writer,
      logger,
      lastRunAt,
    });

    expect(newLastRunAt > lastRunAt).toBe(true);
    expect(processed).toBe(ids.length);
    expect(accepted.mock.calls.flat(2)).toEqual([
      expect.objectContaining({ index: expect.objectContaining({ _id: 'before' }) }),
      expect.objectContaining({ case: expect.objectContaining({ id: 'before' }) }),
      expect.objectContaining({ index: expect.objectContaining({ _id: 'after' }) }),
      expect.objectContaining({ case: expect.objectContaining({ id: 'after' }) }),
    ]);
    expect(esClient.bulk).toHaveBeenCalledWith({
      operations: [
        expect.objectContaining({ index: expect.objectContaining({ _id: 'oversized' }) }),
        expect.objectContaining({
          case: expect.objectContaining({ observables: { domain: [secretValue] } }),
        }),
      ],
    });
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringMatching(/item skipped \[id=oversized, bytes=\d+, status=413, retryable=false\]/)
    );
    expect(logger.warn.mock.calls[0][0]).not.toContain('private imported value');
  });

  it('keeps the cursor pinned on retryable item failures even if later split requests succeed', async () => {
    const { esClient, savedObjectsClient, logger, writer } = setup();
    savedObjectsClient.search.mockResolvedValue(makeObservablePreviewResponse());
    for (let attempt = 0; attempt < 2; attempt++) {
      esClient.bulk
        .mockRejectedValueOnce(Object.assign(new Error('payload too large'), { statusCode: 413 }))
        .mockResponseOnce({
          took: 1,
          errors: true,
          items: [
            {
              index: {
                _index: 'cases',
                status: 429,
                error: { type: 'es_rejected_execution_exception', reason: 'queue full' },
              },
            },
          ],
        })
        .mockResponseOnce(success);
    }

    await expect(writer.bulkUpsertCasesAwait([makeCase('busy'), makeCase('ok')])).rejects.toThrow(
      '1/2 retryable item failure'
    );
    expect(esClient.bulk).toHaveBeenCalledTimes(6);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringMatching(/item failed \[id=busy, status=429, retryable=true\]/)
    );
  });
});
