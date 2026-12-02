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
      memoryToolsEnabled: false,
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

  describe('attachment_tools capability', () => {
    const genericAttachmentToolIds = Object.values(attachmentTools);

    const selectStaticToolIds = async ({
      attachmentToolsEnabled,
    }: {
      attachmentToolsEnabled: boolean;
    }) => {
      const typeToolId = 'text.type_tool';
      const attachmentDefinition = { getTools: () => [typeToolId] };
      const attachmentsService = {
        getTypeDefinition: jest.fn().mockReturnValue(attachmentDefinition),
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
        memoryToolsEnabled: false,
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

    it('leaves out the generic attachment tools and the type tools when off', async () => {
      const ids = await selectStaticToolIds({ attachmentToolsEnabled: false });

      expect(createAttachmentTools).not.toHaveBeenCalled();
      expect(ids.filter((id) => genericAttachmentToolIds.includes(id))).toEqual([]);
      expect(ids).not.toContain('text.type_tool');
    });

    it('adds the generic attachment tools but not the type tools when on', async () => {
      const ids = await selectStaticToolIds({ attachmentToolsEnabled: true });

      expect(createAttachmentTools).toHaveBeenCalledTimes(1);
      expect(ids).toContain('attachments.read');
      expect(ids).not.toContain('text.type_tool');
    });
  });

  describe('AI-index tools', () => {
    const memoryToolIds = Object.values(contextEngineMemoryTools);
    const aiIndexToolIds = [...Object.values(contextEngineAiIndexTools), ...memoryToolIds];

    const selectStaticToolIds = async ({
      memoryToolsEnabled,
      aiIndices,
      aiIndexCatalog,
    }: {
      memoryToolsEnabled: boolean;
      aiIndices?: string[];
      aiIndexCatalog?: Array<{ id: string; esqlTarget?: string; memoryEnabled?: boolean }>;
    }) => {
      const attachmentStateManager = createAttachmentStateManagerMock();
      attachmentStateManager.getActive.mockReturnValue([]);
      const toolProvider = createToolProviderMock();
      toolProvider.list.mockResolvedValue(
        aiIndexToolIds.map((id) => createMockedExecutableTool({ id }))
      );
      const agentConfiguration: AgentConfiguration = {
        tools: [],
        enable_elastic_capabilities: false,
        ai_indices: aiIndices,
      };

      const result = await selectTools({
        conversation: {
          attachmentTypes: [],
          attachmentStateManager,
        } as unknown as ProcessedConversation,
        previousDynamicToolIds: [],
        filteredSkills: [],
        skills: createSkillsServiceMock(),
        request: httpServerMock.createKibanaRequest(),
        toolProvider,
        agentConfiguration,
        aiIndexCatalog,
        memoryToolsEnabled,
        capabilities: { attachmentTools: true, apiTools: true, bashTool: true },
        attachmentsService: createAttachmentsService(),
        spaceId: 'default',
        runner: createScopedRunnerMock(),
      });
      return result.staticTools.map((tool) => tool.id).filter((id) => id !== 'attachments.read');
    };

    it('adds only the memory tools: the read tools come from the `ki-retrieval` skill', async () => {
      await expect(
        selectStaticToolIds({
          memoryToolsEnabled: true,
          aiIndices: ['memory-index'],
          aiIndexCatalog: [
            {
              id: 'memory-index',
              esqlTarget: 'ai-index-idx-memory',
              memoryEnabled: true,
            },
          ],
        })
      ).resolves.toEqual(memoryToolIds);
    });

    it('adds nothing when every resolved assigned index disables memory', async () => {
      await expect(
        selectStaticToolIds({
          memoryToolsEnabled: true,
          aiIndices: ['disabled-index'],
          aiIndexCatalog: [
            {
              id: 'disabled-index',
              esqlTarget: 'ai-index-idx-disabled',
              memoryEnabled: false,
            },
          ],
        })
      ).resolves.toEqual([]);
    });

    it('adds nothing when assigned indices cannot be resolved or read', async () => {
      await expect(
        selectStaticToolIds({
          memoryToolsEnabled: true,
          aiIndices: ['missing-index'],
          aiIndexCatalog: [{ id: 'missing-index' }],
        })
      ).resolves.toEqual([]);
    });

    it('adds the memory tools when any resolved assigned index enables memory', async () => {
      await expect(
        selectStaticToolIds({
          memoryToolsEnabled: true,
          aiIndices: ['disabled-index', 'memory-index'],
          aiIndexCatalog: [
            {
              id: 'disabled-index',
              esqlTarget: 'ai-index-idx-disabled',
              memoryEnabled: false,
            },
            {
              id: 'memory-index',
              esqlTarget: 'ai-index-idx-memory',
              memoryEnabled: true,
            },
          ],
        })
      ).resolves.toEqual(memoryToolIds);
    });

    it('adds nothing when the agent has no AI Indices', async () => {
      await expect(
        selectStaticToolIds({ memoryToolsEnabled: true, aiIndices: [] })
      ).resolves.toEqual([]);
      await expect(selectStaticToolIds({ memoryToolsEnabled: true })).resolves.toEqual([]);
    });

    it('adds nothing when the run offers no memory tools', async () => {
      await expect(
        selectStaticToolIds({
          memoryToolsEnabled: false,
          aiIndices: ['memory-index'],
          aiIndexCatalog: [
            {
              id: 'memory-index',
              esqlTarget: 'ai-index-idx-memory',
              memoryEnabled: true,
            },
          ],
        })
      ).resolves.toEqual([]);
    });
  });
});

describe('selectTools attachment bound tools', () => {
  const select = () => {
    const attachmentsService = {
      getTypeDefinition: jest.fn().mockReturnValue({
        getTools: () => ['text.type_tool'],
        format: jest.fn().mockResolvedValue({
          getBoundedTools: jest
            .fn()
            .mockResolvedValue([{ id: 'attachment.bound', type: ToolType.builtin }]),
        }),
      }),
      convertAttachmentTool: jest.fn((tool: { id: string }) => createExecutableTool(tool.id)),
    } as any;
    const skillTool = createExecutableTool('skill.inline');

    return selectTools({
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
      previousDynamicToolIds: ['skill.inline'],
      filteredSkills: [
        { getInlineTools: jest.fn().mockResolvedValue([{ id: 'skill.inline' }]) },
      ] as any,
      skills: { convertSkillTool: jest.fn().mockReturnValue(skillTool) } as any,
      request: {} as any,
      toolProvider: {
        list: jest.fn().mockResolvedValue([createExecutableTool('text.type_tool')]),
      } as any,
      agentConfiguration: { tools: [], enable_elastic_capabilities: false } as any,
      memoryToolsEnabled: false,
      capabilities: { attachmentTools: true, apiTools: true, bashTool: true },
      attachmentsService,
      spaceId: 'default',
      runner: { runInternalTool: jest.fn() } as any,
    });
  };

  const ids = (tools: Array<{ id: string }>) => tools.map((tool) => tool.id);

  it('leaves them out: they are registered apart, from the attachment state', async () => {
    const result = await select();

    expect(ids(result.staticTools)).not.toContain('attachment.bound');
    expect(ids(result.dynamicTools)).not.toContain('attachment.bound');
  });

  it('leaves out the tools of the attachment type too and keeps those of skills dynamic', async () => {
    const result = await select();

    expect(ids(result.staticTools)).not.toContain('text.type_tool');
    expect(ids(result.dynamicTools)).not.toContain('text.type_tool');
    expect(ids(result.dynamicTools)).toContain('skill.inline');
  });
});
