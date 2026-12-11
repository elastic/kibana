/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import type { Logger, ElasticsearchClient } from '@kbn/core/server';
import type {
  AssistantResponse,
  ChatEvent,
  ExecutionAbortReason,
  SerializedExecutionError,
  UserIdAndName,
} from '@kbn/agent-builder-common';
import { AgentExecutionMode, ExecutionStatus } from '@kbn/agent-builder-common';
import type { AgentExecution, FindExecutionsOptions } from '@kbn/agent-builder-server/execution';
import type { AgentExecutionProperties, AgentExecutionStorage } from './agent_execution_storage';
import { agentExecutionIndexName, createStorage } from './agent_execution_storage';
import type {
  AgentExecutionBatchProperties,
  AgentExecutionBatchStorage,
} from './agent_execution_batch_storage';
import {
  agentExecutionBatchId,
  agentExecutionBatchIndexName,
  createBatchStorage,
} from './agent_execution_batch_storage';

const UPDATE_RETRY_ON_CONFLICT = 3;

type CreateExecutionParams = Pick<
  AgentExecution,
  | 'executionId'
  | 'agentId'
  | 'spaceId'
  | 'agentParams'
  | 'metadata'
  | 'executionMode'
  | 'interactivity'
  | 'parentExecutionId'
  | 'owner'
  | 'runAs'
>;

/** What a status update records alongside the status. */
export interface UpdateExecutionStatusOptions {
  /** The error that ended the execution (`failed`, or the abort error for `aborted`). */
  error?: SerializedExecutionError;
  /** Where the abort came from; only meaningful with `aborted`. */
  abortReason?: ExecutionAbortReason;
  /** The response of the completed round. Only recorded when the status write is accepted. */
  response?: AssistantResponse;
  /** The number of event batches created so far. Recorded whatever the status, never lowered. */
  batchCount?: number;
}

/** One flush of an execution's events. Its content never changes once a write was attempted. */
export interface EventBatch {
  /** Position of the batch within the execution, starting at 0. */
  sequence: number;
  timestamp: string;
  events: ChatEvent[];
}

/** Lightweight snapshot returned by {@link AgentExecutionClient.peek}, without the events. */
export interface ExecutionPeek {
  status: ExecutionStatus;
  error?: SerializedExecutionError;
  /** Where the abort came from; only set once an abort was requested. */
  abortReason?: ExecutionAbortReason;
  eventCount: number;
  lastHeartbeat?: string;
  conversationId?: string;
  agentId?: string;
  spaceId?: string;
  owner?: UserIdAndName;
  runAs?: AgentExecution['runAs'];
}

interface EsErrorLike {
  meta?: { statusCode?: number; body?: { error?: { type?: string } } };
}

const asEsError = (error: unknown): EsErrorLike =>
  error && typeof error === 'object' ? (error as EsErrorLike) : {};

/** A create-only write refused because the document is already there. */
const isDocumentAlreadyExistsError = (error: unknown): boolean => {
  const { meta } = asEsError(error);
  return meta?.statusCode === 409 && meta.body?.error?.type === 'version_conflict_engine_exception';
};

const isNotFoundError = (error: unknown): boolean => asEsError(error).meta?.statusCode === 404;

const runAsFromEs = (
  runAs: NonNullable<AgentExecutionProperties['run_as']>
): NonNullable<AgentExecution['runAs']> => ({
  type: runAs.type,
  serviceAccountId: runAs.service_account_id,
});

const fromEs = (source: AgentExecutionProperties): AgentExecution => {
  return {
    executionId: source.execution_id,
    '@timestamp': source['@timestamp'],
    ...(source.last_heartbeat ? { lastHeartbeat: source.last_heartbeat } : {}),
    status: source.status,
    agentId: source.agent_id,
    executionMode: source.execution_mode ?? AgentExecutionMode.conversation,
    ...(source.interactivity ? { interactivity: source.interactivity } : {}),
    ...(source.parent_execution_id ? { parentExecutionId: source.parent_execution_id } : {}),
    spaceId: source.space_id,
    ...(source.owner ? { owner: source.owner } : {}),
    ...(source.run_as ? { runAs: runAsFromEs(source.run_as) } : {}),
    agentParams: source.agent_params,
    eventCount: source.event_count ?? 0,
    events: source.events ?? [],
    ...(source.error ? { error: source.error } : {}),
    ...(source.abort_reason ? { abortReason: source.abort_reason } : {}),
    ...(source.metadata ? { metadata: source.metadata } : {}),
  } as AgentExecution;
};

/**
 * Client for agent execution documents.
 */
