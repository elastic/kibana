/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { AgentExecutionMode } from '@kbn/agent-builder-common';
import type { AgentHandlerContext } from '@kbn/agent-builder-server';
import { resolveAllowedSubagents } from '../../../agents/utils/resolve_allowed_subagents';
import { registerInternalTools, type RegisterInternalToolsParams } from './register_internal_tools';
import { createSubagentTool } from './run_subagent';
import { createSendMessageTool } from './send_message';
import { createExecuteDynamicTool } from './execute_dynamic_tool';
import { createRecallTool } from './recall';
import { createRememberTool } from './remember';
import { createForgetTool } from './forget';
import type { ResolvedCapabilities } from '../types';

jest.mock('../../../agents/utils/resolve_allowed_subagents', () => ({
  resolveAllowedSubagents: jest.fn(),
}));
jest.mock('../utils/select_tools', () => ({
  builtinToolToExecutable: ({ tool }: { tool: { id: string } }) => ({ id: tool.id }),
}));
jest.mock('./run_subagent', () => ({
  createSubagentTool: jest.fn(() => ({ id: 'run_subagent' })),
}));
jest.mock('./send_message', () => ({
  createSendMessageTool: jest.fn(() => ({ id: 'send_message_to_agent' })),
}));
jest.mock('./sleep', () => ({ createSleepTool: () => ({ id: 'sleep' }) }));
jest.mock('./read_file', () => ({ createReadFileTool: () => ({ id: 'read_file' }) }));
jest.mock('./list_files', () => ({ createListFilesTool: () => ({ id: 'list_files' }) }));
jest.mock('./bash', () => ({ createBashTool: () => ({ id: 'bash' }) }));
jest.mock('./ask_user_question', () => ({
  createAskUserQuestionTool: () => ({ id: 'ask_user_question' }),
}));
jest.mock('./load_skill', () => ({ createLoadSkillTool: () => ({ id: 'load_skill' }) }));
jest.mock('./search_relevant_skills', () => ({
  createSearchRelevantSkillsTool: () => ({ id: 'search_relevant_skills' }),
}));
jest.mock('./execute_dynamic_tool', () => ({
  createExecuteDynamicTool: jest.fn(() => ({ id: 'execute_dynamic_tool' })),
}));
jest.mock('./recall', () => ({
  createRecallTool: jest.fn(() => ({ id: 'recall' })),
}));
jest.mock('./remember', () => ({
  createRememberTool: jest.fn(() => ({ id: 'remember' })),
}));
jest.mock('./forget', () => ({
  createForgetTool: jest.fn(() => ({ id: 'forget' })),
}));
jest.mock('./api', () => ({
  createDiscoverApisTool: () => ({ id: 'discover_apis' }),
  createDescribeApiTool: () => ({ id: 'describe_api' }),
  createDescribeApiTypeTool: () => ({ id: 'describe_api_type' }),
  createExecuteApiTool: () => ({ id: 'execute_api' }),
}));

const SUBAGENT_TOOL_IDS = ['run_subagent', 'send_message_to_agent', 'sleep'];

const resolveAllowedSubagentsMock = resolveAllowedSubagents as jest.MockedFunction<
  typeof resolveAllowedSubagents
>;

const createContext = (overrides: Record<string, unknown> = {}) => {
  const toolManager = { addTools: jest.fn() };
  const context = {
    toolManager,
    runner: {},
    logger: loggerMock.create(),
    modelProvider: {},
    experimentalFeatures: {
      skills: false,
      memoryTools: false,
      sml: false,
      relevantSkills: false,
      backgroundWake: false,
      bash: false,
      apiDiscovery: false,
      dynamicTools: false,
    },
    executionMode: AgentExecutionMode.conversation,
    interactivity: { enabled: false },
    defaultModel: { connectorId: 'connector-1' },
    subAgentExecutor: {},
    agentRegistry: {},
    filesystemService: {},
    bashService: undefined,
    selfClient: {},
    parentExecutionId: undefined,
    conversationAccess: 'readWrite',
    ...overrides,
  } as unknown as AgentHandlerContext;
  return { context, toolManager };
};

const defaultCapabilities: ResolvedCapabilities = {
  attachmentTools: true,
  apiTools: true,
  bashTool: true,
};

