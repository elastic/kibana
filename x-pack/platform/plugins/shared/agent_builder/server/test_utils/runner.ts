/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MockedLogger } from '@kbn/logging-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import {
  elasticsearchServiceMock,
  httpServerMock,
  httpServiceMock,
  savedObjectsServiceMock,
  securityServiceMock,
  uiSettingsServiceMock,
} from '@kbn/core/server/mocks';
import { spacesMock } from '@kbn/spaces-plugin/server/mocks';
import { actionsMock } from '@kbn/actions-plugin/server/mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import type { KibanaRequest } from '@kbn/core-http-server';
import type {
  AgentHandlerContext,
  HooksServiceStart,
  ScopedRunner,
  ToolProvider,
  ToolRegistry,
  WritableToolResultStore,
} from '@kbn/agent-builder-server';
import type {
  ConversationEventTypesService,
  ConversationStateManager,
  PluginsService,
  ConnectorSkillsService,
  ContextEngineService,
  PromptManager,
  SkillsService,
  ToolManager,
  ToolScope,
  ToolPromptManager,
  ToolStateManager,
  WritableSkillsStore,
  SkillLoadLog,
  SkillLoadRecorder,
} from '@kbn/agent-builder-server/runner';
import type { AttachmentsService } from '@kbn/agent-builder-server/runner/attachments_service';
import type { ToolHandlerContext } from '@kbn/agent-builder-server/tools/handler';
import type { AttachmentStateManager } from '@kbn/agent-builder-server/attachments';
import { AgentExecutionMode, type ConversationTemplate } from '@kbn/agent-builder-common';
import type { AttachmentServiceStart } from '../services/attachments';
import type { ConversationTemplatesServiceStart } from '../services/conversation/templates';
import type { CreateRunnerDeps, CreateScopedRunnerDeps } from '../services/execution/runner/runner';
import type { ModelProviderFactoryMock, ModelProviderMock } from './model_provider';
import { createModelProviderFactoryMock, createModelProviderMock } from './model_provider';
import type { ToolsServiceStartMock } from './tools';
import { createToolsServiceStartMock } from './tools';
import type { AgentsServiceStartMock } from './agents';
import { createAgentsServiceStartMock } from './agents';
import { createConversationServiceMock } from './conversations';
import type { SkillRegistry, SkillServiceStart } from '../services/skills';
import type { PluginsServiceStart } from '../services/plugins/plugin_service';
import type { DeploymentInfo } from '../utils/deployment_info';

export const createDeploymentInfoMock = (): DeploymentInfo => ({
  environment: 'self_managed',
  version: '9.3.0',
  airgapped: false,
});

export type ToolResultStoreMock = jest.Mocked<WritableToolResultStore>;
export type SkillsStoreMock = jest.Mocked<WritableSkillsStore>;
export type SkillLoadLogMock = jest.Mocked<SkillLoadLog>;
export type SkillLoadRecorderMock = jest.Mocked<SkillLoadRecorder>;
export type SkillRegistryMock = jest.Mocked<SkillRegistry>;
export type AttachmentsServiceStartMock = jest.Mocked<AttachmentServiceStart>;
export type ToolProviderMock = jest.Mocked<ToolProvider>;
export type ToolRegistryMock = jest.Mocked<ToolRegistry>;
export type AttachmentsServiceMock = jest.Mocked<AttachmentsService>;
export type AttachmentStateManagerMock = jest.Mocked<AttachmentStateManager>;
export type PromptManagerMock = jest.Mocked<PromptManager>;
export type StateManagerMock = jest.Mocked<ConversationStateManager>;
export type SkillsServiceMock = jest.Mocked<SkillsService>;
export type ToolManagerMock = jest.Mocked<ToolManager>;
export type ToolScopeMock = jest.Mocked<ToolScope>;
export type ToolPromptManagerMock = jest.Mocked<ToolPromptManager>;
export type ToolStateManagerMock = jest.Mocked<ToolStateManager>;
export type SkillServiceStartMock = jest.Mocked<SkillServiceStart>;
export type PluginsServiceStartMock = jest.Mocked<PluginsServiceStart>;
export type PluginsServiceMock = jest.Mocked<PluginsService>;
export type ConnectorSkillsServiceMock = jest.Mocked<ConnectorSkillsService>;
export type ContextEngineServiceMock = jest.Mocked<ContextEngineService>;

