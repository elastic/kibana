/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { ToolType } from '@kbn/agent-builder-common';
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

  const loadSkill = (
    skill: InternalSkillDefinition,
    extra: Partial<Parameters<typeof loadSkillTools>[0]> = {}
  ) =>
    loadSkillTools({
      skill,
      skillsService: ctx.skills,
      toolProvider: ctx.toolProvider,
      request: ctx.request,
      skillLoads: ctx.skillLoads,
      toolCallId: 'call-1',
      logger: ctx.logger,
      runContext: ctx.runContext,
      ...extra,
    });

  describe('requiresAllRegistryTools', () => {
    const load = (skillOverrides: Parameters<typeof createMockSkill>[0]) =>
      loadSkill(
        createMockSkill({
          requiresAllRegistryTools: true,
          getRegistryTools: jest.fn().mockReturnValue(['registry-1', 'registry-2']),
          ...skillOverrides,
        })
      );

    it('throws when a required registry tool is not available at load time', async () => {
      ctx.toolProvider.list.mockResolvedValue([createMockedExecutableTool({ id: 'registry-1' })]);

      await expect(load({})).rejects.toThrow(/registry-2/);
      expect(ctx.skillLoads.record).not.toHaveBeenCalled();
    });

    it('loads the skill when every required registry tool is available', async () => {
      ctx.toolProvider.list.mockResolvedValue([
        createMockedExecutableTool({ id: 'registry-1' }),
        createMockedExecutableTool({ id: 'registry-2' }),
      ]);

      await load({});

      expect(ctx.skillLoads.record).toHaveBeenCalledTimes(1);
    });

    it('does not require the tools of a skill that has not opted in', async () => {
      ctx.toolProvider.list.mockResolvedValue([createMockedExecutableTool({ id: 'registry-1' })]);

      await load({ requiresAllRegistryTools: false });

      expect(ctx.skillLoads.record).toHaveBeenCalledTimes(1);
    });
  });

  it(`throws when the skill exceeds the ${MAX_SKILL_REGISTRY_TOOLS}-tool registry limit`, async () => {
    const tooMany = Array.from({ length: MAX_SKILL_REGISTRY_TOOLS + 1 }, (_, i) => `t-${i}`);
    const skill = createMockSkill({
      getRegistryTools: jest.fn().mockReturnValue(tooMany),
    });

    await expect(loadSkill(skill)).rejects.toThrow(/exceeding the 25-tool limit/);
    expect(ctx.skillLoads.record).not.toHaveBeenCalled();
  });

  describe('recording the load', () => {
    const inlineTool = { id: 'inline-1', type: ToolType.builtin } as SkillBoundedTool;
    const convertedInline = {
      id: 'inline-1',
      description: 'Inline tool',
      getSchema: () => z.object({ query: z.string() }),
    } as any;
    const registryTool = {
      id: 'registry-1',
      description: 'Registry tool',
      getSchema: () => z.object({ id: z.number() }),
    } as any;

    let skill: InternalSkillDefinition;

    beforeEach(() => {
      skill = createMockSkill({
        getInlineTools: jest.fn().mockReturnValue([inlineTool]),
        getRegistryTools: jest.fn().mockReturnValue(['registry-1']),
      });
      ctx.skills.convertSkillTool.mockReturnValue(convertedInline);
      ctx.toolProvider.list.mockResolvedValue([registryTool]);
    });

    it('records the skill and the tool call that loaded it', async () => {
      await loadSkill(skill, { toolCallId: 'call-7' });

      expect(ctx.skillLoads.record).toHaveBeenCalledTimes(1);
      expect(ctx.skillLoads.record).toHaveBeenCalledWith({
        skill_id: 'test-skill',
        tool_call_id: 'call-7',
      });
    });

    it('returns no definitions and registers no tools: the skill_loaded event does both', async () => {
      await expect(loadSkill(skill)).resolves.toBeUndefined();

      expect(ctx.toolManager.addTools).not.toHaveBeenCalled();
      expect(ctx.toolManager.syncDynamicTools).not.toHaveBeenCalled();
    });

    it('records the load of a skill without tools', async () => {
      await loadSkill(createMockSkill());

      expect(ctx.skillLoads.record).toHaveBeenCalledWith({
        skill_id: 'test-skill',
        tool_call_id: 'call-1',
      });
    });

    it('records the load of a skill with no getInlineTools method', async () => {
      await loadSkill(
        createMockSkill({
          getInlineTools: undefined,
          getRegistryTools: jest.fn().mockReturnValue([]),
        })
      );

      expect(ctx.skillLoads.record).toHaveBeenCalledTimes(1);
    });

    it('still reports the full tool count to telemetry', async () => {
      const analyticsService = { reportSkillInvoked: jest.fn() } as any;

      await loadSkill(skill, { analyticsService });

      expect(analyticsService.reportSkillInvoked).toHaveBeenCalledWith(
        expect.objectContaining({ skillId: 'test-skill', toolCount: 2 })
      );
    });

    it('records nothing when a definition cannot be rendered, so a failed load leaves the run as it was', async () => {
      ctx.toolProvider.list.mockResolvedValue([
        {
          ...registryTool,
          getSchema: () => {
            throw new Error('bad schema');
          },
        },
      ]);

      await expect(loadSkill(skill)).rejects.toThrow('bad schema');
      expect(ctx.skillLoads.record).not.toHaveBeenCalled();
    });
  });
});
