/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ForgetItem,
  ForgetResponse,
  RecallJsonResponse,
  RecallResult,
  RecallYamlResponse,
} from '@kbn/context-engine-common';
import type {
  AiIndexDreamingConfig,
  GetAiIndexDreamingResponse,
  RunAiIndexDreamingResponse,
} from '../../common/dreaming';
import {
  AI_INDEX_API_VERSION,
  AI_INDEX_DREAMING_PATH,
  AI_INDEX_DREAMING_RUN_PATH,
  AI_INDEX_INTERNAL_API_VERSION,
  AI_INDEX_KI_BY_ID_PATH,
  AI_INDEX_PATH,
  RECALL_PATH,
  SESSION_MEMORY_FORGET_PATH,
  SESSION_MEMORY_REMEMBER_PATH,
} from '../../common/constants';
import type { GetKiResponse } from '../../common/http_api/knowledge_indicators';

export interface FlowRequestOptions {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  headers: Record<string, string>;
  body?: object;
}

export interface FlowResponse<T = unknown> {
  status: number;
  body: T;
  headers: Record<string, string | string[] | undefined>;
}

/** Sends one request to Kibana and adds the caller's credentials. Both smoke test modes provide one. */
export type FlowSend = (options: FlowRequestOptions) => Promise<FlowResponse>;

export interface RememberBody {
  session_id: string;
  content: string;
  ai_index_ids?: string[];
  id?: string;
  occurred_at?: string;
}

export interface RecallPollOptions {
  query: string;
  userId?: string;
  aiIndexId: string;
  matches: (content: string) => boolean;
  timeoutMs: number;
  intervalMs: number;
}

export interface RecallPollResult {
  response: RecallJsonResponse;
  result: RecallResult;
}

export interface DeleteAiIndexOptions {
  deleteKnowledgeIndicators: boolean;
  deleteAutomations: boolean;
}

export interface SettleDreamingOptions {
  workflowId: string;
  timeoutMs: number;
  /** How long to wait for the install-time run to appear before deciding there is none. */
  appearMs: number;
}

export interface RememberedVisibleOptions {
  rememberId: string;
  body: Omit<RememberBody, 'id'>;
  timeoutMs: number;
  intervalMs?: number;
}

/** A bounded wait that ran out, carrying the last response it saw. */
export class FlowTimeoutError extends Error {
  constructor(
    message: string,
    public readonly lastResponse: unknown
  ) {
    super(message);
    this.name = 'FlowTimeoutError';
  }
}

const requestError = (message: string, response: FlowResponse): Error =>
  new Error(`${message}: HTTP ${response.status} ${JSON.stringify(response.body)}`);

const DEFAULT_PROBE_INTERVAL_MS = 2_000;
// Every other status (pending, waiting, waiting_for_input, waiting_for_child, running, queued) is in progress.
const TERMINAL_EXECUTION_STATUSES = ['completed', 'failed', 'cancelled', 'skipped', 'timed_out'];

const PUBLIC_HEADERS = {
  'kbn-xsrf': 'context-engine-memory-smoke',
  'elastic-api-version': AI_INDEX_API_VERSION,
};

