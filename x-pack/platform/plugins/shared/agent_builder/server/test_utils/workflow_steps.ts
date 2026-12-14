/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IUiSettingsClient, KibanaRequest } from '@kbn/core/server';
import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import type { AttachmentPublicClient } from '@kbn/agent-builder-server';
import type { AgentExecutionService } from '@kbn/agent-builder-server/execution';
import type { ConversationClient } from '../services/conversation';
import type { AgentRegistry } from '../services/agents';

interface CreateStepHandlerContextParams {
  input?: unknown;
  config?: Record<string, unknown>;
  stepType?: string;
  overrides?: Partial<StepHandlerContext>;
}

export const createStepHandlerContext = ({
  input = {},
  config = {},
  stepType = 'agentBuilder.conversation.custom',
  overrides = {},
}: CreateStepHandlerContextParams = {}): StepHandlerContext => {
  const context = {
    input,
    rawInput: input,
    config,
    contextManager: {
      getFakeRequest: jest.fn().mockReturnValue({} as KibanaRequest),
    },
    logger: {
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    },
    abortSignal: new AbortController().signal,
    stepId: 'test-step-id',
    stepType,
  } as unknown as StepHandlerContext;

  return {
    ...context,
    ...overrides,
  };
};

export const createWorkflowStepConversationClientMock = (
  overrides: Partial<{
    get: jest.Mock;
    bulkGet: jest.Mock;
    list: jest.Mock;
    search: jest.Mock;
    addAccessControlEntries: jest.Mock;
    removeAccessControlEntries: jest.Mock;
    patchMetadata: jest.Mock;
    create: jest.Mock;
    createThread: jest.Mock;
    exists: jest.Mock;
    addCustomEvents: jest.Mock;
  }> = {}
) => {
  const get = overrides.get ?? jest.fn();
  const bulkGet = overrides.bulkGet ?? jest.fn().mockResolvedValue(new Map());
  const list = overrides.list ?? jest.fn();
  const search = overrides.search ?? jest.fn();
  const addAccessControlEntries =
    overrides.addAccessControlEntries ?? jest.fn().mockResolvedValue({});
  const removeAccessControlEntries =
    overrides.removeAccessControlEntries ?? jest.fn().mockResolvedValue({});
  const patchMetadata = overrides.patchMetadata ?? jest.fn();
  const create = overrides.create ?? jest.fn();
  const createThread = overrides.createThread ?? jest.fn();
  const exists = overrides.exists ?? jest.fn().mockResolvedValue(false);
  const addCustomEvents = overrides.addCustomEvents ?? jest.fn().mockResolvedValue([]);
  const getConversationClient = jest.fn().mockResolvedValue({
    get,
    bulkGet,
    list,
    search,
    addAccessControlEntries,
    removeAccessControlEntries,
    patchMetadata,
    create,
    createThread,
    exists,
    addCustomEvents,
  } as unknown as ConversationClient);

  return {
    get,
    bulkGet,
    list,
    search,
    addAccessControlEntries,
    removeAccessControlEntries,
    patchMetadata,
    create,
    createThread,
    exists,
    addCustomEvents,
    getConversationClient,
  };
};

export const createWorkflowStepAgentRegistryMock = (
  overrides: Partial<{ get: jest.Mock }> = {}
) => {
  const get = overrides.get ?? jest.fn().mockResolvedValue({ id: 'elastic-default-agent' });
  const getAgentRegistry = jest.fn().mockResolvedValue({
    get,
  } as unknown as AgentRegistry);

  return { get, getAgentRegistry };
};

export const createWorkflowStepExecutionServiceMock = (
  overrides: Partial<{ maybeExecuteAgent: jest.Mock }> = {}
) => {
  const maybeExecuteAgent = overrides.maybeExecuteAgent ?? jest.fn();
  const getExecutionService = jest.fn().mockReturnValue({
    maybeExecuteAgent,
  } as unknown as AgentExecutionService);

  return { maybeExecuteAgent, getExecutionService };
};

/** A ui settings client whose every setting reads as `value`. */
export const createWorkflowStepUiSettingsClientMock = (value: unknown = true) => {
  const get = jest.fn().mockResolvedValue(value);
  const getUiSettingsClient = jest.fn().mockResolvedValue({ get } as unknown as IUiSettingsClient);

  return { get, getUiSettingsClient };
};

export const createWorkflowStepAttachmentClientMock = (
  overrides: Partial<{
    create: jest.Mock;
    get: jest.Mock;
    update: jest.Mock;
    delete: jest.Mock;
    list: jest.Mock;
  }> = {}
) => {
  const create = overrides.create ?? jest.fn();
  const get = overrides.get ?? jest.fn();
  const update = overrides.update ?? jest.fn();
  const del = overrides.delete ?? jest.fn();
  const list = overrides.list ?? jest.fn();
  const getAttachmentClient = jest.fn().mockResolvedValue({
    create,
    get,
    update,
    delete: del,
    list,
  } as unknown as AttachmentPublicClient);

  return { create, get, update, delete: del, list, getAttachmentClient };
};