const register = async (
  context: AgentHandlerContext,
  subagentIds: string[] = ['other-agent'],
  overrides: Record<string, unknown> = {}
) => {
  const params = {
    context,
    agentId: 'agent-1',
    executionId: 'exec-1',
    backgroundExecutionService: {},
    filteredSkills: [],
    relevantSkillsEnabled: false,
    memoryToolsEnabled: false,
    subagentTracker: {},
    conversationExists: jest.fn(),
    agentConfiguration: { subagent_ids: subagentIds },
    capabilities: defaultCapabilities,
    ...overrides,
  } as unknown as RegisterInternalToolsParams;
  await registerInternalTools(params);
};

const addedToolIds = (toolManager: { addTools: jest.Mock }): string[] =>
  toolManager.addTools.mock.calls[0][0].tools.map((tool: { id: string }) => tool.id);

describe('registerInternalTools - subagents', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resolveAllowedSubagentsMock.mockResolvedValue([
      { id: 'other-agent', description: 'Other agent' },
    ]);
  });

  it('registers the subagent tools when the agent has an allowlist', async () => {
    const { context, toolManager } = createContext();

    await register(context);

    expect(addedToolIds(toolManager)).toEqual(expect.arrayContaining(SUBAGENT_TOOL_IDS));
  });

  it('does not register the subagent tools when the allowlist resolves empty', async () => {
    resolveAllowedSubagentsMock.mockResolvedValue([]);
    const { context, toolManager } = createContext();

    await register(context, []);

    expect(addedToolIds(toolManager)).not.toEqual(expect.arrayContaining(['run_subagent']));
  });

  it('does not register the subagent tools for nested runs', async () => {
    const { context, toolManager } = createContext({ parentExecutionId: 'parent-exec' });

    await register(context);

    expect(addedToolIds(toolManager)).not.toEqual(expect.arrayContaining(['run_subagent']));
  });

  it('does not register the subagent tools in a thread', async () => {
    const { context, toolManager } = createContext();

    await register(context, ['other-agent'], { isThread: true });

    expect(addedToolIds(toolManager)).not.toEqual(expect.arrayContaining(['run_subagent']));
  });

  it('does not register the subagent tools in standalone mode', async () => {
    const { context, toolManager } = createContext({
      executionMode: AgentExecutionMode.standalone,
    });

    await register(context);

    expect(addedToolIds(toolManager)).not.toEqual(expect.arrayContaining(['run_subagent']));
  });

  it('registers only a transient-only run_subagent when the run stores nothing', async () => {
    const { context, toolManager } = createContext({ conversationAccess: 'none' });

    await register(context);

    const ids = addedToolIds(toolManager);
    expect(ids).toContain('run_subagent');
    expect(ids).not.toContain('send_message_to_agent');
    expect(ids).not.toContain('sleep');
    expect(createSubagentTool).toHaveBeenCalledWith(
      expect.objectContaining({ transientOnly: true })
    );
  });

  it('registers the full sub-agent tool set when the run stores its conversation', async () => {
    const { context } = createContext();

    await register(context);

    expect(createSubagentTool).toHaveBeenCalledWith(
      expect.objectContaining({ transientOnly: false })
    );
  });

  it("hands the parent's model source to run_subagent and send_message", async () => {
    const { context } = createContext({ defaultModel: { featureId: 'parent_feature' } });

    await register(context);

    expect(createSubagentTool).toHaveBeenCalledWith(
      expect.objectContaining({ parentModel: { featureId: 'parent_feature' } })
    );
    expect(createSendMessageTool).toHaveBeenCalledWith(
      expect.objectContaining({ parentModel: { featureId: 'parent_feature' } })
    );
  });

  it.each([true, false])(
    'passes the API discovery setting (%s) to run_subagent',
    async (apiDiscovery) => {
      const { context } = createContext({ experimentalFeatures: { apiDiscovery } });

      await register(context);

      expect(createSubagentTool).toHaveBeenCalledWith(
        expect.objectContaining({ discoveryEnabled: apiDiscovery })
      );
    }
  );

  it.each([true, false])(
    'passes the background wake setting (%s) to run_subagent',
    async (backgroundWake) => {
      const { context } = createContext({ experimentalFeatures: { backgroundWake } });

      await register(context);

      expect(createSubagentTool).toHaveBeenCalledWith(
        expect.objectContaining({ backgroundWakeEnabled: backgroundWake })
      );
    }
  );
});

