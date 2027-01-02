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
import type {
  AssistantResponse,
  ChatEvent,
  ExecutionStatus,
  InteractivityConfig,
  ExecutionAbortReason,
  SerializedExecutionError,
  UserIdAndName,
} from '@kbn/agent-builder-common';
import type { AgentExecutionParams } from '@kbn/agent-builder-server/execution';

export const agentExecutionIndexName = chatSystemIndex('agent-executions');

const storageSettings = {
  name: agentExecutionIndexName,
  schema: {
    properties: {
      execution_id: types.keyword({}),
      '@timestamp': types.date({}),
      last_heartbeat: types.date({}),
      status: types.keyword({}),
      agent_id: types.keyword({}),
      execution_mode: types.keyword({}),
      interactivity: types.object({
        dynamic: false,
        properties: {
          enabled: types.boolean({}),
          auto_approved_apis: types.object({
            dynamic: false,
            properties: {
              target: types.keyword({}),
              api: types.keyword({}),
            },
          }),
        },
      }),
      parent_execution_id: types.keyword({}),
      root_execution_id: types.keyword({}),
      space_id: types.keyword({}),
      owner: types.object({
        dynamic: false,
        properties: {
          id: types.keyword({}),
          username: types.keyword({}),
          type: types.keyword({}),
        },
      }),
      run_as: types.object({
        dynamic: false,
        properties: {
          type: types.keyword({}),
          service_account_id: types.keyword({}),
        },
      }),
      agent_params: types.object({ dynamic: false, properties: {} }),
      error: types.object({
        dynamic: false,
        properties: {
          code: types.keyword({}),
          message: types.text({}),
        },
      }),
      abort_reason: types.object({
        dynamic: false,
        properties: {
          source: types.keyword({}),
        },
      }),
      // Deprecated: previous versions stored events directly on the execution document.
      // These fields are retained for backward compatibility only.
      // New executions store events in the `.chat-agent-execution-event-batches` index.
      event_count: types.long({}),
      events: types.object({ dynamic: false, properties: {} }),
      batch_count: types.long({}),
      response: types.object({ dynamic: false, properties: {} }),
      metadata: types.flattened(),
    },
  },
} satisfies IndexStorageSettings;

export interface AgentExecutionProperties {
  execution_id: string;
  '@timestamp': string;
  last_heartbeat?: string;
  status: ExecutionStatus;
  agent_id: string;
  execution_mode?: string;
  interactivity?: InteractivityConfig;
  parent_execution_id?: string;
  root_execution_id?: string;
  space_id: string;
  owner?: UserIdAndName;
  run_as?: { type: 'service_account'; service_account_id: string };
  agent_params: AgentExecutionParams;
  error?: SerializedExecutionError;
  abort_reason?: ExecutionAbortReason;
  /** @deprecated Counts inline events on legacy executions. New executions count batches in `batch_count`. */
  event_count?: number;
  /** @deprecated Inline events from legacy executions. New executions store events in separate batch documents. */
  events?: ChatEvent[];
  /** Number of event batches written. Its presence marks an execution stored in batches. */
  batch_count?: number;
  /** The response of the completed round. */
  response?: AssistantResponse;
  metadata?: Record<string, string>;
}

export type AgentExecutionStorageSettings = typeof storageSettings;

export type AgentExecutionStorage = StorageIndexAdapter<
  AgentExecutionStorageSettings,
  AgentExecutionProperties
>;

export const createStorage = ({
  logger,
  esClient,
}: {
  logger: Logger;
  esClient: ElasticsearchClient;
}): AgentExecutionStorage => {
  return new StorageIndexAdapter<AgentExecutionStorageSettings, AgentExecutionProperties>(
    esClient,
    logger,
    storageSettings
  );
};