export const createToolProviderMock = (): ToolProviderMock => {
  return {
    has: jest.fn(),
    get: jest.fn(),
    list: jest.fn(),
  };
};

export const createInMemoryConversationTemplates = (
  templates: ConversationTemplate[] = []
): ConversationTemplatesServiceStart => {
  const byId = new Map(templates.map((t) => [t.id, t]));
  return {
    get: async (id) => byId.get(id),
    getMany: async (ids) => {
      const result = new Map<string, ConversationTemplate>();
      for (const id of ids) {
        const t = byId.get(id);
        if (t) result.set(id, t);
      }
      return result;
    },
    list: async () => [...byId.values()],
  };
};

export const createToolRegistryMock = (): ToolRegistryMock => {
  return {
    has: jest.fn(),
    get: jest.fn(),
    list: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    execute: jest.fn(),
  };
};

const createEmptyVolumeMock = () => ({
  id: 'mock',
  get: jest.fn(),
  list: jest.fn().mockResolvedValue([]),
  glob: jest.fn().mockResolvedValue([]),
  exists: jest.fn().mockResolvedValue(false),
});

export const createToolResultStoreMock = (): ToolResultStoreMock => {
  return {
    has: jest.fn(),
    get: jest.fn(),
    add: jest.fn(),
    asReadonly: jest.fn(),
    getVolume: jest.fn().mockReturnValue(createEmptyVolumeMock()),
    getEntry: jest.fn().mockResolvedValue(undefined),
    getEntryByResultId: jest.fn().mockResolvedValue(undefined),
    listEntries: jest.fn().mockResolvedValue([]),
    entryExists: jest.fn().mockResolvedValue(false),
  } as unknown as ToolResultStoreMock;
};

export const createSkillLoadRecorderMock = (): SkillLoadRecorderMock => ({
  record: jest.fn(),
});

export const createSkillLoadLogMock = (): SkillLoadLogMock => ({
  record: jest.fn(),
  forToolCall: jest.fn().mockImplementation(() => createSkillLoadRecorderMock()),
  drain: jest.fn().mockReturnValue([]),
});

export const createSkillsStoreMock = (): SkillsStoreMock => {
  return {
    has: jest.fn(),
    get: jest.fn(),
    add: jest.fn(),
    delete: jest.fn(),
    asReadonly: jest.fn(),
    getVolume: jest.fn().mockReturnValue(createEmptyVolumeMock()),
    getEntry: jest.fn().mockResolvedValue(undefined),
    listEntries: jest.fn().mockResolvedValue([]),
    entryExists: jest.fn().mockResolvedValue(false),
  } as unknown as SkillsStoreMock;
};

export const createAttachmentsServiceStartMock = (): AttachmentsServiceStartMock => {
  return {
    validateAttachmentInputs: jest.fn(),
    getTypeDefinition: jest.fn(),
    getRegisteredTypeIds: jest.fn(),
    createStateManager: jest.fn(),
    mergeAttachmentInputs: jest.fn(),
  };
};

export const createAttachmentsService = (): AttachmentsServiceMock => {
  return {
    getTypeDefinition: jest.fn(),
    convertAttachmentTool: jest.fn(),
    getRegisteredTypeIds: jest.fn(),
  };
};

export const createPromptManagerMock = (): PromptManagerMock => {
  return {
    set: jest.fn(),
    get: jest.fn(),
    delete: jest.fn(),
    dump: jest.fn(),
    getConfirmationStatus: jest.fn(),
    getAuthorizationStatus: jest.fn(),
    clear: jest.fn(),
    forTool: jest.fn(),
  };
};

