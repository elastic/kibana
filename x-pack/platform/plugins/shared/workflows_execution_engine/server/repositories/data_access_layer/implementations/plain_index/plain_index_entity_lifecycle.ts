/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MappingTypeMapping } from '@elastic/elasticsearch/lib/api/types';
import type { CoreSetup, CoreStart, ElasticsearchClient, Logger } from '@kbn/core/server';
import {
  createOrUpdateIndex,
  isRetryableIndexInitializationError,
  isUnknownResourceError,
} from './helpers';
import { PlainIndexDataClient } from './plain_index_data_client';
import { createRetryingEsClient } from '../../../../lib/create_retrying_es_client';
import type { DataClient, EntityLifecycle } from '../../types';

const UNKNOWN_RESOURCE_TIMEOUT_MS = 20 * 60 * 1000;

export interface PlainIndexEntityLifecycleDeps {
  logger: Logger;
  indexName: string;
  mappings: MappingTypeMapping;
  /** Included in reads only. Writes stay on `indexName`. */
  additionalIndexesToQuery?: string[];
  /** Step documents derive inputId and outputId from their id. Workflow documents do not. */
  stampExecutionIoIds?: boolean;
}

/** Lifecycle for one plain-index execution entity. Index creation runs at start; setup has nothing to register. */
export class PlainIndexEntityLifecycle<TDoc extends { id: string }> implements EntityLifecycle<
  DataClient<TDoc>
> {
  private esClient: ElasticsearchClient | undefined;
  private stopped = false;

  constructor(private readonly deps: PlainIndexEntityLifecycleDeps) {}

  initSetup(_coreSetup: CoreSetup): Promise<void> {
    return Promise.resolve();
  }

  async initStart(coreStart: CoreStart): Promise<void> {
    const esClient = createRetryingEsClient(
      coreStart.elasticsearch.client.asInternalUser,
      this.deps.logger
    );
    this.esClient = await this.init(esClient, this.deps.logger);
  }

  async stop(): Promise<void> {
    this.stopped = true;
  }

  createClient(): DataClient<TDoc> {
    if (!this.esClient) {
      throw new Error(
        'PlainIndexEntityLifecycle.initStart() must complete before creating clients'
      );
    }

    return new PlainIndexDataClient<TDoc>({
      esClient: this.esClient,
      logger: this.deps.logger,
      indexName: this.deps.indexName,
      additionalIndexesToQuery: this.deps.additionalIndexesToQuery,
      stampExecutionIoIds: this.deps.stampExecutionIoIds,
    });
  }

  private async init(esClient: ElasticsearchClient, logger: Logger): Promise<ElasticsearchClient> {
    let attempt = 0;
    let unknownResourceSince: number | undefined;

    while (!this.stopped) {
      try {
        await createOrUpdateIndex({
          esClient,
          indexName: this.deps.indexName,
          mappings: this.deps.mappings,
          logger,
        });
        return esClient;
      } catch (error) {
        if (!isRetryableIndexInitializationError(error)) {
          throw error;
        }
        unknownResourceSince = isUnknownResourceError(error)
          ? (unknownResourceSince ?? Date.now())
          : undefined;
        if (
          unknownResourceSince !== undefined &&
          Date.now() - unknownResourceSince >= UNKNOWN_RESOURCE_TIMEOUT_MS
        ) {
          logger.error('Failed to initialize workflow execution indices', { error });
          throw error;
        }
        attempt++;
        const ms = Math.min(1000 * Math.pow(2, attempt), 30_000);
        logger.warn(`Transient error during index init, retrying in ${ms}ms`, { error });
        await new Promise((resolve) => setTimeout(resolve, ms));
      }
    }
    throw new Error('Index initialization aborted: plugin stopped');
  }
}
