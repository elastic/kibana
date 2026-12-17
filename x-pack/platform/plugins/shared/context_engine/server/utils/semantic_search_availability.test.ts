/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { MappingProperty } from '@elastic/elasticsearch/lib/api/types';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { isSemanticSearchAvailable } from './semantic_search_availability';

const FIELD = 'content.semantic_text';

const responseError = (statusCode: number) =>
  new errors.ResponseError(
    elasticsearchClientMock.createApiResponse({
      statusCode,
      body: { error: { type: 'error', reason: 'failed' } },
    })
  );

describe('isSemanticSearchAvailable', () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const params = { esClient, index: 'memory', field: FIELD };

  const givenFieldMappings = (byIndex: Record<string, MappingProperty>): void => {
    esClient.indices.getFieldMapping.mockResolvedValue(
      Object.fromEntries(
        Object.entries(byIndex).map(([index, property]) => [
          index,
          { mappings: { [FIELD]: { full_name: FIELD, mapping: { semantic_text: property } } } },
        ])
      )
    );
  };

  beforeEach(() => {
    jest.resetAllMocks();
    esClient.inference.get.mockResolvedValue({ endpoints: [] });
  });

  it('is available when the mapped inference endpoint exists', async () => {
    givenFieldMappings({ 'memory-1': { type: 'semantic_text', inference_id: '.jina' } });

    await expect(isSemanticSearchAvailable(params)).resolves.toBe(true);

    expect(esClient.indices.getFieldMapping).toHaveBeenCalledWith({
      index: 'memory',
      fields: FIELD,
      ignore_unavailable: true,
      allow_no_indices: true,
    });
    expect(esClient.inference.get).toHaveBeenCalledWith({ inference_id: '.jina' });
  });

  it('is unavailable when the inference endpoint is missing', async () => {
    givenFieldMappings({ 'memory-1': { type: 'semantic_text', inference_id: '.jina' } });
    esClient.inference.get.mockRejectedValue(responseError(404));

    await expect(isSemanticSearchAvailable(params)).resolves.toBe(false);
  });

  it('checks the search inference endpoint when one is mapped', async () => {
    givenFieldMappings({
      'memory-1': { type: 'semantic_text', inference_id: '.jina', search_inference_id: '.search' },
    });

    await isSemanticSearchAvailable(params);

    expect(esClient.inference.get).toHaveBeenCalledTimes(1);
    expect(esClient.inference.get).toHaveBeenCalledWith({ inference_id: '.search' });
  });

  it('checks each distinct inference endpoint across backing indices once', async () => {
    givenFieldMappings({
      'memory-1': { type: 'semantic_text', inference_id: '.jina' },
      'memory-2': { type: 'semantic_text', inference_id: '.jina' },
      'memory-3': { type: 'semantic_text', inference_id: '.elser' },
    });
    esClient.inference.get.mockImplementation(async (request) => {
      if (request?.inference_id === '.elser') {
        throw responseError(404);
      }
      return { endpoints: [] };
    });

    await expect(isSemanticSearchAvailable(params)).resolves.toBe(false);
    expect(esClient.inference.get).toHaveBeenCalledTimes(2);
  });

  it('is available without an inference lookup when no semantic field is mapped', async () => {
    esClient.indices.getFieldMapping.mockResolvedValue({});

    await expect(isSemanticSearchAvailable(params)).resolves.toBe(true);
    expect(esClient.inference.get).not.toHaveBeenCalled();
  });

  it('rethrows any other inference error', async () => {
    givenFieldMappings({ 'memory-1': { type: 'semantic_text', inference_id: '.jina' } });
    const failure = responseError(503);
    esClient.inference.get.mockRejectedValue(failure);

    await expect(isSemanticSearchAvailable(params)).rejects.toBe(failure);
  });
});
