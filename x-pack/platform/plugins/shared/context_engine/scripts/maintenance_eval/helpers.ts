/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import fs from 'fs';
import path from 'path';
import { setTimeout as sleep } from 'timers/promises';
import type { Client, estypes } from '@elastic/elasticsearch';
import { timeoutSignal } from '@kbn/std';
import { TerminalExecutionStatuses } from '@kbn/workflows';
import {
  AI_INDEX_API_VERSION,
  AI_INDEX_INDEX_PREFIX,
  PUBLIC_API_PATH,
} from '../../common/constants';
import type { MaintenancePendingReview } from '../../common/step_types/gather_maintenance';
import type { ConnectionConfig } from '../seed_ki_sample_data/lib/connection_config';

const DEFAULT_TIMEOUT_MS = 30_000;
const POLL_INTERVAL_MS = 5000;
const RESTORE_BATCH = 200;
const TERMINAL = new Set<string>(TerminalExecutionStatuses);

export interface DumpedKi {
  id: string;
  type: string;
  title?: string;
  description?: string;
  content?: string;
  attributes?: Record<string, string | number | boolean | null | undefined>;
  references?: Array<{ uri: string; relation?: string; description?: string }>;
  updated_at?: string;
  '@timestamp'?: string;
  user_id?: string;
  governance?: {
    provenance?: Record<string, Record<string, string | Record<string, never>>>;
    lifecycle?: { status?: string };
  };
  permissions?: {
    kibana?: { privileges?: Array<{ space?: string; name?: string[]; count?: number }> };
  };
}

export interface WorkflowOutputPayload {
  mode?: string;
  conflict_resolution?: string;
  reviewed?: number;
  written?: number;
  merged?: number;
  superseded?: number;
  rewritten?: number;
  summarized?: number;
  tombstoned?: number;
  needs_review?: number;
  rejected?: number;
  changes?: Array<{ id: string; change: string; reason: string }>;
  review_items?: MaintenancePendingReview[];
}

export interface WorkflowRunSummary {
  workflowId: string;
  executionId: string;
  status: string;
  durationMs: number;
  output?: WorkflowOutputPayload;
  error?: string;
}

export interface KiDump {
  runId: string;
  aiIndexId: string;
  dest: string;
  dumpedAt: string;
  workflowRuns: WorkflowRunSummary[];
  counts: Record<string, number>;
  kis: DumpedKi[];
}

export interface SessionMemory {
  id: string;
  type: 'memory.session_fact' | 'memory.session';
  title: string;
  description: string;
  content: string;
  conversation: string;
  savedAt: string;
}

export interface SessionMemoriesFile {
  dataset: string;
  connectorId: string;
  promptVersion: string;
  memories: Record<string, SessionMemory[]>;
}

export interface KibanaCallOptions {
  timeoutMs?: number;
  apiVersion?: string;
  allowStatuses?: number[];
}

export type KibanaCall = <T>(
  method: string,
  requestPath: string,
  body?: object,
  options?: KibanaCallOptions
) => Promise<{ status: number; data: T }>;

/** The KIs dreaming writes: facts, entities and the relationships between them. */
export const DREAMED_KIS_QUERY: estypes.QueryDslQueryContainer = {
  bool: {
    should: [
      { prefix: { type: 'fact.' } },
      { prefix: { type: 'entity.' } },
      { term: { type: 'memory.relationship' } },
    ],
    minimum_should_match: 1,
  },
};

export const destOf = (aiIndexId: string): string => `${AI_INDEX_INDEX_PREFIX}${aiIndexId}`;

export const aiIndexPath = (aiIndexId: string): string =>
  `${PUBLIC_API_PATH}/ai_index/${encodeURIComponent(aiIndexId)}`;

export const readJson = <T>(filePath: string): T =>
  JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;

