/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { ToolOrigin, ToolType } from '@kbn/agent-builder-common';
import { ToolManagerToolType } from '@kbn/agent-builder-server/runner';
import type { InternalSkillDefinition, SkillBoundedTool } from '@kbn/agent-builder-server/skills';
import { createMockedExecutableTool } from '../../test_utils/tools';
import { createToolHandlerContextMock, type ToolHandlerContextMock } from '../../test_utils/runner';
import { loadSkillTools, MAX_SKILL_REGISTRY_TOOLS } from './load_skill_tools';

const createMockSkill = (
  overrides: Partial<InternalSkillDefinition> = {}
): InternalSkillDefinition => ({
  id: 'test-skill',
  name: 'my-skill',
  description: 'A test skill',
  content: 'skill content',
  readonly: true,
  basePath: 'skills/platform',
  getRegistryTools: jest.fn().mockReturnValue([]),
  getInlineTools: jest.fn().mockReturnValue([]),
  referencedContentCount: 0,
  experimental: false,
  ...overrides,
});

describe('loadSkillTools', () => {
  let ctx: ToolHandlerContextMock;

  beforeEach(() => {
    ctx = createToolHandlerContextMock();
  });

  describe('requiresAllRegistryTools', () => {
    const load = (skillOverrides: Parameters<typeof createMockSkill>[0]) =>
      loadSkillTools({
        skill: createMockSkill({
          requiresAllRegistryTools: true,
          getRegistryTools: jest.fn().mockReturnValue(['registry-1', 'registry-2']),
          ...skillOverrides,
        }),
        skillsService: ctx.skills,
        toolProvider: ctx.toolProvider,
        request: ctx.request,
        toolManager: ctx.toolManager,
        logger: ctx.logger,
        runContext: ctx.runContext,
      });

    it('throws when a required registry tool is not available at load time', async () => {
      ctx.toolProvider.list.mockResolvedValue([createMockedExecutableTool({ id: 'registry-1' })]);

      await expect(load({})).rejects.toThrow(/registry-2/);
      expect(ctx.toolManager.addTools).not.toHaveBeenCalled();
    });

    it('loads the skill when every required registry tool is available', async () => {
      ctx.toolProvider.list.mockResolvedValue([
        createMockedExecutableTool({ id: 'registry-1' }),
        createMockedExecutableTool({ id: 'registry-2' }),
      ]);

      await expect(load({})).resolves.toMatchObject({
        dynamicTools: [
          expect.objectContaining({ tool_id: 'registry-1' }),
          expect.objectContaining({ tool_id: 'registry-2' }),
        ],
      });
    });

    it('does not require the tools of a skill that has not opted in', async () => {
      ctx.toolProvider.list.mockResolvedValue([createMockedExecutableTool({ id: 'registry-1' })]);

      await expect(load({ requiresAllRegistryTools: false })).resolves.toMatchObject({
        dynamicTools: [expect.objectContaining({ tool_id: 'registry-1' })],
      });
    });
  });

  it(`throws when the skill exceeds the ${MAX_SKILL_REGISTRY_TOOLS}-tool registry limit`, async () => {
    const tooMany = Array.from({ length: MAX_SKILL_REGISTRY_TOOLS + 1 }, (_, i) => `t-${i}`);
    const skill = createMockSkill({
      getRegistryTools: jest.fn().mockReturnValue(tooMany),
    });

    await expect(
      loadSkillTools({
        skill,
        skillsService: ctx.skills,
        toolProvider: ctx.toolProvider,
        request: ctx.request,
        toolManager: ctx.toolManager,
        logger: ctx.logger,
        runContext: ctx.runContext,
      })
    ).rejects.toThrow(/exceeding the 25-tool limit/);
    expect(ctx.toolManager.addTools).not.toHaveBeenCalled();
  });

  it('handles a skill with no getInlineTools method', async () => {
    const skill = createMockSkill({
      getInlineTools: undefined,
      getRegistryTools: jest.fn().mockReturnValue([]),
    });

    const result = await loadSkillTools({
      skill,
      skillsService: ctx.skills,
      toolProvider: ctx.toolProvider,
      request: ctx.request,
      toolManager: ctx.toolManager,
      logger: ctx.logger,
      runContext: ctx.runContext,
    });

    expect(result).toEqual({ dynamicTools: [] });
    expect(ctx.toolManager.addTools).toHaveBeenCalledWith({
      type: ToolManagerToolType.dynamic,
      source: 'skills',
      tools: [],
      logger: ctx.logger,
    });
  });

  describe('registration', () => {
    const inlineSchema = z.object({ query: z.string().describe('What to search for') });
    const registrySchema = z.object({ id: z.number() });

    const inlineTool = { id: 'inline-1', type: ToolType.builtin } as SkillBoundedTool;
    const convertedInline = {
      id: 'inline-1',
      description: 'Inline tool',
      getSchema: () => inlineSchema,
    } as any;
    const registryTool = {
      id: 'registry-1',
      description: 'Registry tool',
      getSchema: () => registrySchema,
    } as any;

    let skill: InternalSkillDefinition;

    const dynamicToolsInput = {
      type: ToolManagerToolType.dynamic,
      source: 'skills',
      tools: [
        { ...convertedInline, origin: ToolOrigin.inline },
        { ...registryTool, origin: ToolOrigin.registry },
      ],
    };

    beforeEach(() => {
      skill = createMockSkill({
        getInlineTools: jest.fn().mockReturnValue([inlineTool]),
        getRegistryTools: jest.fn().mockReturnValue(['registry-1']),
      });
      ctx.skills.convertSkillTool.mockReturnValue(convertedInline);
      ctx.toolProvider.list.mockResolvedValue([registryTool]);
    });

    const load = () =>
      loadSkillTools({
        skill,
        skillsService: ctx.skills,
        toolProvider: ctx.toolProvider,
        request: ctx.request,
        toolManager: ctx.toolManager,
        logger: ctx.logger,
        runContext: ctx.runContext,
      });

    it('registers the tools as dynamic tools, inline first then registry, with a definition each', async () => {
      const result = await load();

      expect(ctx.toolManager.addTools).toHaveBeenCalledTimes(1);
      expect(ctx.toolManager.addTools).toHaveBeenCalledWith({
        ...dynamicToolsInput,
        logger: ctx.logger,
      });
      expect(result.dynamicTools).toEqual([
        {
          tool_id: 'inline-1',
          description: 'Inline tool',
          parameters: expect.objectContaining({
            type: 'object',
            properties: {
              query: expect.objectContaining({ type: 'string', description: 'What to search for' }),
            },
            required: ['query'],
          }),
        },
        {
          tool_id: 'registry-1',
          description: 'Registry tool',
          parameters: expect.objectContaining({
            properties: { id: expect.objectContaining({ type: 'number' }) },
          }),
        },
      ]);
    });

    it('still reports the full tool count to telemetry', async () => {
      const analyticsService = { reportSkillInvoked: jest.fn() } as any;

      await loadSkillTools({
        skill,
        skillsService: ctx.skills,
        toolProvider: ctx.toolProvider,
        request: ctx.request,
        toolManager: ctx.toolManager,
        logger: ctx.logger,
        runContext: ctx.runContext,
        analyticsService,
      });

      expect(analyticsService.reportSkillInvoked).toHaveBeenCalledWith(
        expect.objectContaining({ skillId: 'test-skill', toolCount: 2 })
      );
    });

    it('registers nothing when a definition cannot be rendered, so a failed load leaves the run as it was', async () => {
      ctx.toolProvider.list.mockResolvedValue([
        {
          ...registryTool,
          getSchema: () => {
            throw new Error('bad schema');
          },
        },
      ]);

      await expect(load()).rejects.toThrow('bad schema');
      expect(ctx.toolManager.addTools).not.toHaveBeenCalled();
    });
  });
});
