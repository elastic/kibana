/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { createIntentExamplesIndex, INTENT_EXAMPLES_INDEX } from './examples_index';
import { INTENT_SEEDS } from './seeds';

const setup = ({ count, inferenceId = '.jina' }: { count: number; inferenceId?: string }) => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  esClient.indices.exists.mockResolvedValue(true);
  esClient.indices.getMapping.mockResolvedValue({
    [INTENT_EXAMPLES_INDEX]: {
      mappings: { properties: { text: { type: 'semantic_text', inference_id: inferenceId } } },
    },
  });
  esClient.count.mockResolvedValue({ count, _shards: { total: 1, successful: 1, failed: 0 } });
  esClient.bulk.mockResolvedValue({ errors: false, items: [], took: 1 });
  return esClient;
};

describe('createIntentExamplesIndex', () => {
  const logger = loggingSystemMock.createLogger();

  it('seeds once and skips the embeddings when the current seeds are all there', async () => {
    const seeded = setup({ count: 0 });
    const index = createIntentExamplesIndex({
      getEsClient: () => seeded,
      inferenceId: '.jina',
      logger,
    });
    await expect(index.ensure()).resolves.toBe(true);
    await index.ensure();
    expect(seeded.bulk).toHaveBeenCalledTimes(1);

    const complete = setup({ count: INTENT_SEEDS.length });
    await createIntentExamplesIndex({
      getEsClient: () => complete,
      inferenceId: '.jina',
      logger,
    }).ensure();
    expect(complete.bulk).not.toHaveBeenCalled();
  });

  it('recreates the index when the embedding endpoint changes', async () => {
    const esClient = setup({ count: INTENT_SEEDS.length, inferenceId: '.elser' });
    await createIntentExamplesIndex({
      getEsClient: () => esClient,
      inferenceId: '.jina',
      logger,
    }).ensure();

    expect(esClient.indices.delete).toHaveBeenCalledWith(
      expect.objectContaining({ index: INTENT_EXAMPLES_INDEX })
    );
    expect(esClient.indices.create).toHaveBeenCalled();
  });

  it('reports a failure and waits a few minutes before trying again', async () => {
    let now = 0;
    const esClient = setup({ count: 0 });
    esClient.bulk.mockResolvedValue({
      errors: true,
      took: 1,
      items: [
        {
          index: {
            _index: INTENT_EXAMPLES_INDEX,
            status: 400,
            error: { type: 'x', reason: 'no endpoint' },
          },
        },
      ],
    });
    const index = createIntentExamplesIndex({
      getEsClient: () => esClient,
      inferenceId: '.jina',
      logger,
      now: () => now,
    });

    await expect(index.ensure()).resolves.toBe(false);
    await expect(index.ensure()).resolves.toBe(false);
    expect(esClient.bulk).toHaveBeenCalledTimes(1);

    now += 5 * 60_000;
    esClient.bulk.mockResolvedValue({ errors: false, items: [], took: 1 });
    await expect(index.ensure()).resolves.toBe(true);
  });
});