const INTERNAL_HEADERS = {
  'kbn-xsrf': 'context-engine-memory-smoke',
  'x-elastic-internal-origin': 'kibana',
  'elastic-api-version': AI_INDEX_INTERNAL_API_VERSION,
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const fill = (template: string, params: Record<string, string>) =>
  Object.entries(params).reduce(
    (path, [key, value]) => path.replace(`{${key}}`, encodeURIComponent(value)),
    template
  );

const retryAfterMs = (response: FlowResponse): number => {
  const header = response.headers['retry-after'];
  const seconds = Number(Array.isArray(header) ? header[0] : header);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : DEFAULT_PROBE_INTERVAL_MS;
};

/**
 * The Context Engine calls of the remember, dream and recall scenario, over an injected transport.
 * `spaceId` scopes every call to a non-default space.
 */
export const createMemorySmokeFlow = ({ send, spaceId }: { send: FlowSend; spaceId?: string }) => {
  const scoped = (path: string) =>
    spaceId && spaceId !== 'default' ? `/s/${encodeURIComponent(spaceId)}${path}` : path;

  const publicCall = <T>(method: FlowRequestOptions['method'], path: string, body?: object) =>
    send({ method, path: scoped(path), headers: PUBLIC_HEADERS, body }) as Promise<FlowResponse<T>>;

  const internalCall = <T>(method: FlowRequestOptions['method'], path: string, body?: object) =>
    send({ method, path: scoped(path), headers: INTERNAL_HEADERS, body }) as Promise<
      FlowResponse<T>
    >;

  const registerAiIndex = (aiIndexId: string, backingIndex: string) =>
    publicCall<{ status: string }>('POST', AI_INDEX_PATH, {
      id: aiIndexId,
      dest: { type: 'index', value: backingIndex },
      automations: [],
      sources: [],
    });

  const putDreaming = (aiIndexId: string, config: AiIndexDreamingConfig) =>
    internalCall<GetAiIndexDreamingResponse>(
      'PUT',
      fill(AI_INDEX_DREAMING_PATH, { aiIndexId }),
      config
    );

  const getDreaming = (aiIndexId: string) =>
    internalCall<GetAiIndexDreamingResponse>('GET', fill(AI_INDEX_DREAMING_PATH, { aiIndexId }));

  const runDreaming = (aiIndexId: string) =>
    internalCall<RunAiIndexDreamingResponse>(
      'POST',
      fill(AI_INDEX_DREAMING_RUN_PATH, { aiIndexId })
    );

  const remember = (body: RememberBody) =>
    publicCall<{ id: string }>('POST', SESSION_MEMORY_REMEMBER_PATH, body);

  const forget = (items: readonly ForgetItem[]) =>
    publicCall<ForgetResponse>('POST', SESSION_MEMORY_FORGET_PATH, { items });

  const getKi = (aiIndexId: string, kiId: string, index: string) =>
    internalCall<GetKiResponse>(
      'GET',
      `${fill(AI_INDEX_KI_BY_ID_PATH, { aiIndexId, kiId })}?index=${encodeURIComponent(index)}`
    );

  const getWorkflow = (workflowId: string) =>
    send({
      method: 'GET',
      path: scoped(`/api/workflows/workflow/${encodeURIComponent(workflowId)}`),
      headers: { ...PUBLIC_HEADERS, 'x-elastic-internal-origin': 'kibana' },
    });

  const listExecutions = (workflowId: string) =>
    send({
      method: 'GET',
      path: scoped(`/api/workflows/workflow/${encodeURIComponent(workflowId)}/executions`),
      headers: { ...PUBLIC_HEADERS, 'x-elastic-internal-origin': 'kibana' },
    }) as Promise<FlowResponse<{ results?: Array<{ status: string }> }>>;

  /**
   * Waits for the run that installing dreaming schedules to finish, so that it neither overlaps nor
   * follows the run the scenario starts. Dreaming reads each memory once, after the last run.
   */
  const waitUntilDreamingSettled = async ({
    workflowId,
    timeoutMs,
    appearMs,
  }: SettleDreamingOptions): Promise<void> => {
    const startedAt = Date.now();
    let last: Awaited<ReturnType<typeof listExecutions>> | undefined;
    while (Date.now() - startedAt < timeoutMs) {
      last = await listExecutions(workflowId);
      if (last.status !== 200) {
        throw requestError('Listing the dreaming executions failed', last);
      }
      const executions = last.body.results ?? [];
      if (
        executions.length > 0 &&
        executions.every(({ status }) => TERMINAL_EXECUTION_STATUSES.includes(status))
      ) {
        return;
      }
      if (executions.length === 0 && Date.now() - startedAt >= appearMs) {
        return;
      }
      await sleep(DEFAULT_PROBE_INTERVAL_MS);
    }
    throw new FlowTimeoutError(
      `The install-time dreaming run did not finish within ${timeoutMs}ms`,
      last
    );
  };

  const getAiIndex = (aiIndexId: string) =>
    publicCall<object>('GET', fill(`${AI_INDEX_PATH}/{aiIndexId}`, { aiIndexId }));

  const deleteAiIndex = (
    aiIndexId: string,
    { deleteKnowledgeIndicators, deleteAutomations }: DeleteAiIndexOptions
  ) =>
    publicCall<object>(
      'DELETE',
      `${fill(`${AI_INDEX_PATH}/{aiIndexId}`, { aiIndexId })}?delete_knowledge_indicators=${String(
        deleteKnowledgeIndicators
      )}&delete_automations=${String(deleteAutomations)}`
    );

  /**
   * Repeats `_remember` with the same id and content until the first revision is searchable, which
   * the route reports by answering 202 instead of 404. It never starts dreaming.
   */
  const waitUntilRememberedVisible = async ({
    rememberId,
    body,
    timeoutMs,
    intervalMs = DEFAULT_PROBE_INTERVAL_MS,
  }: RememberedVisibleOptions): Promise<void> => {
    const deadline = Date.now() + timeoutMs;
    let last: FlowResponse | undefined;
    while (Date.now() < deadline) {
      last = await remember({ ...body, id: rememberId });
      if (last.status === 202) {
        return;
      }
      if (last.status !== 404 && last.status !== 429) {
        throw requestError('Probing the remembered memory failed', last);
      }
      await sleep(last.status === 429 ? retryAfterMs(last) : intervalMs);
    }
    throw new FlowTimeoutError(
      `The remembered memory never became visible within ${timeoutMs}ms`,
      last
    );
  };

  /** Recalls until a result holds the fact. Throws a {@link FlowTimeoutError} with the last response. */
  const pollRecall = async ({
    query,
    userId,
    aiIndexId,
    matches,
    timeoutMs,
    intervalMs,
  }: RecallPollOptions): Promise<RecallPollResult> => {
    const deadline = Date.now() + timeoutMs;
    let last: FlowResponse<RecallJsonResponse> | undefined;
    while (Date.now() < deadline) {
      last = await publicCall<RecallJsonResponse>('POST', RECALL_PATH, {
        query,
        ...(userId !== undefined ? { user_id: userId } : {}),
        include: [`ai_index:${aiIndexId}`],
        format: 'json',
      });
      if (last.status >= 400 && last.status !== 429) {
        throw requestError('Recall failed', last);
      }
      const results = last.status === 200 ? last.body.results : [];
      const result = results.find(({ content }) => matches(content));
      if (result) {
        return { response: last.body, result };
      }
      await sleep(intervalMs);
    }
    throw new FlowTimeoutError(`Recall never returned the fact within ${timeoutMs}ms`, last);
  };

  const recall = ({
    query,
    userId,
    aiIndexId,
  }: Pick<RecallPollOptions, 'query' | 'userId' | 'aiIndexId'>) =>
    publicCall<RecallYamlResponse>('POST', RECALL_PATH, {
      query,
      user_id: userId,
      include: [`ai_index:${aiIndexId}`],
    });

  return {
    registerAiIndex,
    putDreaming,
    getDreaming,
    runDreaming,
    remember,
    forget,
    getKi,
    getWorkflow,
    waitUntilDreamingSettled,
    getAiIndex,
    deleteAiIndex,
    waitUntilRememberedVisible,
    pollRecall,
    recall,
  };
};

export type MemorySmokeFlow = ReturnType<typeof createMemorySmokeFlow>;
