/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { createLlmProxy, type LlmProxy } from '@kbn/ftr-llm-proxy';
import { AGENT_BUILDER_THREADS_SETTING_ID } from '@kbn/management-settings-ids';
import { ExecutionStatus, TerminalExecutionStatuses } from '@kbn/workflows';
import {
  ConversationAccessControlMode,
  canStartThreadAt,
  isThreadCreatedEvent,
} from '@kbn/agent-builder-common';
import {
  createGenAiConnectorForProxy,
  deleteConnectorById,
} from '../../../../scout_agent_builder_shared/lib/connector_kbn';
import { setupAgentDirectAnswer } from '../../../../scout_agent_builder_shared/lib/proxy_scenario';
import type { AuthedApiClient } from '../../../../scout_agent_builder_shared/lib/authed_api_client';
import type {
  GetConversationResponse,
  ListThreadsResponse,
} from '../../../../../common/http_api/conversations';
import { apiTest, API_AGENT_BUILDER, INTERNAL_AGENT_BUILDER } from '../fixtures';

const STEP_NAME = 'create_thread';
const THREAD_TITLE = 'Side question';
const WORKFLOW_EXECUTION_TIMEOUT_MS = 120_000;
const TEST_TIMEOUT_MS = 180_000;
const CONVERSATION_PATH = (id: string) =>
  `${API_AGENT_BUILDER}/conversations/${encodeURIComponent(id)}`;
const THREADS_PATH = (parentConversationId: string) =>
  `${INTERNAL_AGENT_BUILDER}/conversations/${encodeURIComponent(parentConversationId)}/threads`;

interface WorkflowExecution {
  status?: ExecutionStatus;
  stepExecutions?: Array<{
    stepId: string;
    output?: { thread_id?: string; parent_conversation_id?: string };
  }>;
}

const workflowYaml = (parentConversationId: string) => `name: ai.conversation.create_thread e2e
enabled: true
triggers:
  - type: manual
steps:
  - name: ${STEP_NAME}
    type: ai.conversation.create_thread
    with:
      parent_conversation_id: "${parentConversationId}"
      title: "${THREAD_TITLE}"
`;

