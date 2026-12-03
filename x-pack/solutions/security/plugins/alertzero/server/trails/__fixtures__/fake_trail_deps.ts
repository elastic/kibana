/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ConversationPublicClient } from '@kbn/agent-builder-server';
import type {
  ConversationWithPermissions,
  ConversationWithoutRoundsWithPermissions,
} from '@kbn/agent-builder-common';
import { ALERTZERO_FLOOR_ALERT_TRIAGE_BATCH_WORKFLOW_ID } from '@kbn/workflows/managed';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { Proposal } from '@kbn/proposals-common';
import { ExecutionStatus } from '@kbn/workflows';
import type {
  WorkflowExecutionDto,
  WorkflowExecutionListDto,
  WorkflowStepExecutionDto,
} from '@kbn/workflows';
import type { WatchWorkflowsManagementClient } from '../../services/watches/watch_workflows_management_client';
import type { TrailDeps } from '../resolve_trail';

export interface FakeExecution {
  id: string;
  /** Defaults to the triage batch workflow; set it to fake a run of another workflow. */
  workflowId?: string;
  status?: ExecutionStatus;
  startedAt?: string;
  duration?: number | null;
  triggeredBy?: string;
  /** The `context` of the execution document, as the engine wrote it. */
  context?: Record<string, unknown>;
  /** What `getExecutionInputs` returns. */
  inputs?: Record<string, unknown>;
  /** What `getStepOutputs` returns for the `classify_alerts` step. */
  classifyOutput?: unknown;
}

const toExecutionDto = ({
  id,
  workflowId = ALERTZERO_FLOOR_ALERT_TRIAGE_BATCH_WORKFLOW_ID,
  status = ExecutionStatus.COMPLETED,
  startedAt = '2026-11-20T10:00:00.000Z',
  duration = 42_000,
  triggeredBy,
  context,
}: FakeExecution): WorkflowExecutionDto => ({
  spaceId: 'default',
  id,
  status,
  isTestRun: false,
  startedAt,
  error: null,
  finishedAt: startedAt,
  workflowId,
  workflowDefinition: { version: '1', name: 'fake', enabled: true, triggers: [], steps: [] },
  stepExecutions: [],
  duration,
  yaml: '',
  ...(triggeredBy === undefined ? {} : { triggeredBy }),
  ...(context === undefined ? {} : { context }),
});

const toListItem = (execution: FakeExecution): WorkflowExecutionListDto['results'][number] => {
  const { stepExecutions, yaml, workflowDefinition, context, ...item } = toExecutionDto(execution);
  return item;
};

/**
 * A management client over in-memory executions. Every method is a `jest.fn`, so a test can make
 * one reject or return null for a single call.
 */