export const createSkillsServiceMock = (): SkillsServiceMock => {
  return {
    list: jest.fn().mockResolvedValue([]),
    get: jest.fn().mockResolvedValue(undefined),
    bulkGet: jest.fn().mockResolvedValue(new Map()),
    convertSkillTool: jest.fn(),
  };
};

export const createToolManagerMock = (): ToolManagerMock => {
  return {
    setEventEmitter: jest.fn(),
    setMaxToolResultTokens: jest.fn(),
    addTools: jest.fn(),
    list: jest.fn(),
    getToolIdMapping: jest.fn(),
    resolveToolId: jest.fn((toolName: string) => toolName),
    getToolMeta: jest.fn(),
    getExecutable: jest.fn(),
    hasExecutableTool: jest.fn().mockReturnValue(false),
    syncDynamicTools: jest.fn(),
    getSummarizer: jest.fn(),
    getDynamicTool: jest.fn(),
    hasDynamicTool: jest.fn().mockReturnValue(false),
    listDynamicTools: jest.fn().mockReturnValue([]),
  };
};

export const createToolScopeMock = (): ToolScopeMock => {
  return {
    resolveToolId: jest.fn((toolName: string) => toolName),
    getSchema: jest.fn(),
    execute: jest.fn(),
  };
};

export const createStateManagerMock = (): StateManagerMock => {
  return {
    getToolStateManager: jest.fn(),
  };
};

export const createSkillServiceStartMock = (): SkillServiceStartMock => {
  return {
    getRegistry: jest.fn().mockResolvedValue(createSkillRegistryMock()),
    registerSkill: jest.fn().mockResolvedValue(undefined),
  };
};

export const createPluginsServiceStartMock = (): PluginsServiceStartMock => {
  return {
    getRegistry: jest.fn(),
    installPlugin: jest.fn(),
    deletePlugin: jest.fn(),
  };
};

export const createPluginsServiceMock = (): PluginsServiceMock => {
  return {
    resolveSkillIds: jest.fn().mockResolvedValue([]),
  };
};

export const createConnectorSkillsServiceMock = (): ConnectorSkillsServiceMock => {
  return {
    resolveSkillIds: jest.fn().mockResolvedValue([]),
  };
};

export const createContextEngineServiceMock = (): ContextEngineServiceMock => {
  return {
    isAvailable: jest.fn().mockReturnValue(false),
    recall: jest.fn().mockResolvedValue([]),
    remember: jest.fn().mockResolvedValue({ id: 'memory-id' }),
    forget: jest.fn().mockResolvedValue([]),
  };
};

export const createSkillRegistryMock = (): SkillRegistryMock => {
  return {
    has: jest.fn().mockResolvedValue(false),
    get: jest.fn(),
    bulkGet: jest.fn().mockResolvedValue(new Map()),
    list: jest.fn().mockResolvedValue([]),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  };
};

export const createAttachmentStateManagerMock = (): AttachmentStateManagerMock => {
  const mock: AttachmentStateManagerMock = {
    get: jest.fn(),
    getAttachmentRecord: jest.fn(),
    getActive: jest.fn().mockReturnValue([]),
    getAll: jest.fn(),
    getParentConversationAttachmentRecord: jest.fn(),
    getParentConversationAttachments: jest.fn().mockReturnValue([]),
    getDiff: jest.fn(),
    add: jest.fn(),
    update: jest.fn(),
    updateOrigin: jest.fn().mockResolvedValue(true),
    delete: jest.fn(),
    restore: jest.fn(),
    permanentDelete: jest.fn(),
    rename: jest.fn(),
    drainChanges: jest.fn().mockReturnValue([]),
    forToolCall: jest.fn(),
    clearChanges: jest.fn(),
    resolveRefs: jest.fn(),
    evaluateStalenessForActiveAttachments: jest.fn(),
    getTotalTokenEstimate: jest.fn(),
    hasChanges: jest.fn(),
    markClean: jest.fn(),
  };
  mock.forToolCall.mockReturnValue(mock);
  return mock;
};

