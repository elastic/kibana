/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { ElasticsearchClientMock } from '@kbn/core/server/mocks';
import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { MockedLogger } from '@kbn/logging-mocks';
import { deleteSliIndices } from './delete_sli_indices';

const indices = Array.from({ length: 120 }, (_, i) => `.slo-observability.sli-v3.6.index-${i}`);

describe('deleteSliIndices', () => {
  let esClient: ElasticsearchClientMock;
  let logger: MockedLogger;
  let abortController: AbortController;

  const run = (names: readonly string[] = indices) =>
    deleteSliIndices({ esClient, logger, signal: abortController.signal, indices: names });

  beforeEach(() => {
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    logger = loggingSystemMock.createLogger();
    abortController = new AbortController();
  });

  it('deletes the indices in chunks of 50', async () => {
    await run();

    expect(esClient.indices.delete).toHaveBeenCalledTimes(3);
    expect(esClient.indices.delete).toHaveBeenNthCalledWith(
      1,
      { index: indices.slice(0, 50), ignore_unavailable: true },
      { signal: abortController.signal }
    );
    expect(esClient.indices.delete).toHaveBeenNthCalledWith(
      3,
      { index: indices.slice(100), ignore_unavailable: true },
      { signal: abortController.signal }
    );
    expect(logger.info).toHaveBeenCalledWith(
      `Deleted SLI indices: [${indices.slice(100).join(', ')}]`
    );
  });

  it('stops at the abort signal', async () => {
    esClient.indices.delete.mockImplementationOnce(async () => {
      abortController.abort();
      return { acknowledged: true };
    });

    await expect(run()).rejects.toThrow();

    expect(esClient.indices.delete).toHaveBeenCalledTimes(1);
  });

  it('warns about the indices of an aborted delete request', async () => {
    const abortError = new errors.RequestAbortedError('Request aborted');
    esClient.indices.delete.mockRejectedValueOnce(abortError);

    await expect(run([indices[0]])).rejects.toBe(abortError);

    expect(logger.warn).toHaveBeenCalledWith(
      `Aborted while deleting SLI indices [${indices[0]}]: these indices may be deleted`
    );
  });

  it('rethrows other errors without a warning', async () => {
    esClient.indices.delete.mockRejectedValueOnce(new Error('forbidden'));

    await expect(run([indices[0]])).rejects.toThrow('forbidden');

    expect(logger.warn).not.toHaveBeenCalled();
  });
});
