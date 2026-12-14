/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { TestElasticsearchUtils } from '@kbn/core-test-helpers-kbn-server';
import { createTestServers } from '@kbn/core-test-helpers-kbn-server';
import { ConversationAccessControlMode } from '@kbn/agent-builder-common';
import type { ConversationPublicClient } from '@kbn/agent-builder-server';
import { createClient } from '@kbn/agent-builder-plugin/server/services/conversation/client';
import { createConversationPublicClient } from '@kbn/agent-builder-plugin/server/services/conversation/conversation_public_client';
import { conversationIndexName } from '@kbn/agent-builder-plugin/server/services/conversation/client/storage';
import { registerTemplate } from '@kbn/agent-builder-plugin/server/services/conversation/templates/registry';
import type { AgentRegistry } from '@kbn/agent-builder-plugin/server/services/agents/agent_registry';
import type { AgentExecutionClient } from '@kbn/agent-builder-plugin/server/services/execution/persistence';
import type { ConversationEventsServiceStart } from '@kbn/agent-builder-plugin/server/services/conversation_events';
import { investigationTemplate } from '@kbn/agent-builder-platform-plugin/server/conversation_templates/investigation';
import {
  SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID,
  SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID,
  TEMPLATE_ID_INVESTIGATION,
} from '@kbn/alertzero-common';
import { runFindOrCreateWorkerInvestigation } from '../find_or_create_worker_investigation';
import { buildWorkerInvestigationConversationId } from '../worker_investigation_id';

const SPACE = 'default';

/** The identity a Worker's review runs as, and an analyst who is not that identity. */
const WORKER_USER = {
  id: 'worker-profile-uid',
  username: 'detection-watch-worker',
  isAdmin: false,
};
const OTHER_USER = { id: 'analyst-profile-uid', username: 'analyst', isAdmin: false };

/**
 * The real Agent Builder conversation client over a real Elasticsearch, as the route builds it
 * from the request. Only the agent registry is stubbed: the client checks that the default
 * agent exists and is usable, which needs the whole agents service.
 */
const createPublicClient = (
  esClient: ElasticsearchClient,
  user: typeof WORKER_USER
): ConversationPublicClient => {
  const agentRegistry = { get: jest.fn().mockResolvedValue({}) } as unknown as AgentRegistry;
  const client = createClient({
    space: SPACE,
    logger: loggingSystemMock.createLogger(),
    esClient,
    executionClient: { peek: jest.fn() } as unknown as AgentExecutionClient,
    user,
    agentRegistry,
    conversationEvents: {
      getDefinition: jest.fn(),
      list: jest.fn().mockReturnValue([]),
    } as unknown as ConversationEventsServiceStart,
  });
  return createConversationPublicClient({ client, agentRegistry, source: 'server_api' });
};