export interface AgentExecutionClient {
  /** Create a new execution document. */
  create(execution: CreateExecutionParams): Promise<AgentExecution>;

  /**
   * Get an execution document by id (real-time GET). Returns undefined if not found. `signal`
   * aborts the read.
   */
  get(executionId: string, options?: { signal?: AbortSignal }): Promise<AgentExecution | undefined>;

  /**
   * Updates the execution status. `aborted` is sticky against a later `failed` or `completed`.
   * `error`, `abortReason` and `batchCount` are recorded when given; `response` only when the
   * status is accepted.
   */
  updateStatus(
    executionId: string,
    status: ExecutionStatus,
    options?: UpdateExecutionStatusOptions
  ): Promise<void>;

  /** Append events to an execution document using a scripted update. */
  appendEvents(executionId: string, events: ChatEvent[]): Promise<void>;

  /**
   * Creates the document of an event batch, and resolves once it exists. A batch that already
   * exists is left as it is, so a batch can be retried without storing its events twice.
   */
  createEventBatch(executionId: string, batch: EventBatch): Promise<void>;

  /**
   * Raises the execution's `batch_count` to the given value, never lowering it. Readers rely on
   * batches `0` to `batchCount - 1` existing.
   */
  publishBatchCount(executionId: string, batchCount: number): Promise<void>;

  /** Update the execution's `last_heartbeat` to the current time (liveness signal). */
  updateHeartbeat(executionId: string): Promise<void>;

  /**
   * Lightweight status check (real-time GET with `_source_includes`).
   * Returns the status, error, and event count — without transferring the events array.
   */
  peek(executionId: string): Promise<ExecutionPeek | undefined>;

  /**
   * Read events for a given execution (real-time GET).
   * @param executionId - The execution to read events for.
   * @param since - If provided, only return events with index >= this value.
   * @returns The events slice, the current status, and the optional error.
   */
  readEvents(
    executionId: string,
    since?: number
  ): Promise<{ events: ChatEvent[]; status: ExecutionStatus; error?: SerializedExecutionError }>;

  /** Delete an execution document. Resolves silently when it does not exist. */
  delete(executionId: string): Promise<void>;

  /** Search executions by metadata and/or status filters. */
  find(options: FindExecutionsOptions): Promise<AgentExecution[]>;
}

export const createAgentExecutionClient = ({
  logger,
  esClient,
}: {
  logger: Logger;
  esClient: ElasticsearchClient;
}): AgentExecutionClient => {
  const storage = createStorage({ logger, esClient });
  const batchStorage = createBatchStorage({ logger, esClient });
  return new AgentExecutionClientImpl({ storage, batchStorage, esClient });
};

class AgentExecutionClientImpl implements AgentExecutionClient {
  private readonly storage: AgentExecutionStorage;
  private readonly batchStorage: AgentExecutionBatchStorage;
  private readonly esClient: ElasticsearchClient;
  private mappingsReconciliation?: Promise<void>;
  private batchIndexReady = false;

  constructor({
    storage,
    batchStorage,
    esClient,
  }: {
    storage: AgentExecutionStorage;
    batchStorage: AgentExecutionBatchStorage;
    esClient: ElasticsearchClient;
  }) {
    this.storage = storage;
    this.batchStorage = batchStorage;
    this.esClient = esClient;
  }

  async create({
    executionId,
    agentId,
    spaceId,
    agentParams,
    metadata,
    executionMode,
    interactivity,
    parentExecutionId,
    owner,
    runAs,
  }: CreateExecutionParams): Promise<AgentExecution> {
    if (metadata) {
      for (const key of Object.keys(metadata)) {
        if (!key) {
          throw new Error(`Invalid metadata key "${key}": keys must be non-empty`);
        }
      }
    }

    const now = new Date().toISOString();
    const document: AgentExecutionProperties = {
      execution_id: executionId,
      '@timestamp': now,
      last_heartbeat: now,
      status: ExecutionStatus.scheduled,
      agent_id: agentId,
      execution_mode: executionMode,
      ...(interactivity ? { interactivity } : {}),
      parent_execution_id: parentExecutionId,
      space_id: spaceId,
      ...(owner ? { owner } : {}),
      ...(runAs
        ? { run_as: { type: runAs.type, service_account_id: runAs.serviceAccountId } }
        : {}),
      agent_params: agentParams,
      event_count: 0,
      events: [],
      metadata: metadata ?? {},
    };

    // Reads by id are real-time GETs, and searches already tolerate the lag on status updates.
    await this.storage.getClient().index({
      id: executionId,
      document,
      op_type: 'create',
      refresh: false,
    });

    return fromEs(document);
  }