apiTest.describe(
  'Agent Builder — ai.conversation.create_thread workflow step',
  { tag: tags.stateful.classic },
  () => {
    let llmProxy: LlmProxy;
    let connectorId: string | undefined;
    let parentConversationId: string | undefined;
    let originalThreadsSetting: unknown;

    const runId = Date.now();
    const workflowIds: string[] = [];

    apiTest.beforeAll(async ({ asAdmin, kbnClient, log }) => {
      originalThreadsSetting = await kbnClient.uiSettings.get(AGENT_BUILDER_THREADS_SETTING_ID);
      await kbnClient.uiSettings.update({ [AGENT_BUILDER_THREADS_SETTING_ID]: true });
      await kbnClient.uiSettings.waitForEventualCacheRefresh();

      llmProxy = await createLlmProxy(log);
      ({ id: connectorId } = await createGenAiConnectorForProxy(kbnClient, llmProxy));

      await setupAgentDirectAnswer({
        proxy: llmProxy,
        title: 'Parent',
        response: 'Host-1 is down',
      });

      const converse = await asAdmin.post(`${API_AGENT_BUILDER}/converse`, {
        body: {
          input: 'What is wrong with host-1?',
          connector_id: connectorId,
          // The workflow step does not run as the owner's user profile, so it cannot see a private conversation.
          access_control: { access_mode: ConversationAccessControlMode.Public },
        },
        responseType: 'json',
      });
      expect(converse, JSON.stringify(converse.body)).toHaveStatusCode(200);
      parentConversationId = (converse.body as { conversation_id: string }).conversation_id;

      await llmProxy.waitForAllInterceptorsToHaveBeenCalled();
    });

    apiTest.afterAll(async ({ asAdmin, kbnClient }) => {
      try {
        if (workflowIds.length > 0) {
          await asAdmin.delete('api/workflows?force=true', {
            body: { ids: workflowIds },
            responseType: 'json',
          });
        }

        // Deleting the parent deletes its threads with it.
        if (parentConversationId) {
          await asAdmin.delete(CONVERSATION_PATH(parentConversationId), { responseType: 'json' });
        }

        llmProxy?.close();

        if (connectorId) {
          await deleteConnectorById(kbnClient, connectorId);
        }
      } finally {
        if (originalThreadsSetting === undefined) {
          await kbnClient.uiSettings.unset(AGENT_BUILDER_THREADS_SETTING_ID);
        } else {
          await kbnClient.uiSettings.update({
            [AGENT_BUILDER_THREADS_SETTING_ID]: originalThreadsSetting as boolean,
          });
        }
      }
    });

    /** Creates a workflow with the step for the given parent, runs it and waits for it to end. */
    const runCreateThreadWorkflow = async (
      asAdmin: AuthedApiClient,
      name: string,
      parentId: string
    ): Promise<WorkflowExecution> => {
      const workflowId = `create-thread-${name}-${runId}`;

      const created = await asAdmin.post('api/workflows/workflow', {
        body: { id: workflowId, yaml: workflowYaml(parentId) },
        responseType: 'json',
      });
      expect(created, JSON.stringify(created.body)).toHaveStatusCode(200);
      workflowIds.push(workflowId);

      const run = await asAdmin.post(`api/workflows/workflow/${workflowId}/run`, {
        body: { inputs: {} },
        responseType: 'json',
      });
      expect(run, JSON.stringify(run.body)).toHaveStatusCode(200);
      const { workflowExecutionId } = run.body as { workflowExecutionId: string };

      let execution: WorkflowExecution = {};

      await expect
        .poll(
          async () => {
            execution = (
              await asAdmin.get(
                `api/workflows/executions/${workflowExecutionId}?includeOutput=true`,
                { responseType: 'json' }
              )
            ).body;

            return (
              execution.status !== undefined && TerminalExecutionStatuses.includes(execution.status)
            );
          },
          { timeout: WORKFLOW_EXECUTION_TIMEOUT_MS }
        )
        .toBe(true);

      return execution;
    };

    apiTest('creates a thread of the conversation and records it on it', async ({ asAdmin }) => {
      apiTest.setTimeout(TEST_TIMEOUT_MS);

      const parentId = parentConversationId as string;
      const execution = await runCreateThreadWorkflow(asAdmin, 'from-conversation', parentId);
      expect(execution.status, JSON.stringify(execution)).toBe(ExecutionStatus.COMPLETED);

      const output = execution.stepExecutions?.find(({ stepId }) => stepId === STEP_NAME)?.output;
      expect(output?.parent_conversation_id).toBe(parentId);
      expect(typeof output?.thread_id).toBe('string');
      const threadId = output?.thread_id;

      const parent = await asAdmin.get(CONVERSATION_PATH(parentId), { responseType: 'json' });
      expect(parent).toHaveStatusCode(200);

      const parentEvents = (parent.body as GetConversationResponse).events ?? [];
      const threadCreated = parentEvents
        .filter(isThreadCreatedEvent)
        .find(({ data }) => data.conversation_id === threadId);
      const lastStartableEvent = parentEvents.findLast(canStartThreadAt);

      // The thread copies the parent up to its last message.
      expect(lastStartableEvent).toBeDefined();
      expect(threadCreated?.data.cut_event_id).toBe(lastStartableEvent?.id);

      const threads = await asAdmin.get(THREADS_PATH(parentId), { responseType: 'json' });
      expect(threads).toHaveStatusCode(200);

      const listed = (threads.body as ListThreadsResponse).results.find(
        ({ id }) => id === threadId
      );
      expect(listed?.title).toBe(THREAD_TITLE);
    });

    apiTest('fails when the parent is itself a thread', async ({ asAdmin }) => {
      apiTest.setTimeout(TEST_TIMEOUT_MS);

      const parentId = parentConversationId as string;
      const first = await runCreateThreadWorkflow(asAdmin, 'nested-parent', parentId);
      expect(first.status, JSON.stringify(first)).toBe(ExecutionStatus.COMPLETED);

      const threadId = first.stepExecutions?.find(({ stepId }) => stepId === STEP_NAME)?.output
        ?.thread_id;
      expect(typeof threadId).toBe('string');

      const nested = await runCreateThreadWorkflow(asAdmin, 'nested', threadId as string);
      expect(nested.status, JSON.stringify(nested)).toBe(ExecutionStatus.FAILED);

      const output = nested.stepExecutions?.find(({ stepId }) => stepId === STEP_NAME)?.output;
      expect(output?.thread_id).toBeUndefined();
    });
  }
);
