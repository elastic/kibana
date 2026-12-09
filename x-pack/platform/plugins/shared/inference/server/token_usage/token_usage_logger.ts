/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import type { ChatCompletionTokenCount } from '@kbn/inference-common';
import type { TokenUsageContext, TokenUsageDocument } from './types';
import { mapTokenCountToDocument } from './types';

export const DATA_STREAM_NAME = '.kibana-inference-token-usage';
const INDEX_TEMPLATE_NAME = '.kibana-inference-token-usage-template';

const INDEX_TEMPLATE = {
  index_patterns: [DATA_STREAM_NAME],
  data_stream: {
    hidden: true,
  },
  priority: 500,
  template: {
    settings: {
      auto_expand_replicas: '0-1',
      hidden: true,
    },
    mappings: {
      properties: {
        '@timestamp': { type: 'date' as const },
        token_usage: {
          properties: {
            prompt_tokens: { type: 'long' as const },
            completion_tokens: { type: 'long' as const },
            thinking_tokens: { type: 'long' as const },
            total_tokens: { type: 'long' as const },
            cached_tokens: { type: 'long' as const },
            cache_write_tokens: { type: 'long' as const },
          },
        },
        model: {
          properties: {
            model_id: { type: 'keyword' as const },
            model_creator: { type: 'keyword' as const },
            model_name: { type: 'keyword' as const },
            provider: { type: 'keyword' as const },
          },
        },
        inference: {
          properties: {
            connector_id: { type: 'keyword' as const },
            space_id: { type: 'keyword' as const },
            feature_id: { type: 'keyword' as const },
            parent_feature_id: { type: 'keyword' as const },
          },
        },
      },
    },
  },
};

export class TokenUsageLogger {
  private esClient?: ElasticsearchClient;
  private logger: Logger;
  private dataStreamReady = false;
  private readonly onDocumentWritten?: (document: TokenUsageDocument) => void;

  constructor(
    logger: Logger,
    { onDocumentWritten }: { onDocumentWritten?: (document: TokenUsageDocument) => void } = {}
  ) {
    this.logger = logger.get('token_usage');
    this.onDocumentWritten = onDocumentWritten;
  }

  setEsClient(esClient: ElasticsearchClient) {
    this.esClient = esClient;
  }

  async log({
    tokens,
    model,
    context,
  }: {
    tokens: ChatCompletionTokenCount;
    model?: string;
    context: TokenUsageContext;
  }): Promise<void> {
    if (!this.esClient) {
      this.logger.warn('Elasticsearch client not initialized, skipping token usage logging');
      return;
    }

    this.logger.debug(
      () => `Logging token usage for connector ${context.connectorId}: ${tokens.total} total tokens`
    );

    try {
      await this.ensureDataStream();
      const document = mapTokenCountToDocument({ tokens, model, context });
      await this.writeDocument(document);
      this.onDocumentWritten?.(document);
      this.logger.debug(
        () => `Successfully logged token usage for connector ${context.connectorId}`
      );
    } catch (error) {
      this.logger.error(`Failed to log token usage: ${error.message}`);
    }
  }

  /**
   * Applies the current template and mappings to an existing data stream, so mapping changes reach
   * it at startup instead of with the first write. Does nothing when the data stream does not exist
   * yet: it is created from the current template on the first write.
   */
  async updateExistingDataStream(): Promise<void> {
    if (!this.esClient) {
      return;
    }

    const dataStreamExists = await this.esClient.indices.exists({ index: DATA_STREAM_NAME });
    if (!dataStreamExists) {
      return;
    }

    await this.putIndexTemplate();
    await this.putDataStreamMappings();
  }

  private async putIndexTemplate(): Promise<void> {
    // Always put the template so that existing installations pick up mapping changes
    await this.esClient!.indices.putIndexTemplate({
      name: INDEX_TEMPLATE_NAME,
      ...INDEX_TEMPLATE,
    });
    this.logger.debug(`Updated index template ${INDEX_TEMPLATE_NAME}`);
  }

  private async putDataStreamMappings(): Promise<void> {
    // Adds new fields to the existing backing indices, the template only applies to new ones.
    // A failed update must not block logging, the template still applies after rollover.
    await this.esClient!.indices.putMapping({
      index: DATA_STREAM_NAME,
      ...INDEX_TEMPLATE.template.mappings,
    }).then(
      () => this.logger.debug(`Updated mappings of data stream ${DATA_STREAM_NAME}`),
      (error) =>
        this.logger.warn(
          `Failed to update mappings of data stream ${DATA_STREAM_NAME}: ${error.message}`
        )
    );
  }

  private async ensureDataStream(): Promise<void> {
    if (this.dataStreamReady) {
      return;
    }

    try {
      await this.putIndexTemplate();

      const dataStreamExists = await this.esClient!.indices.exists({
        index: DATA_STREAM_NAME,
      });

      if (!dataStreamExists) {
        await this.esClient!.indices.createDataStream({
          name: DATA_STREAM_NAME,
        });
        this.logger.info(`Created data stream ${DATA_STREAM_NAME}`);
      } else {
        await this.putDataStreamMappings();
      }

      this.dataStreamReady = true;
    } catch (error) {
      if (error?.meta?.body?.error?.type === 'resource_already_exists_exception') {
        this.dataStreamReady = true;
        return;
      }
      throw error;
    }
  }

  private async writeDocument(doc: TokenUsageDocument): Promise<void> {
    try {
      await this.esClient!.index({
        index: DATA_STREAM_NAME,
        document: doc,
        op_type: 'create',
      });
    } catch (error) {
      if (
        error?.meta?.statusCode === 404 ||
        error?.meta?.body?.error?.type === 'index_not_found_exception'
      ) {
        this.dataStreamReady = false;
      }
      throw error;
    }
  }
}
