/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger, ElasticsearchClient } from '@kbn/core/server';
import type { IndexStorageSettings } from '@kbn/storage-adapter';
import { StorageIndexAdapter, types } from '@kbn/storage-adapter';
import { chatSystemIndex } from '@kbn/agent-builder-server';
import type { ChatEvent } from '@kbn/agent-builder-common';

export const agentExecutionEventBatchIndexName = chatSystemIndex('agent-execution-event-batches');

const storageSettings = {
  name: agentExecutionEventBatchIndexName,
  schema: {
    properties: {
      execution_id: types.keyword({}),
      sequence: types.long({}),
      '@timestamp': types.date({}),
      events: types.nested({
        dynamic: false,
        properties: {
          type: types.keyword({}),
        },
      }),
    },
  },
} satisfies IndexStorageSettings;

/** One flush of an execution's events: written once, never updated. */
export interface AgentExecutionEventBatchProperties {
  execution_id: string;
  sequence: number;
  '@timestamp': string;
  events: ChatEvent[];
}

export type AgentExecutionEventBatchStorageSettings = typeof storageSettings;

export type AgentExecutionEventBatchStorage = StorageIndexAdapter<
  AgentExecutionEventBatchStorageSettings,
  AgentExecutionEventBatchProperties
>;

/** Builds the document id of a batch, so that readers can fetch batches by id, in order. */
export const agentExecutionEventBatchId = (executionId: string, sequence: number): string =>
  `${executionId}:${sequence}`;

export const createBatchStorage = ({
  logger,
  esClient,
}: {
  logger: Logger;
  esClient: ElasticsearchClient;
}): AgentExecutionEventBatchStorage => {
  return new StorageIndexAdapter<
    AgentExecutionEventBatchStorageSettings,
    AgentExecutionEventBatchProperties
  >(esClient, logger, storageSettings);
};