export const createToolPromptManagerMock = (): ToolPromptManagerMock => {
  return {
    checkConfirmationStatus: jest.fn(),
    checkAuthorizationStatus: jest.fn(),
    askForConfirmation: jest.fn(),
    askForAuthorization: jest.fn(),
  };
};

export const createToolStateManagerMock = (): ToolStateManagerMock => {
  return {
    getState: jest.fn(),
    setState: jest.fn(),
  };
};

export interface CreateScopedRunnerDepsMock extends CreateScopedRunnerDeps {
  elasticsearch: ReturnType<typeof elasticsearchServiceMock.createStart>;
  security: ReturnType<typeof securityServiceMock.createStart>;
  modelProvider: ModelProviderMock;
  toolsService: ToolsServiceStartMock;
  agentsService: AgentsServiceStartMock;
  promptManager: PromptManagerMock;
  logger: MockedLogger;
  request: KibanaRequest;
  toolManager: ToolManagerMock;
  skillServiceStart: SkillServiceStartMock;
  pluginsServiceStart: PluginsServiceStartMock;
}

export interface CreateRunnerDepsMock extends CreateRunnerDeps {
  elasticsearch: ReturnType<typeof elasticsearchServiceMock.createStart>;
  security: ReturnType<typeof securityServiceMock.createStart>;
  modelProviderFactory: ModelProviderFactoryMock;
  toolsService: ToolsServiceStartMock;
  agentsService: AgentsServiceStartMock;
  logger: MockedLogger;
  skillServiceStart: SkillServiceStartMock;
  pluginsServiceStart: PluginsServiceStartMock;
  toolManager: ToolManagerMock;
}

export interface AgentHandlerContextMock extends AgentHandlerContext {
  toolProvider: ToolProviderMock;
  toolRegistry: ToolRegistryMock;
  resultStore: ToolResultStoreMock;
  skillsStore: SkillsStoreMock;
  skillLoads: SkillLoadLogMock;
  attachments: AttachmentsServiceMock;
  skills: SkillsServiceMock;
  plugins: PluginsServiceMock;
  connectorSkills: ConnectorSkillsServiceMock;
  contextEngine: ContextEngineServiceMock;
  toolManager: ToolManagerMock;
  conversationEvents: jest.Mocked<ConversationEventTypesService>;
}

export const createConversationEventTypesServiceMock =
  (): jest.Mocked<ConversationEventTypesService> => ({
    getDefinition: jest.fn(),
    list: jest.fn(() => []),
  });

export const createAgentHandlerContextMock = (): AgentHandlerContextMock => {
  return {
    request: httpServerMock.createKibanaRequest(),
    spaceId: 'default',
    deployment: createDeploymentInfoMock(),
    esClient: elasticsearchServiceMock.createScopedClusterClient(),
    selfClient: httpServiceMock.createStartContract().selfClient,
    savedObjectsClient: savedObjectsServiceMock.createStartContract().getScopedClient({} as any),
    modelProvider: createModelProviderMock(),
    toolProvider: createToolProviderMock(),
    toolRegistry: createToolRegistryMock(),
    runner: createScopedRunnerMock(),
    attachments: createAttachmentsService(),
    renderers: { getRegisteredRenderers: () => [], getRenderer: () => undefined },
    conversationEvents: createConversationEventTypesServiceMock(),
    resultStore: createToolResultStoreMock(),
    skillsStore: createSkillsStoreMock(),
    skillLoads: createSkillLoadLogMock(),
    attachmentStateManager: createAttachmentStateManagerMock(),
    events: {
      emit: jest.fn(),
    },
    logger: loggerMock.create(),
    promptManager: createPromptManagerMock(),
    stateManager: createStateManagerMock(),
    hooks: createHooksServiceStartMock(),
    filesystemService: {
      getFilesystem: jest.fn(),
      flush: jest.fn().mockResolvedValue(undefined),
    },
    bashService: undefined,
    skills: createSkillsServiceMock(),
    plugins: createPluginsServiceMock(),
    connectorSkills: createConnectorSkillsServiceMock(),
    contextEngine: createContextEngineServiceMock(),
    conversationTemplates: createInMemoryConversationTemplates(),
    toolManager: createToolManagerMock(),
    experimentalFeatures: {
      skills: false,
      memoryTools: false,
      sml: false,
      relevantSkills: false,
      backgroundWake: false,
      bash: false,
      apiDiscovery: false,
    },
    subAgentExecutor: {
      executeSubAgent: jest.fn(),
      createSubAgent: jest.fn(),
      sendToSubAgent: jest.fn(),
      getExecution: jest.fn(),
    },
    agentRegistry: {
      has: jest.fn().mockResolvedValue(false),
      get: jest.fn(),
      list: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
      update: jest.fn(),
      setServiceAccount: jest.fn(),
      delete: jest.fn().mockResolvedValue(false),
    },
    conversationClient: {
      exists: jest.fn().mockResolvedValue(false),
      getWithVersion: jest.fn(),
      peekVersion: jest.fn(),
      getUser: jest.fn().mockReturnValue({ id: 'user-1', username: 'alice' }),
      patchMetadata: jest.fn().mockResolvedValue({ changedFields: [] }),
    },
    executionMode: AgentExecutionMode.conversation,
    interactivity: { enabled: true },
    parentExecutionId: undefined,
    conversationAccess: 'readWrite',
  };
};

