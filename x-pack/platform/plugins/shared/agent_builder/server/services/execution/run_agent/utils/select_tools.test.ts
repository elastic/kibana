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
import { createAttachmentsService, createScopedRunnerMock } from '../../../../test_utils/runner';
import { createAttachmentTools } from '../../../tools/builtin/attachments';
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
  it('returns origin metadata for internal and registry tools', async () => {
    const staticRegistryTool = createExecutableTool('registry.static');
    const otherRegistryTool = createExecutableTool('registry.other');

    const toolProvider = {
      list: jest.fn().mockResolvedValue([staticRegistryTool, otherRegistryTool]),
    } as any;

    const attachmentsService = {
      getTypeDefinition: jest.fn(),
    } as any;

    const result = await selectTools({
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
    expect(result.staticTools.map((tool) => tool.id)).not.toContain('registry.other');
  });

  it('selects no dynamic tools: each source registers its own', async () => {
    const result = await selectTools({
      request: {} as any,
      toolProvider: { list: jest.fn().mockResolvedValue([]) } as any,
      agentConfiguration: { tools: [], enable_elastic_capabilities: false } as any,
      capabilities: { attachmentTools: false, apiTools: true, bashTool: true },
      attachmentsService: { getTypeDefinition: jest.fn() } as any,
      spaceId: 'default',
      runner: { runInternalTool: jest.fn() } as any,
    });

    expect(result).toEqual({ staticTools: [] });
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

    const select = async ({ tools }: { tools: AgentConfiguration['tools'] }) => {
      const toolProvider = createToolProviderMock();
      toolProvider.list.mockResolvedValue(
        [...readToolIds, ...memoryToolIds].map((id) => createMockedExecutableTool({ id }))
      );

      const { staticTools } = await selectTools({
        request: httpServerMock.createKibanaRequest(),
        toolProvider,
        agentConfiguration: { tools, enable_elastic_capabilities: false },
        capabilities: { attachmentTools: false, apiTools: true, bashTool: true },
        attachmentsService: createAttachmentsService(),
        spaceId: 'default',
        runner: createScopedRunnerMock(),
      });
      return { staticToolIds: staticTools.map(({ id }) => id) };
    };

    it('are not picked by an agent that selects all tools', async () => {
      const { staticToolIds } = await select({ tools: [{ tool_ids: ['*'] }] });

      expect(staticToolIds).toEqual(readToolIds);
    });

    it('are not picked by an agent that selects them by id', async () => {
      const { staticToolIds } = await select({ tools: [{ tool_ids: memoryToolIds }] });

      expect(staticToolIds).toEqual([]);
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

    return selectTools({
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
  });

  it('leaves out the tools of the attachment type too', async () => {
    const result = await select();

    expect(ids(result.staticTools)).not.toContain('text.type_tool');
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
