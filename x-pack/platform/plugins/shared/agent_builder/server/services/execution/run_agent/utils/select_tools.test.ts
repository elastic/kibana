/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { httpServerMock } from '@kbn/core/server/mocks';
import { ToolOrigin, ToolType } from '@kbn/agent-builder-common';
import type { AgentConfiguration } from '@kbn/agent-builder-common';
import {
  attachmentTools,
  contextEngineAiIndexTools,
  contextEngineMemoryTools,
  defaultAgentToolIds,
  platformCoreTools,
} from '@kbn/agent-builder-common/tools';
import type { ExecutableTool } from '@kbn/agent-builder-server';
import { createMockedExecutableTool, createToolProviderMock } from '../../../../test_utils';
import {
  createAttachmentStateManagerMock,
  createAttachmentsService,
  createScopedRunnerMock,
  createSkillsServiceMock,
} from '../../../../test_utils/runner';
import { createAttachmentTools } from '../../../tools/builtin/attachments';
import type { ProcessedConversation } from './prepare_conversation';
import { selectTools } from './select_tools';

jest.mock('../../../tools/builtin/attachments', () => {
  // Keep mock dependencies local to the factory to satisfy Jest hoisting rules.
  const { z: mockZ } = jest.requireActual('@kbn/zod/v4');
  return {
    createAttachmentTools: jest.fn(() => [
      {
        id: 'attachments.read',
        description: 'attachment read',
        tags: [],
        schema: mockZ.object({}),
        handler: jest.fn(),
      },
    ]),
  };
});

const createExecutableTool = (id: string): ExecutableTool =>
  ({
    id,
    type: ToolType.builtin,
    description: `tool-${id}`,
    tags: [],
    readonly: false,
    configuration: {},
    getSchema: () => z.object({}),
    execute: jest.fn(),
  }) as unknown as ExecutableTool;