  async get(
    executionId: string,
    { signal }: { signal?: AbortSignal } = {}
  ): Promise<AgentExecution | undefined> {
    const source = await this.getSource(executionId, signal);
    if (!source) {
      return undefined;
    }
    return fromEs(source);
  }

  async updateStatus(
    executionId: string,
    status: ExecutionStatus,
    { error, abortReason, response, batchCount }: UpdateExecutionStatusOptions = {}
  ): Promise<void> {
    if (response !== undefined || batchCount !== undefined) {
      await this.ensureMappings();
    }
    // `aborted` is sticky: once an abort was requested the execution reports it. Neither a later
    // `failed` / `completed` (the graph ending inside the abort-detection window) nor a later
    // `running` (the abort landing between a handler's status read and its write) may overwrite
    // it — otherwise the abort monitor would see `running` and never cancel. The error, when
    // given, is still recorded, and so is the batch count: the batches exist whatever the status.
    // The response is only recorded with an accepted status, so that a completion losing to an
    // abort leaves no response on an aborted execution.
    await this.esClient.update({
      index: agentExecutionIndexName,
      id: executionId,
      retry_on_conflict: UPDATE_RETRY_ON_CONFLICT,
      script: {
        lang: 'painless',
        source: `
          boolean keepAborted = ctx._source.status == 'aborted' && params.status != 'aborted';
          if (!keepAborted) { ctx._source.status = params.status; }
          if (params.error != null) { ctx._source.error = params.error; }
          if (params.abort_reason != null) { ctx._source.abort_reason = params.abort_reason; }
          if (params.batch_count != null && (ctx._source.batch_count == null || ctx._source.batch_count < params.batch_count)) {
            ctx._source.batch_count = params.batch_count;
          }
          if (params.response != null && !keepAborted) { ctx._source.response = params.response; }
        `,
        params: {
          status,
          error: error ?? null,
          abort_reason: abortReason ?? null,
          response: response ?? null,
          batch_count: batchCount ?? null,
        },
      },
    });
  }

  async appendEvents(executionId: string, events: ChatEvent[]): Promise<void> {
    if (events.length === 0) {
      return;
    }
    await this.esClient.update({
      index: agentExecutionIndexName,
      id: executionId,
      retry_on_conflict: UPDATE_RETRY_ON_CONFLICT,
      script: {
        source: `
          if (ctx._source.events == null) { ctx._source.events = []; }
          for (def e : params.new_events) { ctx._source.events.add(e); }
          ctx._source.event_count = ctx._source.events.size();
        `,
        params: { new_events: events },
      },
    });
  }

  async createEventBatch(
    executionId: string,
    { sequence, timestamp, events }: EventBatch
  ): Promise<void> {
    const id = agentExecutionBatchId(executionId, sequence);
    const document: AgentExecutionBatchProperties = {
      execution_id: executionId,
      sequence,
      '@timestamp': timestamp,
      events,
    };

    try {
      if (this.batchIndexReady) {
        // Written directly: the storage adapter puts the index template and reads the index back
        // before every write, which a write happening several times a second cannot afford.
        await this.esClient.create({
          index: agentExecutionBatchIndexName,
          id,
          refresh: false,
          require_alias: true,
          document,
        });
      } else {
        // The storage adapter creates the index and its template when they are missing.
        await this.batchStorage
          .getClient()
          .index({ id, op_type: 'create', refresh: false, document });
      }
    } catch (error) {
      // An earlier attempt landed without its acknowledgement reaching us.
      if (!isDocumentAlreadyExistsError(error)) {
        if (isNotFoundError(error)) {
          this.batchIndexReady = false;
        }
        throw error;
      }
    }
    this.batchIndexReady = true;
  }

  async publishBatchCount(executionId: string, batchCount: number): Promise<void> {
    await this.ensureMappings();
    await this.esClient.update({
      index: agentExecutionIndexName,
      id: executionId,
      retry_on_conflict: UPDATE_RETRY_ON_CONFLICT,
      script: {
        lang: 'painless',
        source: `
          if (ctx._source.batch_count == null || ctx._source.batch_count < params.batch_count) {
            ctx._source.batch_count = params.batch_count;
          } else {
            ctx.op = 'noop';
          }
        `,
        params: { batch_count: batchCount },
      },
    });
  }

  async updateHeartbeat(executionId: string): Promise<void> {
    await this.esClient.update({
      index: agentExecutionIndexName,
      id: executionId,
      retry_on_conflict: UPDATE_RETRY_ON_CONFLICT,
      doc: {
        last_heartbeat: new Date().toISOString(),
      },
    });
  }