export interface ToolHandlerContextMock extends ToolHandlerContext {
  toolProvider: ToolProviderMock;
  resultStore: ToolResultStoreMock;
  skillsStore: SkillsStoreMock;
  skillLoads: SkillLoadRecorderMock;
  attachments: AttachmentStateManagerMock;
  prompts: ToolPromptManagerMock;
  stateManager: ToolStateManagerMock;
  skills: SkillsServiceMock;
  toolManager: ToolManagerMock;
  toolScope: ToolScopeMock;
  savedObjectsClient: ReturnType<
    ReturnType<typeof savedObjectsServiceMock.createStartContract>['getScopedClient']
  >;
}

export const createToolHandlerContextMock = (): ToolHandlerContextMock => {
  return {
    callContext: {
      toolId: 'toolId',
      toolCallId: 'toolCallId',
      callSource: 'agent',
    },
    request: httpServerMock.createKibanaRequest(),
    spaceId: 'default',
    esClient: elasticsearchServiceMock.createScopedClusterClient(),
    modelProvider: createModelProviderMock(),
    toolProvider: createToolProviderMock(),
    runner: createScopedRunnerMock(),
    resultStore: createToolResultStoreMock(),
    skillsStore: createSkillsStoreMock(),
    skillLoads: createSkillLoadRecorderMock(),
    events: {
      reportProgress: jest.fn(),
      sendUiEvent: jest.fn(),
    },
    logger: loggerMock.create(),
    prompts: createToolPromptManagerMock(),
    stateManager: createToolStateManagerMock(),
    attachments: createAttachmentStateManagerMock(),
    skills: createSkillsServiceMock(),
    toolManager: createToolManagerMock(),
    toolScope: createToolScopeMock(),
    savedObjectsClient: savedObjectsServiceMock.createStartContract().getScopedClient({} as any),
    runContext: { runId: 'mock-run-id', stack: [] },
    experimentalFeatures: {
      skills: false,
      memoryTools: false,
      sml: false,
      relevantSkills: false,
      backgroundWake: false,
      bash: false,
      apiDiscovery: false,
    },
    executionMode: AgentExecutionMode.conversation,
    interactivity: { enabled: true },
    parentExecutionId: undefined,
  };
};

export const createScopedRunnerMock = (): jest.Mocked<ScopedRunner> => {
  return {
    runTool: jest.fn(),
    runInternalTool: jest.fn(),
    runAgent: jest.fn(),
  };
};

export const createHooksServiceStartMock = (): jest.Mocked<HooksServiceStart> => {
  return {
    run: jest.fn(async (_event: any, context: any) => context),
    listCycleHooks: jest.fn(() => []),
  };
};

