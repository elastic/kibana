/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import type {
  ScopedRunnerRunToolsParams,
  ScopedRunnerRunAgentParams,
  RunToolParams,
  RunAgentParams,
  ToolHandlerFn,
  RunApprovals,
  AgentHandlerContext,
} from '@kbn/agent-builder-server';
import type {
  CreateScopedRunnerDepsMock,
  MockedTool,
  MockedInternalAgent,
  AgentRegistryMock,
  ToolRegistryMock,
} from '../../../test_utils';
import {
  createScopedRunnerDepsMock,
  createRunnerDepsMock,
  createMockedTool,
  createMockedInternalAgent,
  createMockedAgentRegistry,
  createToolRegistryMock,
} from '../../../test_utils';
import { createScopedRunner, createRunner } from './runner';
import {
  createConversationClientMock,
  createConversationServiceMock,
  createEmptyConversation,
} from '../../../test_utils/conversations';
import { createAgentHandler } from '../run_agent/create_handler';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import { getToolResultId } from '@kbn/agent-builder-server/tools/utils';
import { ConversationParentRelation, HookLifecycle } from '@kbn/agent-builder-common';
import type { AutoApprovedApi, Conversation, InteractivityConfig } from '@kbn/agent-builder-common';
import {
  AGENT_BUILDER_BASH_SUPPORT_SETTING_ID,
  AGENT_BUILDER_API_DISCOVERY_SETTING_ID,
  AGENT_BUILDER_EXPERIMENTAL_FEATURES_SETTING_ID,
  AGENT_BUILDER_TOOL_TIMEOUT_ENABLED_SETTING_ID,
  AGENT_BUILDER_TOOL_TIMEOUT_SETTING_ID,
  CONTEXT_ENGINE_ENABLED_SETTING_ID,
  CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID,
} from '@kbn/management-settings-ids';
import { elasticsearchServiceMock, uiSettingsServiceMock } from '@kbn/core/server/mocks';

jest.mock('../run_agent/create_handler');
jest.mock('@kbn/agent-builder-server/tools/utils');

const getToolResultIdMock = getToolResultId as jest.MockedFn<typeof getToolResultId>;
const createAgentHandlerMock = createAgentHandler as jest.MockedFn<typeof createAgentHandler>;

