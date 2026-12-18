/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject, EMPTY } from 'rxjs';
import type {
  AgentsServiceStartContract,
  AttachmentServiceStartContract,
  ConversationsServiceStartContract,
  ConversationEventsServiceStartContract,
  ConversationTemplateServiceStartContract,
  RendererServiceStartContract,
  ToolServiceStartContract,
} from '@kbn/agent-builder-browser';
import type {
  AgentBuilderPluginSetup,
  AgentBuilderPluginStart,
  ConversationSidebarRef,
} from './types';
import type { OpenConversationSidebarOptions } from './sidebar/types';

const createSetupContractMock = (): jest.Mocked<AgentBuilderPluginSetup> => {
  return {};
};

export type AgentsServiceStartContractMock = jest.Mocked<AgentsServiceStartContract>;
export type AttachmentServiceStartContractMock = jest.Mocked<AttachmentServiceStartContract>;
export type ConversationTemplateServiceStartContractMock =
  jest.Mocked<ConversationTemplateServiceStartContract>;
export type RendererServiceStartContractMock = jest.Mocked<RendererServiceStartContract>;
export type ConversationEventsServiceStartContractMock =
  jest.Mocked<ConversationEventsServiceStartContract>;
export type ConversationsServiceStartContractMock = jest.Mocked<ConversationsServiceStartContract>;
export type ToolServiceStartContractMock = jest.Mocked<ToolServiceStartContract>;

export type AgentBuilderPluginStartMock = jest.Mocked<AgentBuilderPluginStart> & {
  agents: AgentsServiceStartContractMock;
  attachments: AttachmentServiceStartContractMock;
  conversationTemplates: ConversationTemplateServiceStartContractMock;
  renderers: RendererServiceStartContractMock;
  conversationEvents: ConversationEventsServiceStartContractMock;
  tools: ToolServiceStartContractMock;
};

const createAgentStartMock = (): AgentsServiceStartContractMock => {
  return {
    list: jest.fn(),
    get: jest.fn(),
    addSkillToAgent: jest.fn(),
    addConnectorToAgent: jest.fn(),
    removeConnectorFromAgent: jest.fn(),
  };
};

const createAttachmentStartMock = (): AttachmentServiceStartContractMock => {
  return {
    addAttachmentType: jest.fn(),
    getAttachmentUiDefinition: jest.fn(),
    getClient: jest.fn(() => ({
      create: jest.fn(),
      get: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      list: jest.fn().mockResolvedValue({ results: [], total_token_estimate: 0 }),
    })),
  };
};

const createConversationTemplatesStartMock = (): ConversationTemplateServiceStartContractMock => {
  return {
    registerTab: jest.fn(),
    getTab: jest.fn(),
    registerTemplateUIDefinition: jest.fn(),
    getTemplateUIDefinition: jest.fn(),
  };
};

const createRendererStartMock = (): RendererServiceStartContractMock => {
  return {
    register: jest.fn(),
    getRendererUiDefinition: jest.fn(),
    hasRenderer: jest.fn(),
  };
};

const createConversationEventsStartMock = (): ConversationEventsServiceStartContractMock => {
  return {
    register: jest.fn(),
    getUiDefinition: jest.fn(),
    has: jest.fn(),
    list: jest.fn().mockReturnValue([]),
  };
};

const createToolStartMock = (): ToolServiceStartContractMock => {
  return {
    get: jest.fn(),
    list: jest.fn(),
    execute: jest.fn(),
    listWorkflows: jest.fn(),
  };
};

const createConversationsStartMock = (): ConversationsServiceStartContractMock => {
  return { addEvents: jest.fn() };
};

const createStartContractMock = (): AgentBuilderPluginStartMock => {
  return {
    agents: createAgentStartMock(),
    attachments: createAttachmentStartMock(),
    conversationTemplates: createConversationTemplatesStartMock(),
    renderers: createRendererStartMock(),
    conversationEvents: createConversationEventsStartMock(),
    tools: createToolStartMock(),
    conversations: createConversationsStartMock(),
    hostedApps: { register: jest.fn() },
    events: {
      chat$: EMPTY,
      getChatEvents$: jest.fn().mockReturnValue(EMPTY),
      ui: {
        activeConversation$: new BehaviorSubject(null),
      },
    },
    setChatConfig: jest.fn(),
    clearChatConfig: jest.fn(),
    toggleChat: jest.fn(),
    openChat: jest.fn().mockImplementation((options: OpenConversationSidebarOptions) => {
      const mockSidebarRef: ConversationSidebarRef = {
        close: jest.fn(),
      };
      return {
        chatRef: mockSidebarRef,
      };
    }),
    addAttachment: jest.fn(),
    openConversationDetails: jest.fn().mockResolvedValue(jest.fn()),
    removeAttachment: jest.fn(),
    updateAttachmentOrigin: jest.fn(),
    getAgentBuilderAccess: jest.fn().mockResolvedValue({
      hasRequiredLicense: true,
      hasLlmConnector: true,
    }),
    EmbeddableConversation: () => null,
    EmbeddableConversationInput: () => null,
  };
};

export const agentBuilderMocks = {
  createSetup: createSetupContractMock,
  createStart: createStartContractMock,
};
