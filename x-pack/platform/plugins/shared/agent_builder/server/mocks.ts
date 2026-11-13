/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginSetup, AgentBuilderPluginStart } from './types';
import { createMockedExecutableTool, createToolRegistryMock } from './test_utils/tools';
import { createMockedAgentRegistry } from './test_utils/agents';
import { createFormatContextMock, createResolveContextMock } from './test_utils/attachments';
import { createToolHandlerContextMock } from './test_utils/runner';
import { createModelProviderMock } from './test_utils/model_provider';

export type { ToolHandlerContextMock } from './test_utils/runner';

export type AgentBuilderPluginSetupMock = jest.MockedObjectDeep<AgentBuilderPluginSetup>;

const createSetupContractMock = (): AgentBuilderPluginSetupMock => {
  return {
    agents: {
      register: jest.fn(),
      registerType: jest.fn(),
      registerAiIndexResolver: jest.fn(),
    },
    tools: {
      register: jest.fn(),
    },
    attachments: {
      registerType: jest.fn(),
    },
    renderers: {
      register: jest.fn(),
    },
    conversationEvents: {
      register: jest.fn(),
    },
    skills: {
      register: jest.fn(),
    },
    hooks: {
      register: jest.fn(),
      registerCycleHook: jest.fn(),
    },
    plugins: {
      register: jest.fn(),
    },
    conversationTemplates: {
      register: jest.fn(),
    },
    conversations: {
      enableUpdatedTrigger: jest.fn(),
      onConversationDeleted: jest.fn(),
    },
    callbacks: {
      registerConversationResolver: jest.fn(),
      registerOnBeforeNewConversation: jest.fn(),
      registerTransport: jest.fn(),
    },
    topSnippets: { numSnippets: 2, numWords: 750 },
  };
};

export type AgentBuilderPluginStartMock = jest.MockedObjectDeep<AgentBuilderPluginStart>;

const createStartContractMock = (): AgentBuilderPluginStartMock => {
  return {
    agents: {
      runAgent: jest.fn(),
      getRegistry: jest.fn().mockImplementation(() => createMockedAgentRegistry()),
      ensure: jest.fn(),
    },
    tools: {
      execute: jest.fn(),
      getRegistry: jest.fn().mockImplementation(() => createToolRegistryMock()),
    },
    skills: {
      getRegistry: jest.fn(),
      register: jest.fn(),
    },
    plugins: {
      getRegistry: jest.fn(),
    },
    execution: {
      executeAgent: jest.fn(),
      getExecution: jest.fn(),
      findExecutions: jest.fn(),
    },
    runtime: {
      createModelProvider: jest.fn(),
    },
    decisions: {
      decide: jest.fn().mockResolvedValue({ status: 'unavailable' }),
    },
    conversations: {
      getScopedClient: jest.fn().mockResolvedValue({
        get: jest.fn(),
        list: jest.fn(),
      }),
    },
    attachments: {
      getScopedClient: jest.fn().mockResolvedValue({
        create: jest.fn(),
        get: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
        list: jest.fn().mockResolvedValue({ results: [], total_token_estimate: 0 }),
      }),
    },
    conversationTemplates: {
      get: jest.fn(),
      list: jest.fn(),
    },
  };
};

export const agentBuilderMocks = {
  createSetup: createSetupContractMock,
  createStart: createStartContractMock,
  createTool: createMockedExecutableTool,
  attachments: {
    createFormatContextMock,
    createResolveContextMock,
  },
  tools: {
    createHandlerContext: createToolHandlerContextMock,
  },
  createModelProvider: createModelProviderMock,
};