describe('selectTools', () => {
  it('returns origin metadata for internal, registry, and inline tools', async () => {
    const staticRegistryTool = createExecutableTool('registry.static');
    const dynamicRegistryTool = createExecutableTool('registry.dynamic');
    const dynamicInlineTool = createExecutableTool('inline.dynamic');

    const skills = {
      convertSkillTool: jest.fn().mockReturnValue(dynamicInlineTool),
    } as any;

    const filteredSkills = [
      {
        getInlineTools: jest
          .fn()
          .mockResolvedValue([{ id: 'inline.dynamic', type: ToolType.builtin }]),
      },
    ] as any;

    const toolProvider = {
      list: jest.fn().mockResolvedValue([staticRegistryTool, dynamicRegistryTool]),
    } as any;

    const attachmentsService = {
      getTypeDefinition: jest.fn(),
    } as any;

    const result = await selectTools({
      conversation: {
        attachmentTypes: [],
        attachmentStateManager: {
          getActive: jest.fn().mockReturnValue([]),
        },
      } as any,
      previousDynamicToolIds: ['registry.dynamic', 'inline.dynamic'],
      filteredSkills,
      skills,
      request: {} as any,
      toolProvider,
      agentConfiguration: {
        tools: [{ tool_ids: ['registry.static'] }],
        enable_elastic_capabilities: false,
      } as any,
      capabilities: { attachmentTools: true, apiTools: true, bashTool: true },
      attachmentsService,
      spaceId: 'default',
      runner: {
        runInternalTool: jest.fn(),
      } as any,
    });

    // Origins are now included in each selected tool payload passed to ToolManager.addTools.
    expect(result.staticTools.find((tool) => tool.id === 'attachments.read')?.origin).toBe(
      ToolOrigin.internal
    );
    expect(result.staticTools.find((tool) => tool.id === 'registry.static')?.origin).toBe(
      ToolOrigin.registry
    );
    expect(result.dynamicTools.find((tool) => tool.id === 'registry.dynamic')?.origin).toBe(
      ToolOrigin.registry
    );
    expect(result.dynamicTools.find((tool) => tool.id === 'inline.dynamic')?.origin).toBe(
      ToolOrigin.inline
    );
    expect(skills.convertSkillTool).toHaveBeenCalled();
  });

  it('marks attachment-bounded tools as inline origin', async () => {
    const boundedTool = {
      id: 'attachment.inline',
      type: ToolType.builtin,
    };
    const convertedBoundedTool = createExecutableTool('attachment.inline');
    const attachmentDefinition = {
      format: jest.fn().mockResolvedValue({
        getBoundedTools: jest.fn().mockResolvedValue([boundedTool]),
      }),
    };

    const attachmentsService = {
      getTypeDefinition: jest.fn().mockReturnValue(attachmentDefinition),
      convertAttachmentTool: jest.fn().mockReturnValue(convertedBoundedTool),
    } as any;

    const result = await selectTools({
      conversation: {
        attachmentTypes: [],
        attachmentStateManager: {
          getActive: jest.fn().mockReturnValue([
            {
              id: 'a-1',
              type: 'text',
              active: true,
              current_version: 1,
              versions: [{ version: 1, data: 'hello', created_at: 'now', content_hash: 'h' }],
            },
          ]),
        },
      } as any,
      previousDynamicToolIds: [],
      filteredSkills: [],
      skills: { convertSkillTool: jest.fn() } as any,
      request: {} as any,
      toolProvider: { list: jest.fn().mockResolvedValue([]) } as any,
      agentConfiguration: { tools: [], enable_elastic_capabilities: false } as any,
      capabilities: { attachmentTools: true, apiTools: true, bashTool: true },
      attachmentsService,
      spaceId: 'default',
      runner: {
        runInternalTool: jest.fn(),
      } as any,
    });

    // Attachment-scoped bounded tools are treated as inline because they are not registry entries.
    expect(result.staticTools.find((tool) => tool.id === 'attachment.inline')?.origin).toBe(
      ToolOrigin.inline
    );
  });

  describe('attachment_tools capability', () => {
    const genericAttachmentToolIds = Object.values(attachmentTools);

    const selectStaticToolIds = async ({
      attachmentToolsEnabled,
    }: {
      attachmentToolsEnabled: boolean;
    }) => {
      const typeToolId = 'text.type_tool';
      const boundTool = { id: 'attachment.bound', type: ToolType.builtin };
      const attachmentDefinition = {
        getTools: () => [typeToolId],
        format: jest.fn().mockResolvedValue({
          getBoundedTools: jest.fn().mockResolvedValue([boundTool]),
        }),
      };
      const attachmentsService = {
        getTypeDefinition: jest.fn().mockReturnValue(attachmentDefinition),
        convertAttachmentTool: jest.fn().mockReturnValue(createExecutableTool('attachment.bound')),
      } as any;

      const result = await selectTools({
        conversation: {
          attachmentTypes: [{ type: 'text' }],
          attachmentStateManager: {
            getActive: jest.fn().mockReturnValue([
              {
                id: 'a-1',
                type: 'text',
                active: true,
                current_version: 1,
                versions: [{ version: 1, data: 'hello', created_at: 'now', content_hash: 'h' }],
              },
            ]),
          },
        } as any,
        previousDynamicToolIds: [],
        filteredSkills: [],
        skills: { convertSkillTool: jest.fn() } as any,
        request: {} as any,
        toolProvider: {
          list: jest.fn().mockResolvedValue([createExecutableTool(typeToolId)]),
        } as any,
        agentConfiguration: { tools: [], enable_elastic_capabilities: false } as any,
        capabilities: { attachmentTools: attachmentToolsEnabled, apiTools: true, bashTool: true },
        attachmentsService,
        spaceId: 'default',
        runner: { runInternalTool: jest.fn() } as any,
      });
      return result.staticTools.map((tool) => tool.id);
    };

    beforeEach(() => {
      jest.mocked(createAttachmentTools).mockClear();
    });

    it('leaves out the generic attachment tools but keeps type and bound tools when off', async () => {
      const ids = await selectStaticToolIds({ attachmentToolsEnabled: false });

      expect(createAttachmentTools).not.toHaveBeenCalled();
      expect(ids.filter((id) => genericAttachmentToolIds.includes(id))).toEqual([]);
      expect(ids).toEqual(expect.arrayContaining(['text.type_tool', 'attachment.bound']));
    });

    it('adds the generic attachment tools when on', async () => {
      const ids = await selectStaticToolIds({ attachmentToolsEnabled: true });

      expect(createAttachmentTools).toHaveBeenCalledTimes(1);
      expect(ids).toEqual(
        expect.arrayContaining(['attachments.read', 'text.type_tool', 'attachment.bound'])
      );
    });
  });

  describe("Context Engine's registry memory tools", () => {
    const memoryToolIds = Object.values(contextEngineMemoryTools);
    const readToolIds = Object.values(contextEngineAiIndexTools);

    const select = async ({
      tools,
      previousDynamicToolIds = [],
    }: {
      tools: AgentConfiguration['tools'];
      previousDynamicToolIds?: string[];
    }) => {
      const attachmentStateManager = createAttachmentStateManagerMock();
      attachmentStateManager.getActive.mockReturnValue([]);
      const toolProvider = createToolProviderMock();
      toolProvider.list.mockResolvedValue(
        [...readToolIds, ...memoryToolIds].map((id) => createMockedExecutableTool({ id }))
      );

      const { staticTools, dynamicTools } = await selectTools({
        conversation: {
          attachmentTypes: [],
          attachmentStateManager,
        } as unknown as ProcessedConversation,
        previousDynamicToolIds,
        filteredSkills: [],
        skills: createSkillsServiceMock(),
        request: httpServerMock.createKibanaRequest(),
        toolProvider,
        agentConfiguration: { tools, enable_elastic_capabilities: false },
        capabilities: { attachmentTools: false, apiTools: true, bashTool: true },
        attachmentsService: createAttachmentsService(),
        spaceId: 'default',
        runner: createScopedRunnerMock(),
      });
      return {
        staticToolIds: staticTools.map(({ id }) => id),
        dynamicToolIds: dynamicTools.map(({ id }) => id),
      };
    };

    it('are not picked by an agent that selects all tools', async () => {
      const { staticToolIds } = await select({ tools: [{ tool_ids: ['*'] }] });

      expect(staticToolIds).toEqual(readToolIds);
    });

    it('are not picked by an agent that selects them by id', async () => {
      const { staticToolIds } = await select({ tools: [{ tool_ids: memoryToolIds }] });

      expect(staticToolIds).toEqual([]);
    });

    it('are not picked from the tools loaded in previous rounds', async () => {
      const { dynamicToolIds } = await select({
        tools: [],
        previousDynamicToolIds: [...readToolIds, ...memoryToolIds],
      });

      expect(dynamicToolIds).toEqual(readToolIds);
    });
  });

  describe('enable_elastic_capabilities', () => {
    const unrelatedToolId = 'custom.unrelated';

    const select = async (enableElasticCapabilities: boolean) => {
      const toolProvider = {
        list: jest
          .fn()
          .mockResolvedValue(
            [...defaultAgentToolIds, unrelatedToolId].map((id) => createExecutableTool(id))
          ),
      } as any;
      const { staticTools } = await selectTools({
        conversation: {
          attachmentTypes: [],
          attachmentStateManager: { getActive: jest.fn().mockReturnValue([]) },
        } as any,
        previousDynamicToolIds: [],
        filteredSkills: [],
        skills: { convertSkillTool: jest.fn() } as any,
        request: {} as any,
        toolProvider,
        agentConfiguration: {
          tools: [],
          enable_elastic_capabilities: enableElasticCapabilities,
        } as any,
        capabilities: { attachmentTools: false, apiTools: false, bashTool: false },
        attachmentsService: createAttachmentsService(),
        spaceId: 'default',
        runner: createScopedRunnerMock(),
      });
      return staticTools.map(({ id }) => id);
    };

    it('adds the default tools, the Elastic documentation tools among them', async () => {
      const toolIds = await select(true);

      expect(toolIds).toEqual(expect.arrayContaining(defaultAgentToolIds));
      expect(toolIds).toEqual(
        expect.arrayContaining([
          platformCoreTools.productDocumentation,
          platformCoreTools.elasticDocsGetDocument,
          platformCoreTools.elasticApiReference,
        ])
      );
      expect(toolIds).not.toContain(unrelatedToolId);
    });

    it('adds none of them when switched off', async () => {
      const defaultToolIds = new Set<string>(defaultAgentToolIds);
      const toolIds = await select(false);

      expect(toolIds.filter((id) => defaultToolIds.has(id))).toEqual([]);
    });
  });
});
