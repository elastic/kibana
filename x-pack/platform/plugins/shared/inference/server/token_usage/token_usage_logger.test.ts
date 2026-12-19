/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock, type MockedLogger } from '@kbn/logging-mocks';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { TokenUsageLogger } from './token_usage_logger';

describe('TokenUsageLogger', () => {
  let logger: MockedLogger;
  let esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;
  let tokenUsageLogger: TokenUsageLogger;

  beforeEach(() => {
    logger = loggerMock.create();
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    tokenUsageLogger = new TokenUsageLogger(logger);
    tokenUsageLogger.setEsClient(esClient);
  });

  const defaultTokens = {
    prompt: 100,
    completion: 50,
    total: 150,
  };

  const defaultContext = {
    connectorId: 'my-connector',
    spaceId: 'my-space',
    featureId: 'observability_ai_assistant',
    parentFeatureId: 'observability',
    modelId: 'gpt-4',
    modelCreator: 'OpenAI',
    provider: 'Elastic',
  };

  describe('log', () => {
    it('should create the index template and data stream if they do not exist, then index the document', async () => {
      esClient.indices.putIndexTemplate.mockResolvedValue({} as any);
      esClient.indices.exists.mockResolvedValue(false);
      esClient.indices.createDataStream.mockResolvedValue({} as any);
      esClient.index.mockResolvedValue({} as any);

      await tokenUsageLogger.log({
        tokens: defaultTokens,
        model: 'gpt-4-turbo',
        context: defaultContext,
      });

      expect(esClient.indices.putIndexTemplate).toHaveBeenCalledWith(
        expect.objectContaining({
          name: '.kibana-inference-token-usage-template',
          index_patterns: ['.kibana-inference-token-usage'],
          data_stream: { hidden: true },
          template: expect.objectContaining({
            mappings: expect.objectContaining({
              properties: expect.objectContaining({
                '@timestamp': { type: 'date' },
                token_usage: expect.any(Object),
                model: expect.any(Object),
                inference: expect.any(Object),
              }),
            }),
          }),
        })
      );
      expect(esClient.indices.createDataStream).toHaveBeenCalledWith({
        name: '.kibana-inference-token-usage',
      });
      expect(esClient.indices.putMapping).not.toHaveBeenCalled();

      expect(esClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          index: '.kibana-inference-token-usage',
          op_type: 'create',
          document: expect.objectContaining({
            '@timestamp': expect.any(String),
            token_usage: {
              prompt_tokens: 100,
              completion_tokens: 50,
              total_tokens: 150,
            },
            model: {
              model_id: 'gpt-4-turbo',
              model_creator: 'OpenAI',
              provider: 'Elastic',
            },
            inference: {
              connector_id: 'my-connector',
              space_id: 'my-space',
              feature_id: 'observability_ai_assistant',
              parent_feature_id: 'observability',
            },
          }),
        })
      );
    });

    it('should write the bound endpoint feature next to the feature id, and map it as a keyword', async () => {
      esClient.indices.exists.mockResolvedValue(true);
      esClient.index.mockResolvedValue({} as any);

      await tokenUsageLogger.log({
        tokens: defaultTokens,
        context: {
          ...defaultContext,
          featureId: 'alertzero_rule_creation',
          parentFeatureId: 'alertzero_parent',
          endpointFeatureId: 'alertzero_frontier',
        },
      });

      expect(esClient.indices.putIndexTemplate).toHaveBeenCalledWith(
        expect.objectContaining({
          template: expect.objectContaining({
            mappings: expect.objectContaining({
              properties: expect.objectContaining({
                inference: {
                  properties: expect.objectContaining({
                    endpoint_feature_id: { type: 'keyword' },
                  }),
                },
              }),
            }),
          }),
        })
      );
      expect(esClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            inference: {
              connector_id: 'my-connector',
              space_id: 'my-space',
              feature_id: 'alertzero_rule_creation',
              parent_feature_id: 'alertzero_parent',
              endpoint_feature_id: 'alertzero_frontier',
            },
          }),
        })
      );
    });

    it('should update the index template and data stream mappings if the data stream already exists', async () => {
      esClient.indices.exists.mockResolvedValue(true);
      esClient.index.mockResolvedValue({} as any);

      await tokenUsageLogger.log({
        tokens: defaultTokens,
        context: defaultContext,
      });

      expect(esClient.indices.putIndexTemplate).toHaveBeenCalledWith(
        expect.objectContaining({ name: '.kibana-inference-token-usage-template' })
      );
      expect(esClient.indices.putMapping).toHaveBeenCalledWith(
        expect.objectContaining({
          index: '.kibana-inference-token-usage',
          properties: expect.objectContaining({
            inference: expect.any(Object),
          }),
        })
      );
      expect(esClient.indices.createDataStream).not.toHaveBeenCalled();
      expect(esClient.index).toHaveBeenCalled();
    });

    it('should still index the document if updating the data stream mappings fails', async () => {
      esClient.indices.exists.mockResolvedValue(true);
      esClient.indices.putMapping.mockRejectedValue(new Error('mapping conflict'));
      esClient.index.mockResolvedValue({} as any);

      await tokenUsageLogger.log({ tokens: defaultTokens, context: defaultContext });

      expect(logger.get('token_usage').warn).toHaveBeenCalledWith(
        'Failed to update mappings of data stream .kibana-inference-token-usage: mapping conflict'
      );
      expect(esClient.index).toHaveBeenCalled();
    });

    it('should not check data stream existence again after it has been confirmed', async () => {
      esClient.indices.exists.mockResolvedValue(true);
      esClient.index.mockResolvedValue({} as any);

      await tokenUsageLogger.log({ tokens: defaultTokens, context: defaultContext });
      await tokenUsageLogger.log({ tokens: defaultTokens, context: defaultContext });

      expect(esClient.indices.putIndexTemplate).toHaveBeenCalledTimes(1);
      expect(esClient.index).toHaveBeenCalledTimes(2);
    });

    it('should handle resource_already_exists_exception gracefully', async () => {
      esClient.indices.putIndexTemplate.mockResolvedValue({} as any);
      esClient.indices.exists.mockResolvedValue(false);
      esClient.indices.createDataStream.mockRejectedValue({
        meta: { body: { error: { type: 'resource_already_exists_exception' } } },
      });
      esClient.index.mockResolvedValue({} as any);

      await tokenUsageLogger.log({ tokens: defaultTokens, context: defaultContext });

      expect(esClient.index).toHaveBeenCalled();
    });

    it('should use context modelId when model param is not provided', async () => {
      esClient.indices.exists.mockResolvedValue(true);
      esClient.index.mockResolvedValue({} as any);

      await tokenUsageLogger.log({
        tokens: defaultTokens,
        context: defaultContext,
      });

      expect(esClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            model: expect.objectContaining({
              model_id: 'gpt-4',
            }),
          }),
        })
      );
    });

    it('should store model_name from context', async () => {
      esClient.indices.exists.mockResolvedValue(true);
      esClient.index.mockResolvedValue({} as any);

      await tokenUsageLogger.log({
        tokens: defaultTokens,
        context: { ...defaultContext, modelName: 'GPT-4 Turbo' },
      });

      expect(esClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            model: expect.objectContaining({
              model_name: 'GPT-4 Turbo',
            }),
          }),
        })
      );
    });

    it('should prefer the model param over context modelId', async () => {
      esClient.indices.exists.mockResolvedValue(true);
      esClient.index.mockResolvedValue({} as any);

      await tokenUsageLogger.log({
        tokens: defaultTokens,
        model: 'gpt-4-turbo',
        context: defaultContext,
      });

      expect(esClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            model: expect.objectContaining({
              model_id: 'gpt-4-turbo',
            }),
          }),
        })
      );
    });

    it('should include optional token fields when present', async () => {
      esClient.indices.exists.mockResolvedValue(true);
      esClient.index.mockResolvedValue({} as any);

      await tokenUsageLogger.log({
        tokens: {
          prompt: 100,
          completion: 50,
          thinking: 20,
          total: 170,
          cached: 30,
          cacheWrite: 15,
        },
        context: defaultContext,
      });

      expect(esClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            token_usage: {
              prompt_tokens: 100,
              completion_tokens: 50,
              thinking_tokens: 20,
              total_tokens: 170,
              cached_tokens: 30,
              cache_write_tokens: 15,
            },
          }),
        })
      );
    });

    it('should warn and skip logging when ES client is not initialized', async () => {
      const uninitializedLogger = new TokenUsageLogger(logger);

      await uninitializedLogger.log({
        tokens: defaultTokens,
        context: defaultContext,
      });

      expect(logger.get('token_usage').warn).toHaveBeenCalledWith(
        'Elasticsearch client not initialized, skipping token usage logging'
      );
    });

    it('should reset dataStreamReady when index is not found, allowing re-creation on next call', async () => {
      esClient.indices.exists.mockResolvedValue(true);
      esClient.index.mockRejectedValueOnce({ meta: { statusCode: 404 } });
      esClient.index.mockResolvedValueOnce({} as any);

      // First call: index exists check passes, but write fails with 404
      await tokenUsageLogger.log({ tokens: defaultTokens, context: defaultContext });

      // Second call: should re-check index existence and succeed
      await tokenUsageLogger.log({ tokens: defaultTokens, context: defaultContext });

      expect(esClient.indices.putIndexTemplate).toHaveBeenCalledTimes(2);
      expect(esClient.index).toHaveBeenCalledTimes(2);
    });

    it('should log an error and not throw when indexing fails', async () => {
      esClient.indices.exists.mockResolvedValue(true);
      esClient.index.mockRejectedValue(new Error('index write failed'));

      await expect(
        tokenUsageLogger.log({ tokens: defaultTokens, context: defaultContext })
      ).resolves.toBeUndefined();

      expect(logger.get('token_usage').error).toHaveBeenCalledWith(
        'Failed to log token usage: index write failed'
      );
    });
  });

  describe('updateExistingDataStream', () => {
    it('should put the index template and data stream mappings if the data stream exists', async () => {
      esClient.indices.exists.mockResolvedValue(true);

      await tokenUsageLogger.updateExistingDataStream();

      expect(esClient.indices.putIndexTemplate).toHaveBeenCalledWith(
        expect.objectContaining({ name: '.kibana-inference-token-usage-template' })
      );
      expect(esClient.indices.putMapping).toHaveBeenCalledWith(
        expect.objectContaining({ index: '.kibana-inference-token-usage' })
      );
      expect(esClient.indices.createDataStream).not.toHaveBeenCalled();
    });

    it('should not create anything if the data stream does not exist', async () => {
      esClient.indices.exists.mockResolvedValue(false);

      await tokenUsageLogger.updateExistingDataStream();

      expect(esClient.indices.putIndexTemplate).not.toHaveBeenCalled();
      expect(esClient.indices.putMapping).not.toHaveBeenCalled();
      expect(esClient.indices.createDataStream).not.toHaveBeenCalled();
    });

    it('should warn and not throw if updating the mappings fails', async () => {
      esClient.indices.exists.mockResolvedValue(true);
      esClient.indices.putMapping.mockRejectedValue(new Error('mapping conflict'));

      await expect(tokenUsageLogger.updateExistingDataStream()).resolves.toBeUndefined();

      expect(logger.get('token_usage').warn).toHaveBeenCalledWith(
        'Failed to update mappings of data stream .kibana-inference-token-usage: mapping conflict'
      );
    });

    it('should do nothing if the ES client is not initialized', async () => {
      const uninitializedLogger = new TokenUsageLogger(logger);

      await expect(uninitializedLogger.updateExistingDataStream()).resolves.toBeUndefined();
    });

    it('should leave the lazy setup in place for the first write', async () => {
      esClient.indices.exists.mockResolvedValue(true);
      esClient.index.mockResolvedValue({} as any);

      await tokenUsageLogger.updateExistingDataStream();
      await tokenUsageLogger.log({ tokens: defaultTokens, context: defaultContext });

      expect(esClient.indices.putIndexTemplate).toHaveBeenCalledTimes(2);
      expect(esClient.index).toHaveBeenCalledTimes(1);
    });
  });
});