describe('registerInternalTools - execute_dynamic_tool', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resolveAllowedSubagentsMock.mockResolvedValue([]);
  });

  it('is not registered when the dynamicTools flag is off', async () => {
    const { context, toolManager } = createContext();

    await register(context, []);

    expect(addedToolIds(toolManager)).not.toContain('execute_dynamic_tool');
    expect(createExecuteDynamicTool).not.toHaveBeenCalled();
  });

  it('is registered with the tool manager when the dynamicTools flag is on', async () => {
    const { context, toolManager } = createContext({
      experimentalFeatures: {
        skills: false,
        relevantSkills: false,
        backgroundWake: false,
        bash: false,
        apiDiscovery: false,
        dynamicTools: true,
      },
    });

    await register(context, []);

    expect(addedToolIds(toolManager)).toContain('execute_dynamic_tool');
    expect(createExecuteDynamicTool).toHaveBeenCalledWith({ toolManager });
  });
});

describe('registerInternalTools - bash', () => {
  const bashContext = (bash: boolean, hasBashService = true) =>
    createContext({
      experimentalFeatures: {
        skills: false,
        relevantSkills: false,
        backgroundWake: false,
        bash,
        apiDiscovery: false,
        dynamicTools: false,
      },
      bashService: hasBashService ? {} : undefined,
    });

  beforeEach(() => {
    jest.clearAllMocks();
    resolveAllowedSubagentsMock.mockResolvedValue([]);
  });

  it('registers bash when the flag, the capability and the service are all on', async () => {
    const { context, toolManager } = bashContext(true);

    await register(context, []);

    expect(addedToolIds(toolManager)).toContain('bash');
  });

  it('does not register bash when the bash_tool capability is off', async () => {
    const { context, toolManager } = bashContext(true);

    await register(context, [], { capabilities: { ...defaultCapabilities, bashTool: false } });

    expect(addedToolIds(toolManager)).not.toContain('bash');
    expect(addedToolIds(toolManager)).toEqual(expect.arrayContaining(['read_file', 'list_files']));
  });

  it('does not register bash when the flag is off', async () => {
    const { context, toolManager } = bashContext(false);

    await register(context, []);

    expect(addedToolIds(toolManager)).not.toContain('bash');
  });

  it('does not register bash without a bash service', async () => {
    const { context, toolManager } = bashContext(true, false);

    await register(context, []);

    expect(addedToolIds(toolManager)).not.toContain('bash');
  });
});

describe('registerInternalTools - skill tools', () => {
  const skillsContext = () =>
    createContext({
      experimentalFeatures: {
        skills: true,
        relevantSkills: true,
        backgroundWake: false,
        bash: false,
        apiDiscovery: false,
        dynamicTools: false,
      },
    });

  beforeEach(() => {
    jest.clearAllMocks();
    resolveAllowedSubagentsMock.mockResolvedValue([]);
  });

  it('registers neither skill tool when the run has no skills', async () => {
    const { context, toolManager } = skillsContext();

    await register(context, [], { filteredSkills: [], relevantSkillsEnabled: true });

    expect(addedToolIds(toolManager)).not.toContain('load_skill');
    expect(addedToolIds(toolManager)).not.toContain('search_relevant_skills');
  });

  it('registers both skill tools when the run has a skill', async () => {
    const { context, toolManager } = skillsContext();

    await register(context, [], {
      filteredSkills: [{ id: 'a.alpha' }],
      relevantSkillsEnabled: true,
    });

    expect(addedToolIds(toolManager)).toEqual(
      expect.arrayContaining(['load_skill', 'search_relevant_skills'])
    );
  });
});

describe('registerInternalTools - recall', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resolveAllowedSubagentsMock.mockResolvedValue([]);
  });

  const registerWith = async (overrides: Record<string, unknown>) => {
    const contextEngine = { isAvailable: jest.fn(), recall: jest.fn() };
    const { context, toolManager } = createContext({ contextEngine });
    await register(context, [], overrides);
    return { contextEngine, toolManager };
  };

  it('is registered, limited to the resolved AI indices, when the run offers memory tools', async () => {
    const { contextEngine, toolManager } = await registerWith({
      memoryToolsEnabled: true,
      aiIndexCatalog: [
        { id: 'runbooks', esqlTarget: 'ai-index-idx-runbooks' },
        { id: 'deleted' },
        { id: 'elastic', esqlTarget: 'sml-main' },
      ],
    });

    expect(addedToolIds(toolManager)).toContain('recall');
    expect(createRecallTool).toHaveBeenCalledWith({
      contextEngine,
      aiIndexIds: ['runbooks', 'elastic'],
    });
  });

  it.each([
    ['no AI index resolved', [{ id: 'deleted' }]],
    ['there is no catalog', undefined],
  ])('is not registered when %s', async (_, aiIndexCatalog) => {
    const { toolManager } = await registerWith({ memoryToolsEnabled: true, aiIndexCatalog });

    expect(addedToolIds(toolManager)).not.toContain('recall');
    expect(createRecallTool).not.toHaveBeenCalled();
  });

  it('is not registered when the run does not offer memory tools', async () => {
    const { toolManager } = await registerWith({
      memoryToolsEnabled: false,
      aiIndexCatalog: [{ id: 'runbooks', esqlTarget: 'ai-index-idx-runbooks' }],
    });

    expect(addedToolIds(toolManager)).not.toContain('recall');
    expect(createRecallTool).not.toHaveBeenCalled();
  });
});

