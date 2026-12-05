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