describe('AgentBuilder runner', () => {
  let scopedRunnerDeps: CreateScopedRunnerDepsMock;
  let toolHandler: jest.MockedFunction<ToolHandlerFn>;

  beforeEach(() => {
    scopedRunnerDeps = createScopedRunnerDepsMock();
    getToolResultIdMock.mockReturnValue('some-result-id');
  });

  describe('runTool', () => {
    let tool: MockedTool;
    let registry: ToolRegistryMock;

    beforeEach(() => {
      registry = createToolRegistryMock();
      const {
        toolsService: { getRegistry },
      } = scopedRunnerDeps;
      getRegistry.mockResolvedValue(registry);

      toolHandler = jest.fn().mockReturnValue({ results: [] });

      tool = createMockedTool({});
      tool.getSchema.mockReturnValue(
        z.object({
          foo: z.string(),
        })
      );
      tool.getHandler.mockReturnValue(toolHandler);
      registry.get.mockResolvedValue(tool);
    });

    it('can be invoked through a scoped runner', async () => {
      toolHandler.mockReturnValue({
        results: [{ type: ToolResultType.other, data: { someProp: 'someValue' } }],
      });

      const params: ScopedRunnerRunToolsParams = {
        toolId: 'test-tool',
        toolParams: { foo: 'bar' },
      };

      const runner = createScopedRunner(scopedRunnerDeps);
      const response = await runner.runTool(params);

      expect(toolHandler).toHaveBeenCalledTimes(1);
      expect(toolHandler).toHaveBeenCalledWith(params.toolParams, expect.any(Object));

      expect(response).toEqual({
        results: [
          {
            tool_result_id: 'some-result-id',
            type: ToolResultType.other,
            data: { someProp: 'someValue' },
          },
        ],
      });
    });

    it('can be invoked through a runner', async () => {
      toolHandler.mockReturnValue({
        results: [{ type: ToolResultType.other, data: { someProp: 'someValue' } }],
      });

      const runnerDeps = createRunnerDepsMock();
      runnerDeps.toolsService.getRegistry.mockResolvedValue(registry);

      const params: RunToolParams = {
        toolId: 'test-tool',
        toolParams: { foo: 'bar' },
        request: scopedRunnerDeps.request,
      };

      const runner = createRunner(runnerDeps);
      const response = await runner.runTool(params);

      expect(toolHandler).toHaveBeenCalledTimes(1);
      expect(toolHandler).toHaveBeenCalledWith(params.toolParams, expect.any(Object));

      expect(response).toEqual({
        results: [
          {
            tool_result_id: 'some-result-id',
            type: ToolResultType.other,
            data: { someProp: 'someValue' },
          },
        ],
      });
    });

    const runToolWithApprovals = async (approvals?: RunApprovals) => {
      const runnerDeps = createRunnerDepsMock();
      runnerDeps.toolsService.getRegistry.mockResolvedValue(registry);

      const params: RunToolParams = {
        toolId: 'test-tool',
        toolParams: { foo: 'bar' },
        request: scopedRunnerDeps.request,
        approvals,
      };

      return { run: () => createRunner(runnerDeps).runTool(params), params };
    };

    it.each<{
      description: string;
      approvals?: RunApprovals;
      expected: InteractivityConfig;
    }>([
      {
        description:
          'carries the API pre-approvals of a runner-level call into the handler context',
        approvals: { autoApprovedApis: [{ target: 'elasticsearch', api: 'indices.create' }] },
        expected: {
          enabled: false,
          auto_approved_apis: [{ target: 'elasticsearch', api: 'indices.create' }],
        },
      },
      {
        description: 'carries a wildcard grant through unexpanded',
        approvals: { autoApprovedApis: [{ target: 'elasticsearch', api: 'indices.*' }] },
        expected: {
          enabled: false,
          auto_approved_apis: [{ target: 'elasticsearch', api: 'indices.*' }],
        },
      },
      {
        description: 'defaults a runner-level call to the non-interactive config with no grants',
        approvals: undefined,
        expected: { enabled: false },
      },
    ])('$description', async ({ approvals, expected }) => {
      const { run, params } = await runToolWithApprovals(approvals);

      await run();

      expect(toolHandler).toHaveBeenCalledWith(
        params.toolParams,
        expect.objectContaining({ interactivity: expected })
      );
    });

    it.each<{ description: string; autoApprovedApis: AutoApprovedApi[]; expected: string }>([
      {
        description: 'names no real API',
        autoApprovedApis: [{ target: 'elasticsearch', api: 'indices.crate' }],
        expected: 'Unknown auto_approved_apis: "indices.crate" (elasticsearch)',
      },
      {
        description: 'only exists on the other target',
        autoApprovedApis: [{ target: 'kibana', api: 'indices.delete' }],
        expected: '"indices.delete" (kibana)',
      },
      {
        description: 'wildcards a namespace the target does not ship',
        autoApprovedApis: [{ target: 'elasticsearch', api: 'nonsense.*' }],
        expected: '"nonsense.*" (elasticsearch)',
      },
    ])(
      'rejects a pre-approval that $description, without running the tool',
      async ({ autoApprovedApis, expected }) => {
        const { run } = await runToolWithApprovals({ autoApprovedApis });

        await expect(run()).rejects.toThrow(expected);

        expect(toolHandler).not.toHaveBeenCalled();
      }
    );

    it('executes beforeToolCall hook and aborts when it throws', async () => {
      scopedRunnerDeps.hooks.run = jest.fn(async () => {
        throw new Error('blocked by beforeToolCall');
      });

      const params: ScopedRunnerRunToolsParams = {
        toolId: 'test-tool',
        toolParams: { foo: 'bar' },
      };

      const runner = createScopedRunner(scopedRunnerDeps);
      await expect(runner.runTool(params)).rejects.toMatchObject({
        message: 'blocked by beforeToolCall',
      });
      expect(scopedRunnerDeps.hooks.run).toHaveBeenCalledWith(
        HookLifecycle.beforeToolCall,
        expect.objectContaining({ toolId: 'test-tool' })
      );
    });

    describe('tool timeout settings', () => {
      const runWithSettings = async ({
        enabled,
        seconds,
      }: {
        enabled: boolean;
        seconds: number;
      }) => {
        const runnerDeps = createRunnerDepsMock();
        runnerDeps.toolsService.getRegistry.mockResolvedValue(registry);
        const scopedClient = elasticsearchServiceMock.createScopedClusterClient();
        runnerDeps.elasticsearch.client.asScoped.mockReturnValue(scopedClient);
        const spaceSettings = uiSettingsServiceMock.createClient();
        spaceSettings.get.mockImplementation(async (settingId: string) => {
          if (settingId === AGENT_BUILDER_TOOL_TIMEOUT_ENABLED_SETTING_ID) {
            return enabled;
          }
          if (settingId === AGENT_BUILDER_TOOL_TIMEOUT_SETTING_ID) {
            return seconds;
          }
          return false;
        });
        (runnerDeps.uiSettings.asScopedToClient as jest.Mock).mockReturnValue(spaceSettings);

        await createRunner(runnerDeps).runTool({
          toolId: 'test-tool',
          toolParams: { foo: 'bar' },
          request: scopedRunnerDeps.request,
        });

        return { scopedClient, esClient: toolHandler.mock.calls[0][1].esClient };
      };

      it('hands tools a client with the configured timeout when the override is on', async () => {
        const { scopedClient, esClient } = await runWithSettings({ enabled: true, seconds: 180 });

        expect(esClient).not.toBe(scopedClient);
        expect(scopedClient.asInternalUser.child).toHaveBeenCalledWith({ requestTimeout: 180_000 });
      });

      it('hands tools the scoped client as is when the override is off', async () => {
        const { scopedClient, esClient } = await runWithSettings({ enabled: false, seconds: 180 });

        expect(esClient).toBe(scopedClient);
        expect(scopedClient.asInternalUser.child).not.toHaveBeenCalled();
      });
    });
  });

  describe('runAgent', () => {
    let agent: MockedInternalAgent;
    let agentClient: AgentRegistryMock;
    let agentHandler: jest.MockedFn<any>;

    beforeEach(() => {
      agent = createMockedInternalAgent();

      agentClient = createMockedAgentRegistry();
      agentClient.get.mockResolvedValue(agent);

      const {
        agentsService: { getRegistry },
      } = scopedRunnerDeps;
      getRegistry.mockResolvedValue(agentClient);

      agentHandler = jest.fn();
      agentHandler.mockResolvedValue({
        result: { success: true },
      });
      createAgentHandlerMock.mockReturnValue(agentHandler);
    });

    afterEach(() => {
      createAgentHandlerMock.mockReset();
    });

    it('can be invoked through a scoped runner', async () => {
      agentHandler.mockResolvedValue({ result: 'someResult' as any });

      const params: ScopedRunnerRunAgentParams = {
        agentId: 'test-tool',
        agentParams: { nextInput: { message: 'dolly' } },
      };

      const runner = createScopedRunner(scopedRunnerDeps);
      const response = await runner.runAgent(params);

      expect(agentHandler).toHaveBeenCalledTimes(1);
      expect(agentHandler).toHaveBeenCalledWith(
        {
          runId: expect.any(String),
          agentParams: params.agentParams,
          abortSignal: undefined,
        },
        expect.any(Object)
      );

      expect(response).toEqual({
        result: 'someResult',
      });
    });

    it('can be invoked through a runner', async () => {
      agentHandler.mockResolvedValue({ result: 'someResult' as any });

      const runnerDeps = createRunnerDepsMock();
      runnerDeps.agentsService.getRegistry.mockResolvedValue(agentClient);

      const params: RunAgentParams = {
        agentId: 'test-tool',
        agentParams: { nextInput: { message: 'dolly' } },
        request: scopedRunnerDeps.request,
      };

      const runner = createRunner(runnerDeps);
      const response = await runner.runAgent(params);

      expect(agentHandler).toHaveBeenCalledTimes(1);
      expect(agentHandler).toHaveBeenCalledWith(
        {
          runId: expect.any(String),
          agentParams: params.agentParams,
          abortSignal: undefined,
        },
        expect.any(Object)
      );

      expect(response).toEqual({
        result: 'someResult',
      });
    });

    describe('conversation access', () => {
      const runWith = async (params: Partial<RunAgentParams>) => {
        const runnerDeps = createRunnerDepsMock();
        runnerDeps.agentsService.getRegistry.mockResolvedValue(agentClient);
        await createRunner(runnerDeps).runAgent({
          agentId: 'test-tool',
          agentParams: {
            nextInput: { message: 'dolly' },
            conversation: createEmptyConversation({ id: 'conversation-1' }),
          },
          request: scopedRunnerDeps.request,
          ...params,
        } as RunAgentParams);
        return (agentHandler.mock.calls[0][1] as AgentHandlerContext).conversationAccess;
      };

      it('defaults to readWrite', async () => {
        expect(await runWith({})).toBe('readWrite');
      });

      it.each(['readWrite', 'readOnly', 'none'] as const)(
        'passes %s to the agent handler',
        async (conversationAccess) => {
          expect(await runWith({ conversationAccess })).toBe(conversationAccess);
        }
      );
    });

    describe("a thread's parent", () => {
      const thread = createEmptyConversation({
        id: 'thread-1',
        parent_conversation: {
          id: 'parent-conversation',
          relation: ConversationParentRelation.thread,
        },
      });

      const parentConversation = createEmptyConversation({
        id: 'parent-conversation',
        attachments: [
          {
            id: 'parent-1',
            type: 'text',
            active: true,
            current_version: 1,
            versions: [
              {
                version: 1,
                data: 'parent notes',
                created_at: '2026-01-01T00:00:00.000Z',
                content_hash: 'hash-v1',
              },
            ],
          },
        ],
      });

      const runWith = async (
        conversation: Conversation,
        conversationClient = createConversationClientMock()
      ) => {
        const runnerDeps = createRunnerDepsMock();
        runnerDeps.agentsService.getRegistry.mockResolvedValue(agentClient);

        const conversationService = createConversationServiceMock();
        conversationService.getScopedClientAsUser.mockResolvedValue(conversationClient);

        await createRunner({ ...runnerDeps, conversationService }).runAgent({
          agentId: 'test-tool',
          agentParams: { nextInput: { message: 'dolly' }, conversation },
          request: scopedRunnerDeps.request,
        });

        const { attachmentStateManager, parentConversation: handlerParentConversation } =
          agentHandler.mock.calls[0][1] as AgentHandlerContext;

        return { attachmentStateManager, conversationClient, handlerParentConversation };
      };

      it('is read so the thread reads its attachments without holding them', async () => {
        const conversationClient = createConversationClientMock();
        conversationClient.get.mockResolvedValue(parentConversation);

        const { attachmentStateManager, handlerParentConversation } = await runWith(
          thread,
          conversationClient
        );

        expect(conversationClient.get).toHaveBeenCalledWith('parent-conversation');
        expect(handlerParentConversation).toBe(parentConversation);
        expect(attachmentStateManager.get('parent-1')?.data.data).toBe('parent notes');
        expect(attachmentStateManager.getAll()).toEqual([]);
      });

      it('does not stop the run when it cannot be read', async () => {
        const conversationClient = createConversationClientMock();
        conversationClient.get.mockRejectedValue(new Error('shard failure'));

        const { attachmentStateManager, handlerParentConversation } = await runWith(
          thread,
          conversationClient
        );

        expect(attachmentStateManager.get('parent-1')).toBeUndefined();
        expect(handlerParentConversation).toBeUndefined();
      });

      it('is not read for a conversation that is not a thread', async () => {
        const { conversationClient, handlerParentConversation } = await runWith(
          createEmptyConversation({ id: 'conversation-1' })
        );

        expect(conversationClient.get).not.toHaveBeenCalled();
        expect(handlerParentConversation).toBeUndefined();
      });
    });

    it.each([
      {
        experimentalEnabled: false,
        contextEngineEnabled: false,
        expectedSml: false,
      },
      {
        experimentalEnabled: false,
        contextEngineEnabled: true,
        expectedSml: false,
      },
      {
        experimentalEnabled: true,
        contextEngineEnabled: false,
        expectedSml: true,
      },
      {
        experimentalEnabled: true,
        contextEngineEnabled: true,
        expectedSml: true,
      },
    ])(
      'sets sml=$expectedSml when experimental=$experimentalEnabled and contextEngine=$contextEngineEnabled',
      async ({ experimentalEnabled, contextEngineEnabled, expectedSml }) => {
        const runnerDeps = createRunnerDepsMock();
        runnerDeps.agentsService.getRegistry.mockResolvedValue(agentClient);
        (runnerDeps.uiSettings.asScopedToClient as jest.Mock).mockReturnValue({
          get: jest.fn((settingId: string) => {
            if (settingId === AGENT_BUILDER_EXPERIMENTAL_FEATURES_SETTING_ID) {
              return Promise.resolve(experimentalEnabled);
            }
            if (settingId === CONTEXT_ENGINE_ENABLED_SETTING_ID) {
              return Promise.resolve(contextEngineEnabled);
            }
            if (settingId === AGENT_BUILDER_BASH_SUPPORT_SETTING_ID) {
              return Promise.resolve(false);
            }
            if (settingId === AGENT_BUILDER_API_DISCOVERY_SETTING_ID) {
              return Promise.resolve(false);
            }
            return Promise.resolve(false);
          }),
        } as any);

        const runner = createRunner(runnerDeps);
        await runner.runAgent({
          agentId: 'test-tool',
          agentParams: { nextInput: { message: 'dolly' } },
          request: scopedRunnerDeps.request,
        });

        expect(agentHandler).toHaveBeenCalledWith(
          expect.any(Object),
          expect.objectContaining({
            experimentalFeatures: expect.objectContaining({
              sml: expectedSml,
            }),
          })
        );
      }
    );

    it.each([
      { experimentalEnabled: false, apiDiscoveryEnabled: false },
      { experimentalEnabled: true, apiDiscoveryEnabled: false },
      { experimentalEnabled: false, apiDiscoveryEnabled: true },
      { experimentalEnabled: true, apiDiscoveryEnabled: true },
    ])(
      'tracks API discovery from its own setting ($apiDiscoveryEnabled) when experimental=$experimentalEnabled',
      async ({ experimentalEnabled, apiDiscoveryEnabled }) => {
        const runnerDeps = createRunnerDepsMock();
        runnerDeps.agentsService.getRegistry.mockResolvedValue(agentClient);
        (runnerDeps.uiSettings.asScopedToClient as jest.Mock).mockReturnValue({
          get: jest.fn((settingId: string) => {
            if (settingId === AGENT_BUILDER_EXPERIMENTAL_FEATURES_SETTING_ID) {
              return Promise.resolve(experimentalEnabled);
            }
            if (settingId === AGENT_BUILDER_API_DISCOVERY_SETTING_ID) {
              return Promise.resolve(apiDiscoveryEnabled);
            }
            return Promise.resolve(false);
          }),
        } as any);

        const runner = createRunner(runnerDeps);
        await runner.runAgent({
          agentId: 'test-tool',
          agentParams: { nextInput: { message: 'dolly' } },
          request: scopedRunnerDeps.request,
        });

        expect(agentHandler).toHaveBeenCalledWith(
          expect.any(Object),
          expect.objectContaining({
            experimentalFeatures: expect.objectContaining({
              apiDiscovery: apiDiscoveryEnabled,
            }),
          })
        );
      }
    );

    describe('memoryTools', () => {
      const runWithSettings = async ({
        experimentalEnabled,
        contextEngineEnabled,
        readMemorySetting,
      }: {
        experimentalEnabled: boolean;
        contextEngineEnabled: boolean;
        readMemorySetting: () => Promise<boolean>;
      }) => {
        const runnerDeps = createRunnerDepsMock();
        runnerDeps.agentsService.getRegistry.mockResolvedValue(agentClient);

        const spaceSettings = uiSettingsServiceMock.createClient();
        spaceSettings.get.mockImplementation(async (settingId: string) => {
          if (settingId === AGENT_BUILDER_EXPERIMENTAL_FEATURES_SETTING_ID) {
            return experimentalEnabled;
          }
          return settingId === CONTEXT_ENGINE_ENABLED_SETTING_ID ? contextEngineEnabled : false;
        });
        jest.mocked(runnerDeps.uiSettings.asScopedToClient).mockReturnValue(spaceSettings);

        const globalSettings = uiSettingsServiceMock.createClient();
        globalSettings.get.mockImplementation(async (settingId: string) =>
          settingId === CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID ? readMemorySetting() : false
        );
        jest.mocked(runnerDeps.uiSettings.globalAsScopedToClient).mockReturnValue(globalSettings);

        await createRunner(runnerDeps).runAgent({
          agentId: 'test-tool',
          agentParams: { nextInput: { message: 'dolly' } },
          request: scopedRunnerDeps.request,
        });

        return { globalSettings };
      };

      const expectMemoryTools = (memoryTools: boolean) =>
        expect(agentHandler).toHaveBeenCalledWith(
          expect.any(Object),
          expect.objectContaining({
            experimentalFeatures: expect.objectContaining({ memoryTools }),
          })
        );

      it.each([
        {
          experimentalEnabled: true,
          contextEngineEnabled: true,
          memoryEnabled: true,
          expected: true,
        },
        {
          experimentalEnabled: false,
          contextEngineEnabled: true,
          memoryEnabled: true,
          expected: false,
        },
        {
          experimentalEnabled: true,
          contextEngineEnabled: false,
          memoryEnabled: true,
          expected: false,
        },
        {
          experimentalEnabled: true,
          contextEngineEnabled: true,
          memoryEnabled: false,
          expected: false,
        },
      ])(
        'is $expected when experimental=$experimentalEnabled, contextEngine=$contextEngineEnabled and the global memory setting=$memoryEnabled',
        async ({ experimentalEnabled, contextEngineEnabled, memoryEnabled, expected }) => {
          await runWithSettings({
            experimentalEnabled,
            contextEngineEnabled,
            readMemorySetting: async () => memoryEnabled,
          });

          expectMemoryTools(expected);
        }
      );

      it('is false when the global memory setting cannot be read', async () => {
        await runWithSettings({
          experimentalEnabled: true,
          contextEngineEnabled: true,
          readMemorySetting: async () => {
            throw new Error('boom');
          },
        });

        expectMemoryTools(false);
      });

      it('does not read the global memory setting when Context Engine is off', async () => {
        const { globalSettings } = await runWithSettings({
          experimentalEnabled: true,
          contextEngineEnabled: false,
          readMemorySetting: async () => true,
        });

        expect(globalSettings.get).not.toHaveBeenCalled();
      });
    });
  });
});