export const createFakeManagement = (executions: FakeExecution[] = []) => {
  const byId = new Map(executions.map((execution) => [execution.id, execution]));
  const never = (name: string) => jest.fn(() => Promise.reject(new Error(`${name} is not faked`)));

  const management = {
    getWorkflows: never('getWorkflows'),
    getWorkflow: never('getWorkflow'),
    getWorkflowExecutions: never('getWorkflowExecutions'),
    searchFailedManagedExecutions: never('searchFailedManagedExecutions'),
    getLatestWorkflowExecution: never('getLatestWorkflowExecution'),
    getLatestFinishedWorkflowExecution: never('getLatestFinishedWorkflowExecution'),
    getStepExecution: never('getStepExecution'),
    getChildExecutionId: jest.fn(
      async (
        ..._args: Parameters<WatchWorkflowsManagementClient['getChildExecutionId']>
      ): Promise<string | undefined> => {
        throw new Error('getChildExecutionId is not faked');
      }
    ),
    getStepRecords: jest.fn(
      async (
        ..._args: Parameters<WatchWorkflowsManagementClient['getStepRecords']>
      ): Promise<WorkflowStepExecutionDto[]> => {
        throw new Error('getStepRecords is not faked');
      }
    ),
    cancelAllActiveWorkflowExecutions: never('cancelAllActiveWorkflowExecutions'),
    updateWorkflow: never('updateWorkflow'),
    getWorkflowExecution: jest.fn(async (id: string): Promise<WorkflowExecutionDto | null> => {
      const execution = byId.get(id);
      return execution ? toExecutionDto(execution) : null;
    }),
    getExecutionsByIds: jest.fn(
      async (ids: string[]): Promise<WorkflowExecutionListDto['results']> =>
        [...new Set(ids)].flatMap((id) => {
          const execution = byId.get(id);
          return execution ? [toListItem(execution)] : [];
        })
    ),
    getExecutionInputs: jest.fn(
      async (id: string): Promise<Record<string, unknown> | undefined> => byId.get(id)?.inputs
    ),
    getStepOutputs: jest.fn(
      async ({
        workflowExecutionIds,
      }: {
        workflowId: string;
        stepId: string;
        workflowExecutionIds: string[];
        sourceIncludes?: string[];
      }): Promise<Map<string, unknown>> => {
        const outputs = new Map<string, unknown>();
        for (const id of workflowExecutionIds) {
          const output = byId.get(id)?.classifyOutput;
          if (output !== undefined) outputs.set(id, output);
        }
        return outputs;
      }
    ),
    searchExecutions: jest.fn(
      async ({
        page,
        size,
        sortOrder,
      }: {
        page: number;
        size: number;
        sortOrder: 'asc' | 'desc';
      }): Promise<WorkflowExecutionListDto> => {
        const ordered = [...byId.values()].sort((a, b) =>
          (a.startedAt ?? '').localeCompare(b.startedAt ?? '')
        );
        if (sortOrder === 'desc') ordered.reverse();
        const results = ordered.slice((page - 1) * size, page * size).map(toListItem);
        return { results, page, size, total: ordered.length };
      }
    ),
  };

  // Checked here, once, that the fake is a full client.
  const asClient: WatchWorkflowsManagementClient = management;
  return { management: asClient, mocks: management, executions: byId };
};

export const conversationRecord = (
  id: string,
  overrides: Partial<ConversationWithoutRoundsWithPermissions> = {}
): ConversationWithoutRoundsWithPermissions => ({
  id,
  agent_id: 'agent',
  user: { id: 'u1', username: 'analyst' },
  title: `Investigation ${id}`,
  created_at: '2026-11-20T10:00:00.000Z',
  updated_at: '2026-11-20T10:00:00.000Z',
  permissions: { rename: true, delete: true, update_access_control: true },
  ...overrides,
});

/**
 * A conversations client over in-memory records; `get` and `bulkGet` are `jest.fn`s. `get` returns
 * the record as a conversation with no rounds, attachments or events, and rejects for an unknown id.
 */
export const createFakeConversations = (
  records: ConversationWithoutRoundsWithPermissions[] = []
) => {
  const byId = new Map(records.map((record) => [record.id, record]));
  const unused = () => jest.fn(() => Promise.reject(new Error('not faked')));

  const faked = {
    get: jest.fn(async (id: string): Promise<ConversationWithPermissions> => {
      const record = byId.get(id);
      if (!record) throw new Error(`conversation ${id} is not faked`);
      return { ...record, rounds: [], attachments: [], events: [] };
    }),
    list: unused(),
    delete: unused(),
    search: unused(),
    addEvents: unused(),
    create: unused(),
    addAccessControlEntries: unused(),
    removeAccessControlEntries: unused(),
    patchMetadata: unused(),
    update: unused(),
    bulkGet: jest.fn(async (ids: string[]) => {
      const found = new Map<string, ConversationWithoutRoundsWithPermissions>();
      for (const id of ids) {
        const record = byId.get(id);
        if (record) found.set(id, record);
      }
      return found;
    }),
  };
  const conversations: ConversationPublicClient = faked;
  return { conversations, mocks: faked };
};