export const writeJson = (filePath: string, value: object): void => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`);
};

export const logLine = (message = ''): void => {
  process.stdout.write(`${message}\n`);
};

/** Calls Kibana in `space` and throws on unexpected HTTP status codes. */
export const createKibanaCall = (connection: ConnectionConfig, space: string): KibanaCall => {
  const authorization = `Basic ${Buffer.from(
    `${connection.username}:${connection.password}`
  ).toString('base64')}`;
  return async <T>(
    method: string,
    requestPath: string,
    body?: object,
    { timeoutMs = DEFAULT_TIMEOUT_MS, apiVersion, allowStatuses = [] }: KibanaCallOptions = {}
  ): Promise<{ status: number; data: T }> => {
    const spacePath = space === 'default' ? requestPath : `/s/${space}${requestPath}`;
    const deadline = timeoutSignal(timeoutMs);
    try {
      const response = await fetch(`${connection.kibanaUrl}${spacePath}`, {
        method,
        signal: deadline,
        headers: {
          'Content-Type': 'application/json',
          Authorization: authorization,
          'kbn-xsrf': 'true',
          'x-elastic-internal-origin': 'Kibana',
          'elastic-api-version': apiVersion ?? AI_INDEX_API_VERSION,
        },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
      const contentType = response.headers.get('content-type') ?? '';
      const data = contentType.includes('application/json')
        ? ((await response.json().catch(() => null)) as T)
        : ((await response.text().catch(() => null)) as T);
      if (
        (response.status < 200 || response.status >= 300) &&
        !allowStatuses.includes(response.status)
      ) {
        throw new Error(
          `${method} ${spacePath} failed (${response.status}): ${JSON.stringify(data)}`
        );
      }
      return { status: response.status, data };
    } finally {
      deadline.dispose();
    }
  };
};

const inSpace = (ki: DumpedKi, space: string): DumpedKi => {
  const privileges = ki.permissions?.kibana?.privileges;
  if (!privileges) {
    return ki;
  }
  return {
    ...ki,
    permissions: {
      ...ki.permissions,
      kibana: {
        ...ki.permissions?.kibana,
        privileges: privileges.map((privilege) =>
          privilege.space && privilege.space !== '*' ? { ...privilege, space } : privilege
        ),
      },
    },
  };
};

/** Replaces the dreamed KIs of an AI index with dumped ones, visible in `space`. */
export const restoreDreamedKis = async (
  esClient: Client,
  dest: string,
  kis: DumpedKi[],
  space: string
): Promise<void> => {
  await esClient.deleteByQuery(
    {
      index: dest,
      query: DREAMED_KIS_QUERY,
      conflicts: 'proceed',
      refresh: true,
      ignore_unavailable: true,
      allow_no_indices: true,
    },
    { ignore: [404] }
  );
  for (let start = 0; start < kis.length; start += RESTORE_BATCH) {
    const batch = kis.slice(start, start + RESTORE_BATCH);
    const response = await esClient.bulk({
      refresh: start + RESTORE_BATCH >= kis.length ? 'wait_for' : false,
      operations: batch.flatMap((ki) => [
        { index: { _index: dest, _id: ki.id } },
        inSpace(ki, space),
      ]),
    });
    if (response.errors) {
      const failed = response.items.find((item) => item.index?.error)?.index?.error;
      throw new Error(`Restoring KIs to ${dest} failed: ${JSON.stringify(failed)}`);
    }
  }
};

interface ExecutionDto {
  id: string;
  status: string;
  error?: { message?: string } | string | null;
  duration?: number;
  context?: { output?: WorkflowOutputPayload };
}

const workflowPath = (workflowId: string): string =>
  `/api/workflows/workflow/${encodeURIComponent(workflowId)}`;

const errorOf = ({ error }: ExecutionDto): string | undefined =>
  !error ? undefined : typeof error === 'string' ? error : (error.message ?? JSON.stringify(error));

/** Waits until no execution of the workflow is running. */
export const waitForIdle = async (
  kibana: KibanaCall,
  workflowId: string,
  timeoutMs: number,
  pollIntervalMs = POLL_INTERVAL_MS
): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const { data } = await kibana<{ results: ExecutionDto[] }>(
      'GET',
      `${workflowPath(workflowId)}/executions?size=10`
    );
    if (!data.results.some(({ status }) => !TERMINAL.has(status))) {
      return;
    }
    if (Date.now() > deadline) {
      throw new Error(`Workflow ${workflowId} still has a run in progress`);
    }
    await sleep(pollIntervalMs);
  }
};

/** Starts a workflow run with `inputs` and polls until it finishes. */
export const runWorkflow = async (
  kibana: KibanaCall,
  workflowId: string,
  inputs: Record<string, string | boolean | undefined>,
  timeoutMs: number,
  pollIntervalMs = POLL_INTERVAL_MS
): Promise<WorkflowRunSummary> => {
  const cleanInputs = Object.fromEntries(
    Object.entries(inputs).filter(([, value]) => value !== undefined)
  );
  const {
    data: { workflowExecutionId: executionId },
  } = await kibana<{ workflowExecutionId: string }>('POST', `${workflowPath(workflowId)}/run`, {
    inputs: cleanInputs,
  });
  const deadline = Date.now() + timeoutMs;
  const started = Date.now();
  for (;;) {
    await sleep(pollIntervalMs);
    const { data: execution } = await kibana<ExecutionDto>(
      'GET',
      `/api/workflows/executions/${encodeURIComponent(executionId)}`
    );
    if (TERMINAL.has(execution.status)) {
      return {
        workflowId,
        executionId,
        status: execution.status,
        durationMs: execution.duration ?? Date.now() - started,
        output: execution.context?.output,
        error: errorOf(execution),
      };
    }
    if (Date.now() > deadline) {
      return {
        workflowId,
        executionId,
        status: 'timed_out',
        durationMs: Date.now() - started,
        error: `Still ${execution.status} after ${Math.round(timeoutMs / 60_000)} minutes`,
      };
    }
  }
};