describe('runFindOrCreateWorkerInvestigation against Elasticsearch', () => {
  let esServer: TestElasticsearchUtils;
  let esClient: ElasticsearchClient;
  let workerClient: ConversationPublicClient;
  let analystClient: ConversationPublicClient;
  let subjectCounter = 0;

  /** A subject no earlier test has reviewed, so every test starts with nothing at its id. */
  const newSubject = (workerId: string = SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID) => {
    subjectCounter += 1;
    return { spaceId: SPACE, workerId, subjectId: `rule-${subjectCounter}` };
  };

  const countConversations = async (): Promise<number> => {
    await esClient.indices.refresh({ index: conversationIndexName });
    const { count } = await esClient.count({ index: conversationIndexName });
    return count;
  };

  beforeAll(async () => {
    const { startES } = createTestServers({
      adjustTimeout: (timeout) => jest.setTimeout(timeout),
      settings: { es: { license: 'trial' } },
    });
    esServer = await startES();
    esClient = esServer.es.getClient() as unknown as ElasticsearchClient;
    // Agent Builder Platform registers the template at plugin setup; there is no plugin here.
    registerTemplate(investigationTemplate);
    workerClient = createPublicClient(esClient, WORKER_USER);
    analystClient = createPublicClient(esClient, OTHER_USER);
  });

  afterAll(async () => {
    await esServer?.stop();
  });

  it('creates the Investigation at the derived id with the metadata of the review', async () => {
    const subject = newSubject();
    const derivedId = buildWorkerInvestigationConversationId(subject);

    const result = await runFindOrCreateWorkerInvestigation(
      {
        ...subject,
        title: 'Tuning review: rule 1',
        description: 'First review',
        workflowExecutionId: 'exec-1',
      },
      { conversationClient: workerClient }
    );

    expect(result).toEqual({
      investigationConversationId: derivedId,
      created: true,
      reopened: false,
    });

    const conversation = await workerClient.get(derivedId);
    expect(conversation.title).toBe('Tuning review: rule 1');
    expect(conversation.template_id).toBe(TEMPLATE_ID_INVESTIGATION);
    expect(conversation.access_control?.access_mode).toBe(ConversationAccessControlMode.Public);
    expect(conversation.permissions.update_access_control).toBe(true);
    expect(conversation.metadata).toEqual(
      expect.objectContaining({
        status: 'open',
        description: 'First review',
        workflow_execution_ids: ['exec-1'],
      })
    );
  });

  it('reopens the same Investigation on a re-review instead of creating a second one', async () => {
    const subject = newSubject();
    const derivedId = buildWorkerInvestigationConversationId(subject);
    const onReopened = jest.fn();

    const first = await runFindOrCreateWorkerInvestigation(
      {
        ...subject,
        title: 'Tuning review',
        description: 'First review',
        workflowExecutionId: 'exec-1',
      },
      { conversationClient: workerClient }
    );
    expect(first.created).toBe(true);
    // The analyst closes it, as the proposal flow does once a decision lands.
    await workerClient.patchMetadata(derivedId, { status: 'closed', close_reason: 'resolved' });
    const before = await countConversations();

    const second = await runFindOrCreateWorkerInvestigation(
      {
        ...subject,
        title: 'Tuning review (ignored on reuse)',
        description: 'Second review',
        workflowExecutionId: 'exec-2',
      },
      { conversationClient: workerClient, onReopened }
    );

    expect(second).toEqual({
      investigationConversationId: derivedId,
      created: false,
      reopened: true,
    });
    expect(await countConversations()).toBe(before);
    await new Promise(setImmediate);
    expect(onReopened).toHaveBeenCalledWith(derivedId);

    const conversation = await workerClient.get(derivedId);
    expect(conversation.title).toBe('Tuning review');
    expect(conversation.metadata).toEqual(
      expect.objectContaining({
        status: 'open',
        // The reason it was last closed with is kept, as the Hunt Watch reopen keeps it.
        close_reason: 'resolved',
        description: 'Second review',
        workflow_execution_ids: ['exec-1', 'exec-2'],
      })
    );
  });

  it('reuses an open Investigation without reopening it', async () => {
    const subject = newSubject(SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID);
    const derivedId = buildWorkerInvestigationConversationId(subject);
    const onReopened = jest.fn();
    const input = { ...subject, title: 'Coverage review', description: 'Same review' };

    await runFindOrCreateWorkerInvestigation(
      { ...input, workflowExecutionId: 'exec-1' },
      { conversationClient: workerClient }
    );
    const before = await countConversations();

    const result = await runFindOrCreateWorkerInvestigation(
      { ...input, workflowExecutionId: 'exec-2' },
      { conversationClient: workerClient, onReopened }
    );

    expect(result).toEqual({
      investigationConversationId: derivedId,
      created: false,
      reopened: false,
    });
    expect(await countConversations()).toBe(before);
    await new Promise(setImmediate);
    expect(onReopened).not.toHaveBeenCalled();
    expect((await workerClient.get(derivedId)).metadata?.workflow_execution_ids).toEqual([
      'exec-1',
      'exec-2',
    ]);
  });

  it('keeps one Investigation per Worker for the same subject', async () => {
    const { subjectId } = newSubject();
    const tuning = {
      spaceId: SPACE,
      workerId: SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID,
      subjectId,
    };
    const coverage = {
      spaceId: SPACE,
      workerId: SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID,
      subjectId,
    };

    const tuningResult = await runFindOrCreateWorkerInvestigation(
      { ...tuning, title: 'Tuning review' },
      { conversationClient: workerClient }
    );
    const coverageResult = await runFindOrCreateWorkerInvestigation(
      { ...coverage, title: 'Coverage review' },
      { conversationClient: workerClient }
    );

    expect(tuningResult.created).toBe(true);
    expect(coverageResult.created).toBe(true);
    expect(coverageResult.investigationConversationId).not.toBe(
      tuningResult.investigationConversationId
    );
  });

  it('does not reuse an Investigation at the derived id that another identity owns', async () => {
    const subject = newSubject();
    const derivedId = buildWorkerInvestigationConversationId(subject);
    const logger = loggingSystemMock.createLogger();

    // Someone else got there first: a public Investigation at the derived id, not the Worker's.
    const planted = await runFindOrCreateWorkerInvestigation(
      { ...subject, title: 'Planted', workflowExecutionId: 'exec-0' },
      { conversationClient: analystClient }
    );
    expect(planted.investigationConversationId).toBe(derivedId);
    const before = await countConversations();

    const result = await runFindOrCreateWorkerInvestigation(
      { ...subject, title: 'Tuning review', workflowExecutionId: 'exec-1' },
      { conversationClient: workerClient, logger }
    );

    expect(result.created).toBe(true);
    expect(result.reopened).toBe(false);
    expect(result.investigationConversationId).not.toBe(derivedId);
    expect(await countConversations()).toBe(before + 1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining(`${derivedId} exists but the Worker does not own it`)
    );
    // The planted one is untouched.
    expect((await analystClient.get(derivedId)).metadata?.workflow_execution_ids).toEqual([
      'exec-0',
    ]);
    const fresh = await workerClient.get(result.investigationConversationId);
    expect(fresh.title).toBe('Tuning review');
    expect(fresh.metadata?.workflow_execution_ids).toEqual(['exec-1']);
  });
});