/** The core mock leaves the global client undefined; runs read one global setting through it. */
const createUiSettingsStartMock = () => {
  const uiSettings = uiSettingsServiceMock.createStartContract();
  uiSettings.globalAsScopedToClient.mockReturnValue(uiSettingsServiceMock.createClient());
  return uiSettings;
};

export const createScopedRunnerDepsMock = (): CreateScopedRunnerDepsMock => {
  return {
    elasticsearch: elasticsearchServiceMock.createStart(),
    http: httpServiceMock.createStartContract(),
    security: securityServiceMock.createStart(),
    savedObjects: savedObjectsServiceMock.createStartContract(),
    uiSettings: createUiSettingsStartMock(),
    deductiveRegister: false,
    deploymentInfo: createDeploymentInfoMock(),
    spaces: spacesMock.createStart(),
    actions: actionsMock.createStart(),
    licensing: licensingMock.createStart(),
    modelProvider: createModelProviderMock(),
    toolsService: createToolsServiceStartMock(),
    agentsService: createAgentsServiceStartMock(),
    conversationService: createConversationServiceMock(),
    logger: loggerMock.create(),
    request: httpServerMock.createKibanaRequest(),
    resultStore: createToolResultStoreMock(),
    skillsStore: createSkillsStoreMock(),
    skillLoads: createSkillLoadLogMock(),
    attachmentStateManager: createAttachmentStateManagerMock(),
    attachmentsService: createAttachmentsServiceStartMock(),
    renderersService: { getRegisteredRenderers: () => [], getRenderer: () => undefined },
    conversationEventsService: createConversationEventTypesServiceMock(),
    conversationTemplates: createInMemoryConversationTemplates(),
    promptManager: createPromptManagerMock(),
    stateManager: createStateManagerMock(),
    hooks: createHooksServiceStartMock(),
    skillServiceStart: createSkillServiceStartMock(),
    pluginsServiceStart: createPluginsServiceStartMock(),
    toolManager: createToolManagerMock(),
    experimentalFeatures: {
      skills: false,
      memoryTools: false,
      sml: false,
      relevantSkills: false,
      backgroundWake: false,
      bash: false,
      apiDiscovery: false,
    },
    subAgentExecutor: {
      executeSubAgent: jest.fn(),
      createSubAgent: jest.fn(),
      sendToSubAgent: jest.fn(),
      getExecution: jest.fn(),
    },
    getExecutionService: jest.fn(),
    executionMode: AgentExecutionMode.conversation,
    interactivity: { enabled: true },
    parentExecutionId: undefined,
    conversationAccess: 'readWrite',
  };
};

export const createRunnerDepsMock = (): CreateRunnerDepsMock => {
  return {
    elasticsearch: elasticsearchServiceMock.createStart(),
    http: httpServiceMock.createStartContract(),
    security: securityServiceMock.createStart(),
    savedObjects: savedObjectsServiceMock.createStartContract(),
    uiSettings: createUiSettingsStartMock(),
    deductiveRegister: false,
    deploymentInfo: createDeploymentInfoMock(),
    spaces: spacesMock.createStart(),
    actions: actionsMock.createStart(),
    licensing: licensingMock.createStart(),
    modelProviderFactory: createModelProviderFactoryMock(),
    toolsService: createToolsServiceStartMock(),
    agentsService: createAgentsServiceStartMock(),
    conversationService: createConversationServiceMock(),
    logger: loggerMock.create(),
    attachmentsService: createAttachmentsServiceStartMock(),
    renderersService: { getRegisteredRenderers: () => [], getRenderer: () => undefined },
    conversationEventsService: createConversationEventTypesServiceMock(),
    conversationTemplates: createInMemoryConversationTemplates(),
    hooks: createHooksServiceStartMock(),
    skillServiceStart: createSkillServiceStartMock(),
    pluginsServiceStart: createPluginsServiceStartMock(),
    toolManager: createToolManagerMock(),
    getExecutionService: jest.fn(),
  };
};