/** A full `SearchResponse` over the given hits. */
export const searchResponse = (
  hits: Array<{ _id: string; _source: Record<string, unknown> }>
): estypes.SearchResponse<Record<string, unknown>> => ({
  took: 1,
  timed_out: false,
  _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
  hits: {
    total: { value: hits.length, relation: 'eq' },
    hits: hits.map(({ _id, _source }) => ({
      _index: '.alerts-security.alerts-default',
      _id,
      _source,
    })),
  },
});

export const alertDoc = (
  id: string,
  {
    tags = [],
    timestamp = '2026-11-20T09:00:00.000Z',
    ruleName = 'Suspicious PowerShell Download',
    ruleId,
    severity = 'high',
    extraSource = {},
  }: {
    tags?: string[];
    timestamp?: string;
    ruleName?: string;
    /** The rule's uuid (`kibana.alert.rule.uuid`); the document has none by default. */
    ruleId?: string;
    severity?: string;
    /** More `_source` fields, flat or nested, as the alert document holds them. */
    extraSource?: Record<string, unknown>;
  } = {}
): { _id: string; _source: Record<string, unknown> } => ({
  _id: id,
  _source: {
    '@timestamp': timestamp,
    'kibana.alert.workflow_tags': tags,
    'kibana.alert.rule.name': ruleName,
    ...(ruleId === undefined ? {} : { 'kibana.alert.rule.uuid': ruleId }),
    'kibana.alert.severity': severity,
    ...extraSource,
  },
});

export const proposalRecord = (overrides: Partial<Proposal> = {}): Proposal => ({
  id: 'p1',
  spaceId: 'default',
  conversationId: 'conv-1',
  title: 'Close false positives',
  comment: 'comment',
  status: 'pending',
  impact: 'low',
  confidence: 'high',
  origin: 'alertzero',
  createdAt: '2026-11-20T10:05:00.000Z',
  rootProposalId: 'p1',
  revision: 1,
  category: 'alert_closure',
  expiresAt: '2026-11-23T10:05:00.000Z',
  actionWorkflowId: 'close-alerts',
  actionInput: { alertIds: ['a1', 'a2'] },
  workflowExecutionId: 'review-1',
  ...overrides,
});

export interface FakeDepsOptions {
  executions?: FakeExecution[];
  conversations?: ConversationWithoutRoundsWithPermissions[];
  proposals?: Proposal[];
  alerts?: Array<{ _id: string; _source: Record<string, unknown> }>;
}

/** `TrailDeps` over in-memory records, with the mocks exposed for assertions and overrides. */
export const createFakeTrailDeps = ({
  executions,
  conversations: conversationRecords,
  proposals = [],
  alerts = [],
}: FakeDepsOptions = {}) => {
  const fakeManagement = createFakeManagement(executions);
  const fakeConversations = createFakeConversations(conversationRecords);
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  esClient.search.mockImplementation(async (params) => {
    const values = (params as { query?: { ids?: { values?: string[] } } }).query?.ids?.values ?? [];
    return searchResponse(alerts.filter(({ _id }) => values.includes(_id)));
  });

  const proposalsByRoot = new Map(
    proposals.map((proposal) => [proposal.rootProposalId ?? proposal.id, proposal])
  );
  const getLatestRevisions = jest.fn(
    async (rootIds: string[], _spaceId: string): Promise<Map<string, Proposal>> => {
      const found = new Map<string, Proposal>();
      for (const rootId of rootIds) {
        const proposal = proposalsByRoot.get(rootId);
        if (proposal) found.set(rootId, proposal);
      }
      return found;
    }
  );

  const deps: TrailDeps = {
    management: fakeManagement.management,
    esClient,
    conversations: fakeConversations.conversations,
    getLatestRevisions,
    spaceId: 'default',
    request: httpServerMock.createKibanaRequest(),
    logger: loggingSystemMock.createLogger(),
  };

  return {
    deps,
    management: fakeManagement.mocks,
    conversations: fakeConversations.mocks,
    esClient,
    getLatestRevisions,
  };
};