describe('registerInternalTools - remember and forget', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resolveAllowedSubagentsMock.mockResolvedValue([]);
  });

  const ownIndex = { id: 'runbooks', esqlTarget: 'ai-index-idx-runbooks', memoryEnabled: true };
  const managedIndex = { id: 'elastic', esqlTarget: 'sml-main', memoryEnabled: false };

  const registerWith = async (overrides: Record<string, unknown>) => {
    const contextEngine = { isAvailable: jest.fn(), recall: jest.fn() };
    const { context, toolManager } = createContext({ contextEngine });
    await register(context, [], {
      memoryToolsEnabled: true,
      parentConversationId: 'conversation-1',
      ...overrides,
    });
    return { contextEngine, toolManager };
  };

  it('are registered together, with remember limited to the AI indices that take memories', async () => {
    const { contextEngine, toolManager } = await registerWith({
      aiIndexCatalog: [ownIndex, managedIndex, { id: 'deleted', memoryEnabled: true }],
    });

    expect(addedToolIds(toolManager)).toEqual(expect.arrayContaining(['remember', 'forget']));
    expect(createRememberTool).toHaveBeenCalledWith({
      contextEngine,
      sessionId: 'conversation-1',
      aiIndexIds: ['runbooks'],
    });
    expect(createForgetTool).toHaveBeenCalledWith({ contextEngine });
  });

  it.each([
    ['every resolved AI index is managed', { aiIndexCatalog: [managedIndex] }],
    ['no AI index resolved', { aiIndexCatalog: [{ id: 'deleted', memoryEnabled: true }] }],
    ['there is no catalog', { aiIndexCatalog: undefined }],
    [
      'the run has no conversation',
      { aiIndexCatalog: [ownIndex], parentConversationId: undefined },
    ],
    [
      'the run does not offer memory tools',
      { aiIndexCatalog: [ownIndex], memoryToolsEnabled: false },
    ],
  ])('are not registered when %s', async (_, overrides) => {
    const { toolManager } = await registerWith(overrides);

    expect(addedToolIds(toolManager)).not.toContain('remember');
    expect(addedToolIds(toolManager)).not.toContain('forget');
    expect(createRememberTool).not.toHaveBeenCalled();
    expect(createForgetTool).not.toHaveBeenCalled();
  });

  it('leaves recall offered when every resolved AI index is managed', async () => {
    const { toolManager } = await registerWith({ aiIndexCatalog: [managedIndex] });

    expect(addedToolIds(toolManager)).toContain('recall');
  });
});

describe('registerInternalTools - parent attachment tools', () => {
  const PARENT_ATTACHMENT_TOOL_IDS = ['list_parent_attachments', 'get_parent_attachment'];

  beforeEach(() => {
    jest.clearAllMocks();
    resolveAllowedSubagentsMock.mockResolvedValue([]);
  });

  it('registers them on a thread, even when the parent is not available', async () => {
    const { context, toolManager } = createContext({ parentAttachments: undefined });

    await register(context, [], { isThread: true });

    expect(addedToolIds(toolManager)).toEqual(expect.arrayContaining(PARENT_ATTACHMENT_TOOL_IDS));
  });

  it('does not register them outside a thread', async () => {
    const { context, toolManager } = createContext();

    await register(context, []);

    expect(addedToolIds(toolManager)).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/parent_attachment/)])
    );
  });

  it('does not register them when the agent has attachment tools off', async () => {
    const { context, toolManager } = createContext();

    await register(context, [], {
      isThread: true,
      capabilities: { ...defaultCapabilities, attachmentTools: false },
    });

    expect(addedToolIds(toolManager)).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/parent_attachment/)])
    );
  });
});