  async peek(executionId: string): Promise<ExecutionPeek | undefined> {
    try {
      const response = await this.esClient.get<AgentExecutionProperties>({
        index: agentExecutionIndexName,
        id: executionId,
        _source_includes: [
          'status',
          'error',
          'abort_reason',
          'event_count',
          'last_heartbeat',
          'agent_params.conversationId',
          'agent_id',
          'space_id',
          'owner',
          'run_as',
        ] as string[],
      });
      const source = response._source;
      if (!source) {
        return undefined;
      }
      const {
        agent_params: agentParams,
        agent_id: agentId,
        space_id: spaceId,
        owner,
        run_as: runAs,
      } = source;
      const conversationId =
        agentParams && 'conversationId' in agentParams ? agentParams.conversationId : undefined;
      return {
        status: source.status,
        eventCount: source.event_count ?? 0,
        ...(source.error ? { error: source.error } : {}),
        ...(source.abort_reason ? { abortReason: source.abort_reason } : {}),
        ...(source.last_heartbeat ? { lastHeartbeat: source.last_heartbeat } : {}),
        ...(conversationId ? { conversationId } : {}),
        ...(agentId ? { agentId } : {}),
        ...(spaceId ? { spaceId } : {}),
        ...(owner ? { owner } : {}),
        ...(runAs ? { runAs: runAsFromEs(runAs) } : {}),
      };
    } catch (err) {
      if (err?.meta?.statusCode === 404) {
        return undefined;
      }
      throw err;
    }
  }

  async delete(executionId: string): Promise<void> {
    try {
      await this.esClient.delete({ index: agentExecutionIndexName, id: executionId });
    } catch (err) {
      if (err?.meta?.statusCode === 404) {
        return;
      }
      throw err;
    }
  }

  async readEvents(
    executionId: string,
    since?: number
  ): Promise<{ events: ChatEvent[]; status: ExecutionStatus; error?: SerializedExecutionError }> {
    const source = await this.getSource(executionId);
    if (!source) {
      throw new Error(`Execution ${executionId} not found`);
    }

    const allEvents: ChatEvent[] = source.events ?? [];
    const sliceFrom = since ?? 0;

    return {
      events: allEvents.slice(sliceFrom),
      status: source.status,
      ...(source.error ? { error: source.error } : {}),
    };
  }

  async find(options: FindExecutionsOptions): Promise<AgentExecution[]> {
    const {
      spaceId,
      filter = {},
      size = 10,
      sort = { field: '@timestamp', order: 'desc' },
    } = options;

    if (!spaceId) {
      throw new Error('findExecutions requires a spaceId');
    }

    const must: QueryDslQueryContainer[] = [{ term: { space_id: spaceId } }];

    if (filter.metadata) {
      for (const [key, value] of Object.entries(filter.metadata)) {
        must.push({ term: { [`metadata.${key}`]: value } });
      }
    }

    if (filter.status?.length) {
      must.push({ terms: { status: filter.status } });
    }

    try {
      const response = await this.esClient.search<AgentExecutionProperties>({
        index: agentExecutionIndexName,
        size,
        sort: [{ [sort.field]: { order: sort.order } }],
        _source_excludes: ['events'],
        query: { bool: { must } },
      });

      return response.hits.hits.flatMap((hit) => (hit._source ? [fromEs(hit._source)] : []));
    } catch (err) {
      if (err?.meta?.statusCode === 404) {
        return [];
      }
      throw err;
    }
  }

  /**
   * Adds the fields this version writes to the mapping of an index created by an earlier one. The
   * mapping is strict and scripted updates bypass the storage adapter, which would otherwise do it.
   */
  private ensureMappings(): Promise<void> {
    if (!this.mappingsReconciliation) {
      this.mappingsReconciliation = this.storage
        .getClient()
        .reconcileMappings()
        .catch((error) => {
          this.mappingsReconciliation = undefined;
          throw error;
        });
    }
    return this.mappingsReconciliation;
  }

  /**
   * Shared helper: real-time GET on the execution document.
   */
  private async getSource(
    executionId: string,
    signal?: AbortSignal
  ): Promise<AgentExecutionProperties | undefined> {
    try {
      const response = await this.esClient.get<AgentExecutionProperties>(
        { index: agentExecutionIndexName, id: executionId },
        { signal }
      );
      return response._source;
    } catch (err) {
      if (err?.meta?.statusCode === 404) {
        return undefined;
      }
      throw err;
    }
  }
}
