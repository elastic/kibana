/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import {
  deleteRuleSearchDocumentsNotIn,
  ensureRuleSearchIndex,
  RULE_SEARCH_INDEX,
  ruleSearchDocumentId,
} from './rule_search_index';

describe('ensureRuleSearchIndex', () => {
  const client = elasticsearchServiceMock.createElasticsearchClient();

  beforeEach(() => {
    jest.clearAllMocks();
    client.indices.exists.mockResolvedValue(false);
  });

  it('leaves an existing index unchanged', async () => {
    client.indices.exists.mockResolvedValue(true);

    await expect(ensureRuleSearchIndex(client)).resolves.toBe(false);
    expect(client.indices.create).not.toHaveBeenCalled();
  });

  it('creates a hidden index with the fixed embedding model', async () => {
    await expect(ensureRuleSearchIndex(client)).resolves.toBe(true);
    const [request] = client.indices.create.mock.calls[0];
    expect(request).toMatchObject({ index: RULE_SEARCH_INDEX, settings: { hidden: true } });
    expect(request).toHaveProperty('mappings.properties.text.fields.semantic', {
      type: 'semantic_text',
      inference_id: '.jina-embeddings-v5-text-small',
    });
  });

  it('reuses the index when another space creates it first', async () => {
    client.indices.create.mockRejectedValueOnce({
      meta: { body: { error: { type: 'resource_already_exists_exception' } } },
    });

    await expect(ensureRuleSearchIndex(client)).resolves.toBe(false);
  });

  it('propagates other creation errors', async () => {
    const error = new Error('Model unavailable');
    client.indices.create.mockRejectedValueOnce(error);

    await expect(ensureRuleSearchIndex(client)).rejects.toBe(error);
  });
});

it('keeps separate documents for the same rule UUID in two spaces', () => {
  expect(ruleSearchDocumentId('space-a', 'uuid')).not.toBe(ruleSearchDocumentId('space-b', 'uuid'));
});

it('limits cleanup to installed rules in the requested space even before the first sync', async () => {
  const client = elasticsearchServiceMock.createElasticsearchClient();
  client.deleteByQuery.mockResolvedValue({});

  await expect(deleteRuleSearchDocumentsNotIn(client, 'space-a', [])).resolves.toBe(0);
  expect(client.deleteByQuery.mock.calls[0][0]).toMatchObject({
    index: RULE_SEARCH_INDEX,
    ignore_unavailable: true,
    query: {
      bool: {
        filter: [{ term: { type: 'rule' } }, { term: { space_id: 'space-a' } }],
      },
    },
  });
});
